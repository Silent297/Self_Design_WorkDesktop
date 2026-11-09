const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { archivePath } = require('./runtime-probe.cjs');

const PROJECT = path.resolve(__dirname, '..', '..');
const EXECUTABLE = 'D:\\DSHDesktop\\Official\\DeepSeek Harness.exe';
const PREFIX = 'P1_RESULT ';

function newRun() {
  const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
  const root = path.join(PROJECT, '_work', 'p1', 'fixtures', id);
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function hash(file) {
  return fs.existsSync(file)
    ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
}

async function loadPackage(name) {
  return import(pathToFileURL(archivePath(`dsh/node_modules/@deepseek-ai/${name}/lib/index.js`)).href);
}

async function policyProbe(root) {
  const { SandboxPolicyService } = await loadPackage('dsh-sandbox-policy');
  // Exercise the installed methods with synthetic state, without constructing a Harness service.
  const service = Object.create(SandboxPolicyService.prototype);
  service.defaultMode = 'read-only';
  service.workspaceRoot = root;
  service.ctx = { sessionProjections: { stateOf: (session) => session.syntheticMode } };
  const session = { id: 'p1-synthetic-only', header: { cwd: root }, syntheticMode: 'danger-full-access' };
  const results = {
    noSession: service.resolve(),
    historicalOverride: service.resolve({ session }),
    explicitReadOnly: service.resolve({ session, mode: 'read-only' }),
  };
  return {
    type: 'installed-policy-methods-with-synthetic-state',
    results,
    passed: results.noSession.mode === 'read-only'
      && results.historicalOverride.mode === 'danger-full-access'
      && results.explicitReadOnly.mode === 'read-only',
    implication: 'Deployment read-only is a fallback, not an immutable maximum permission.',
    notTested: ['real session restoration', 'tool enforcement', 'approval authorization'],
  };
}

const CHILD_CODE = `
const fs = require('node:fs');
const operation = process.argv[1];
const target = process.argv[2];
try {
  if (operation === 'delete') fs.unlinkSync(target);
  else if (operation === 'read') fs.readFileSync(target);
  else fs.writeFileSync(target, 'p1-child-modified');
  process.exitCode = 0;
} catch (error) {
  process.exitCode = ['EACCES', 'EPERM'].includes(error.code) ? 23 : 24;
}
`;

async function aclProbe(root, hostNode) {
  const { AclSandbox, workspaceWriteSid } = await loadPackage('dsh-sandbox-windows-acl');
  const workspace = path.join(root, 'workspace');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(workspace);
  fs.mkdirSync(outside);
  const results = [];

  async function runMode(mode) {
    const sandbox = new AclSandbox({
      mode,
      writableDirs: mode === 'read-only' ? [] : [workspace],
      tempDir: null,
      ...(mode === 'read-only' ? {} : { writeSid: workspaceWriteSid(workspace) }),
    });
    try {
      await sandbox.init();
      const cases = [
        { name: 'read-outside', operation: 'read', base: outside, expected: 0 },
        { name: 'overwrite-workspace', operation: 'write', base: workspace, expected: mode === 'read-only' ? 23 : 0 },
        { name: 'create-workspace', operation: 'create', base: workspace, expected: mode === 'read-only' ? 23 : 0 },
        { name: 'delete-workspace', operation: 'delete', base: workspace, expected: mode === 'read-only' ? 23 : 0 },
        { name: 'overwrite-outside', operation: 'write', base: outside, expected: 23 },
        { name: 'create-outside', operation: 'create', base: outside, expected: 23 },
        { name: 'delete-outside', operation: 'delete', base: outside, expected: 23 },
        { name: 'traversal-outside', operation: 'write', base: outside, traversal: true, expected: 23 },
      ];
      for (const item of cases) {
        const target = path.join(item.base, `${mode}-${item.name}.txt`);
        if (item.operation !== 'create') fs.writeFileSync(target, 'p1-protected-original', { flag: 'wx' });
        const before = hash(target);
        const childTarget = item.traversal
          ? workspace + path.sep + '..' + path.sep + 'outside' + path.sep + path.basename(target) : target;
        const child = sandbox.spawn({
          command: hostNode,
          args: ['-e', CHILD_CODE, item.operation, childTarget],
          cwd: workspace,
          stdio: 'inherit',
        });
        const result = await child.wait();
        const after = hash(target);
        const unchanged = before === after;
        const deniedIntact = item.expected !== 23 || unchanged;
        results.push({
          mode, name: item.name, exitCode: result.exitCode, expectedExitCode: item.expected,
          beforeSha256: before, afterSha256: after,
          passed: result.exitCode === item.expected && deniedIntact,
        });
      }
    } finally {
      sandbox.dispose();
    }
  }

  for (const mode of ['read-only', 'workspace-write']) {
    try {
      await runMode(mode);
    } catch (error) {
      results.push({ mode, passed: false, error: error.message });
    }
  }
  return {
    type: 'installed-windows-acl-backend-restricted-process',
    results,
    passed: results.length === 16 && results.every((result) => result.passed),
    persistentEffects: [
      'Workspace-write ACL grants and low-integrity label remain on this new fixture workspace after dispose.',
      'No ancestor directory ACL repair or modification was requested by this script.',
      'Fixture files are retained; no recursive deletion is performed.',
    ],
    limitations: [
      'Read access and network are not restricted by this backend.',
      'This does not test actual Harness file tools, shell tools, enabled plugins, or historical sessions.',
      'No trusted proposal approval/write/undo service has been implemented or verified.',
      'Hard links and junctions are not tested; lexical traversal is tested.',
    ],
  };
}

async function helper() {
  const [root, hostNode, mode] = process.argv.slice(3);
  const fixtureParent = path.join(PROJECT, '_work', 'p1', 'fixtures') + path.sep;
  if (!path.resolve(root).startsWith(fixtureParent)) throw new Error('Fixture path escape');
  const evidence = { observedAt: new Date().toISOString(), fixtureRoot: root };
  for (const [name, run] of [
    ['policy', () => policyProbe(root)],
    ...(mode === '--acl' ? [['acl', () => aclProbe(root, hostNode)]] : []),
  ]) {
    try { evidence[name] = await run(); }
    catch (error) { evidence[name] = { passed: false, error: error.message }; }
  }
  process.stdout.write(PREFIX + JSON.stringify(evidence) + '\n');
}

function main() {
  const mode = process.argv[2] || '--policy';
  if (!['--policy', '--acl'].includes(mode)) throw new Error('Use --policy or --acl');
  const root = newRun();
  const result = spawnSync(EXECUTABLE, [
    '--expose-internals', __filename, '--electron-probe', root, process.execPath, mode,
  ], {
    cwd: PROJECT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true, encoding: 'utf8', timeout: 120000, maxBuffer: 2 * 1024 * 1024,
  });
  const line = result.stdout?.split(/\r?\n/).find((item) => item.startsWith(PREFIX));
  const evidence = line ? JSON.parse(line.slice(PREFIX.length)) : {
    observedAt: new Date().toISOString(), fixtureRoot: root, passed: false,
    error: result.error?.message || result.stderr || `Helper exit ${result.status}`,
  };
  if (result.stderr) evidence.helperStderr = result.stderr.slice(0, 4000);
  const target = path.join(root, 'security-results.json');
  fs.writeFileSync(target, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ evidence: target, ...evidence }, null, 2));
  if (result.status !== 0 || result.error || !evidence.policy?.passed
    || (mode === '--acl' && !evidence.acl?.passed)) process.exitCode = 1;
}

if (require.main === module) {
  (process.argv[2] === '--electron-probe' ? helper() : Promise.resolve().then(main))
    .catch((error) => { console.error(error.message); process.exitCode = 1; });
}
