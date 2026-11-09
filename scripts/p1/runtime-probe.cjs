const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const INSTALL = 'D:\\DSHDesktop\\Official';
const ARCHIVE = path.join(INSTALL, 'resources', 'app.asar');
const EXECUTABLE = path.join(INSTALL, 'DeepSeek Harness.exe');
const PROJECT = path.resolve(__dirname, '..', '..');

function archivePath(relative) {
  if (!relative || path.isAbsolute(relative) || /[:\0]/.test(relative)) {
    throw new Error('Relative archive path required');
  }
  const resolved = path.resolve(ARCHIVE, relative);
  if (!resolved.startsWith(ARCHIVE + path.sep)) throw new Error('Archive path escape');
  return resolved;
}

function readPackage(relative) {
  try {
    const data = JSON.parse(fs.readFileSync(archivePath(relative), 'utf8'));
    return {
      path: relative,
      name: data.name,
      version: data.version,
      main: data.main,
      type: data.type,
      exports: data.exports,
      bin: data.bin,
    };
  } catch (error) {
    return { path: relative, error: error.code || error.message };
  }
}

function inspect() {
  const scope = 'dsh/node_modules/@deepseek-ai';
  const names = fs.readdirSync(archivePath(scope));
  const selected = names.filter((name) =>
    /^dsh-(sdk|session|sandbox|desktop-host|base|authorization|permission|api-session)/.test(name));
  const app = JSON.parse(fs.readFileSync(path.join(ARCHIVE, 'package.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(archivePath('dsh/desktop-runtime.json'), 'utf8'));
  return {
    observedAt: new Date().toISOString(),
    installation: INSTALL,
    processVersions: {
      node: process.versions.node,
      electron: process.versions.electron,
      platform: process.platform,
      arch: process.arch,
    },
    application: {
      name: app.name,
      version: app.version,
      buildCommit: app.dshBuildCommit,
      buildDirty: app.dshBuildDirty,
    },
    runtimeRelease: manifest.release,
    archiveSha256: crypto.createHash('sha256')
      .update(require('original-fs').readFileSync(ARCHIVE)).digest('hex'),
    deepseekPackages: names,
    selectedPackages: selected.map((name) => readPackage(`${scope}/${name}/package.json`)),
    notes: [
      'Read-only installation inspection; no user config or session content accessed.',
      'No imports of DSH runtime modules and no model requests.',
    ],
  };
}

function contracts() {
  const selections = [
    ['dsh-sdk-jsonrpc-server/lib/index.js', [[155, 179], [275, 302]]],
    ['dsh-api-session-controller/lib/typert.host.js', [[1274, 1277], [1307, 1312], [1635, 1666]]],
    ['dsh-client-connection/README.md', [[28, 34], [39, 62]]],
    ['dsh-sandbox-policy/lib/index.js', [[132, 156]]],
    ['dsh-sandbox-windows-acl/lib/types-Cl_DXjhk.js', [[1224, 1241], [1272, 1296], [1378, 1407]]],
    ['dsh-sandbox-windows-acl/README.md', [[145, 190]]],
    ['dsh/lib/bin.js', [[10, 24], [35, 49], [101, 135]]],
    ['dsh-web-app/README.md', [[14, 16], [34, 45], [83, 91]]],
    ['lib/main.js', [[8224, 8255], [11714, 11727], [12740, 12764]], true],
  ];
  return {
    observedAt: new Date().toISOString(),
    kind: 'read-only-installed-source-excerpts-not-runtime-api-tests',
    sources: selections.map(([name, ranges, archiveRelative]) => {
      const relative = archiveRelative ? name : `dsh/node_modules/@deepseek-ai/${name}`;
      const text = fs.readFileSync(archivePath(relative), 'utf8');
      const lines = text.split('\n');
      return {
        path: relative,
        sha256: crypto.createHash('sha256').update(text).digest('hex'),
        excerpts: ranges.map(([first, last]) => ({
          first, last,
          lines: lines.slice(first - 1, last).map((line, i) => ({
            number: first + i, text: line.slice(0, 1600), truncated: line.length > 1600,
          })),
        })),
      };
    }),
  };
}

function helper() {
  const [operation, relative, arg = '1', count = '180'] = process.argv.slice(3);
  if (!process.versions.electron) throw new Error('Electron Node mode required');
  if (operation === 'inspect') {
    process.stdout.write(JSON.stringify(inspect(), null, 2) + '\n');
  } else if (operation === 'contracts') {
    process.stdout.write(JSON.stringify(contracts(), null, 2) + '\n');
  } else if (operation === 'source') {
    const lines = fs.readFileSync(archivePath(relative), 'utf8').split('\n');
    const start = Math.max(1, Number(arg) || 1);
    const limit = Math.max(1, Math.min(300, Number(count) || 180));
    process.stdout.write(lines.slice(start - 1, start - 1 + limit)
      .map((line, index) => `${start + index}: ${line.slice(0, 1200)}${line.length > 1200 ? ' [TRUNCATED]' : ''}`).join('\n') + '\n');
    process.stdout.write(`TOTAL_LINES: ${lines.length}\n`);
  } else if (operation === 'search') {
    const lines = fs.readFileSync(archivePath(relative), 'utf8').split('\n');
    const hits = lines.flatMap((line, index) => line.includes(arg)
      ? [`${index + 1}: ${line.slice(0, 1200)}${line.length > 1200 ? ' [TRUNCATED]' : ''}`] : []);
    process.stdout.write(hits.slice(0, 80).join('\n') + '\n');
    process.stdout.write(`TOTAL_MATCHES: ${hits.length}\n`);
  } else if (operation === 'list') {
    process.stdout.write(JSON.stringify(fs.readdirSync(archivePath(relative)), null, 2) + '\n');
  } else {
    throw new Error('Unsupported read-only operation');
  }
}

function main() {
  const [operation = 'inspect', relative, ...args] = process.argv.slice(2);
  if (!['inspect', 'contracts', 'source', 'list', 'search'].includes(operation)) throw new Error('Unknown operation');
  if (relative) archivePath(relative);
  const result = spawnSync(EXECUTABLE, [
    '--expose-internals', __filename, '--electron-read', operation,
    ...(relative ? [relative] : []), ...args,
  ], {
    cwd: PROJECT,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 12 * 1024 * 1024,
    timeout: 30000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stderr || 'Read-only helper failed\n');
    process.exitCode = result.status || 1;
    return;
  }
  if (operation === 'inspect' || operation === 'contracts') {
    const evidence = JSON.parse(result.stdout);
    const run = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
    const directory = path.join(PROJECT, '_work', 'p1', 'evidence', run);
    fs.mkdirSync(directory, { recursive: true });
    const target = path.join(directory, operation === 'inspect' ? 'runtime-inspection.json' : 'installed-contracts.json');
    fs.writeFileSync(target, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
    if (operation === 'contracts') {
      console.log(JSON.stringify({ evidence: target, sources: evidence.sources.map(({ path: source, sha256 }) =>
        ({ source, sha256 })) }, null, 2));
      return;
    }
    console.log(JSON.stringify({
      evidence: target,
      application: evidence.application,
      processVersions: evidence.processVersions,
      runtimeRelease: evidence.runtimeRelease,
      archiveSha256: evidence.archiveSha256,
      packageCount: evidence.deepseekPackages.length,
      selectedPackages: evidence.selectedPackages.map(({ name, version, error, path: packagePath }) =>
        ({ name, version, error, path: packagePath })),
    }, null, 2));
  } else {
    process.stdout.write(result.stdout);
  }
}

if (require.main === module) {
  try {
    if (process.argv[2] === '--electron-read') helper();
    else main();
  } catch (error) {
    process.stderr.write(`${error.code || 'ERROR'}: ${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { archivePath };
