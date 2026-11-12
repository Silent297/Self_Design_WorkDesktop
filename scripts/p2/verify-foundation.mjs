import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const runDir = path.join(root, '_work', 'p2', `p2-05-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
fs.mkdirSync(runDir, { recursive: true });
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const electron = require('electron');
const records = [];
const sources = ['src/main/storage/database.cjs', 'src/main/time/rules.cjs', 'src/main/time/workbench.cjs',
  'src/main/files/notes.cjs', 'src/main/migration/format.cjs', 'src/main/migration/service.cjs'];
const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function run(name, exe, args, childEnv = env, tap = false) {
  console.log(`Running ${name}`);
  const result = spawnSync(exe, args, { cwd: root, env: childEnv, encoding: 'utf8',
    timeout: 120000, maxBuffer: 10 * 1024 * 1024, windowsHide: true });
  fs.writeFileSync(path.join(runDir, `${name}.stdout.log`), result.stdout ?? '', { flag: 'wx' });
  fs.writeFileSync(path.join(runDir, `${name}.stderr.log`), result.stderr ?? '', { flag: 'wx' });
  const counts = tap ? Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped'].map(key => {
    const match = result.stdout?.match(new RegExp(`^# ${key} (\\d+)$`, 'm'));
    return [key, match ? Number(match[1]) : null];
  })) : null;
  const pass = result.status === 0 && !result.error && (!tap || counts.tests > 0
    && counts.pass === counts.tests && counts.fail === 0 && counts.cancelled === 0 && counts.skipped === 0);
  records.push({ name, exe, args, status: result.status, signal: result.signal,
    error: result.error?.message ?? null, counts, pass });
  assert.ok(pass, `${name} failed or returned an incomplete report; see ${runDir}`);
  return result.stdout;
}
try {
  for (const [index, file] of sources.entries()) run(`syntax-${index}`, process.execPath, ['--check', file]);
  run('node-tests', process.execPath, ['--test', '--test-reporter=tap', 'tests/p2/*.test.cjs'],
    { ...env, P2_TEST_ROOT: path.join(runDir, 'node-fixtures') }, true);
  const electronEnv = { ...env, ELECTRON_RUN_AS_NODE: '1', P2_TEST_ROOT: path.join(runDir, 'electron-fixtures') };
  run('electron-junction', electron, ['scripts/p2/probe-junction.cjs'], electronEnv);
  run('electron-tests', electron, ['--test', '--test-reporter=tap', 'tests/p2/*.test.cjs'], electronEnv, true);
  if (process.argv.includes('--package')) {
    assert.ok(fs.existsSync(path.join(root, 'dist', 'renderer.js')), 'Build the renderer separately before packaging');
    const rendererHash = sha256(path.join(root, 'dist', 'renderer.js'));
    const output = path.join(runDir, 'package');
    run('package', process.execPath, [require.resolve('electron-builder/cli.js'), '--dir', `--config.directories.output=${output}`]);
    assert.equal(sha256(path.join(root, 'dist', 'renderer.js')), rendererHash);
    const archive = path.join(output, 'win-unpacked', 'resources', 'app.asar');
    const asar = require('@electron/asar');
    const hashes = sources.map(file => {
      const packaged = createHash('sha256').update(asar.extractFile(archive, path.normalize(file))).digest('hex');
      const source = sha256(path.join(root, file));
      assert.equal(packaged, source);
      return { file, sha256: source };
    });
    fs.writeFileSync(path.join(runDir, 'packaged-sources.json'), JSON.stringify({ archive, hashes, rendererHash }, null, 2), { flag: 'wx' });
    const exe = path.join(output, 'win-unpacked', 'SelfDesignWorkDesktop.exe');
    const stdout = run('packaged-foundation', exe, [path.join(root, 'scripts/p2/foundation-smoke.cjs'),
      path.join(archive, 'src/main/time/workbench.cjs'), path.join(runDir, 'packaged-fixtures')], electronEnv);
    assert.equal(JSON.parse(stdout).pass, true);
    const filesStdout = run('packaged-files', exe, [path.join(root, 'scripts/p2/file-smoke.cjs'),
      path.join(archive, 'src/main/time/workbench.cjs'), path.join(runDir, 'packaged-file-fixtures')], electronEnv);
    assert.equal(JSON.parse(filesStdout).pass, true);
    const migrationStdout = run('packaged-migration', exe, [path.join(root, 'scripts/p2/migration-smoke.cjs'),
      path.join(archive, 'src/main/time/workbench.cjs'), path.join(runDir, 'packaged-migration-fixtures')], electronEnv);
    assert.equal(JSON.parse(migrationStdout).pass, true);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  const summary = { observedAt: new Date().toISOString(), cwd: root, runDir,
    pass: process.exitCode !== 1 && records.every(r => r.pass), records,
    sources: sources.map(file => ({ file, sha256: sha256(path.join(root, file)) })) };
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ pass: summary.pass, evidence: path.join(runDir, 'summary.json') }, null, 2));
}
