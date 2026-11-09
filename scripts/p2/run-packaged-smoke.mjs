import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const unpacked = path.join(root, '_work', 'p2', 'build-final2', 'win-unpacked');

if (!fs.existsSync(unpacked)) {
  console.error('Packaged app not found:', unpacked);
  process.exit(1);
}

const exe = fs.readdirSync(unpacked)
  .filter((name) => name.toLowerCase().endsWith('.exe'))
  .filter((name) => !/^(elevate|uninstall|crashpad)/i.test(name))
  .map((name) => path.join(unpacked, name))
  .find((file) => fs.statSync(file).isFile());

if (!exe) {
  console.error('No executable found under', unpacked);
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const runDir = path.join(root, '_work', 'p2', `${stamp}-packaged`);
const evidence = path.join(runDir, 'smoke-results.json');
fs.mkdirSync(runDir, { recursive: true });

const child = spawn(exe, [], {
  cwd: unpacked,
  env: { ...process.env, P2_SMOKE_OUT: evidence },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let stdout = '';
let stderr = '';
child.stdout.on('data', (chunk) => { stdout += chunk; });
child.stderr.on('data', (chunk) => { stderr += chunk; });

const timer = setTimeout(() => {
  stderr += '\nPackaged smoke timed out after 60s; terminating.';
  child.kill();
}, 60000);

child.on('exit', (code) => {
  clearTimeout(timer);
  fs.writeFileSync(path.join(runDir, 'stdout.log'), stdout, 'utf8');
  fs.writeFileSync(path.join(runDir, 'stderr.log'), stderr, 'utf8');
  if (!fs.existsSync(evidence)) {
    console.error('No packaged smoke evidence produced. exitCode=', code);
    process.exitCode = 1;
    return;
  }
  const result = JSON.parse(fs.readFileSync(evidence, 'utf8'));
  console.log(JSON.stringify({ evidence, exe, exitCode: code, pass: result.pass, mode: result.mode, sqlite: result.sqlite, renderer: result.renderer }, null, 2));
  process.exitCode = code === 0 && result.pass === true ? 0 : 1;
});
