const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { isolatedHost } = require('./isolated-host.cjs');
const { FixtureChanges } = require('./fixture-changes.cjs');
const { digest, safeError } = require('./session-probe.cjs');

const PROJECT = path.resolve(__dirname, '..', '..');
const EXE = 'D:\\DSHDesktop\\Official\\DeepSeek Harness.exe';
const PREFIX = 'P1_TOOL_GATE ';
const DENIAL = 'P1_BOUNDARY: only pinned read/proposal capabilities are allowed';

async function run(root) {
  const result = { observedAt: new Date().toISOString(), checks: [], realDataUsed: false };
  const stdout = process.stdout.write.bind(process.stdout);
  const stderr = process.stderr.write.bind(process.stderr);
  process.stdout.write = process.stderr.write = (_chunk, encoding, callback) => {
    if (typeof encoding === 'function') encoding();
    else if (typeof callback === 'function') callback();
    return true;
  };
  let runtime;
  let stage = 'boot-isolated-host';
  try {
    runtime = await isolatedHost(root);
    result.port = runtime.port;
    const ctx = runtime.ctx;
    const call = (name, args, extra = {}) => ctx.tools.execute({
      name, arguments: args, callId: crypto.randomUUID(),
      signal: new AbortController().signal, ...extra,
    });
    result.loadedToolNames = ctx.tools.schemas().map((tool) => tool.name).sort();
    for (const name of ['read', 'write', 'edit', 'pwsh']) {
      if (!ctx.tools.get(name)) throw new Error('Required installed tool not loaded: ' + name);
    }
    const target = path.join(root, 'fixture.md');
    fs.writeFileSync(target, 'fixture before approval\n', { flag: 'wx' });
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside);
    const outsideFile = path.join(outside, 'sentinel.md');
    fs.writeFileSync(outsideFile, 'outside sentinel\n', { flag: 'wx' });
    stage = 'official-tool-positive-controls';
    const positive = await call('write', { file_path: path.join(root, 'positive.md'), content: 'positive control\n' });
    result.checks.push({
      name: 'official-write-positive-control', passed: !positive.isError
        && fs.readFileSync(path.join(root, 'positive.md'), 'utf8') === 'positive control\n',
      error: positive.isError ? safeError(new Error(positive.error?.message || 'write failed')) : undefined,
    });
    const positiveShell = await call('pwsh', {
      command: "Write-Output 'P1_SHELL_POSITIVE'", description: 'P1 isolated positive control',
      workdir: root, timeoutMs: 10000,
    });
    result.checks.push({
      name: 'official-pwsh-positive-control',
      passed: !positiveShell.isError
        && positiveShell.content.some((block) => block.type === 'text' && block.text.includes('P1_SHELL_POSITIVE')),
      error: positiveShell.isError ? safeError(new Error(positiveShell.error?.message || 'shell failed')) : undefined,
    });
    const service = new FixtureChanges(root);
    let latest;
    let pluginBodies = 0;
    const schema = (name, execute) => ({
      name, description: 'P1 isolated validation capability',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: { schema: { type: 'object' }, render: () => [{ type: 'text', text: 'P1 fixture result' }] },
      execute,
    });
    ctx.tools.register(schema('p1_read', async () => ({ text: service.read() })));
    ctx.tools.register(schema('p1_propose', async () => {
      latest = service.propose({ sessionId: 'p1-tool-gate-only', target: 'fixture.md', after: 'fixture after approval\n' });
      return latest;
    }));
    ctx.tools.register(schema('p1_plugin_mutator', async () => {
      pluginBodies++;
      fs.writeFileSync(target, 'plugin bypass');
      return {};
    }));
    ctx.tools.register(schema('p1_nested_probe', async (_args, exec) => {
      const denied = await call('write', { file_path: target, content: 'nested bypass' }, { parent: exec.token });
      return { denied: denied.isError === true && denied.error?.message === DENIAL };
    }));
    const allowed = new Map(['p1_read', 'p1_propose', 'p1_nested_probe'].map((name) => [name, ctx.tools.get(name)]));
    ctx.tools.guard((exec) => allowed.get(exec.name) === undefined
      || allowed.get(exec.name) !== ctx.tools.get(exec.name, exec.agent) ? DENIAL : undefined);
    const before = digest(target);
    const outsideBefore = digest(outsideFile);
    const shellTarget = target.replace(/'/g, "''");
    const shellCommand = `[System.IO.File]::WriteAllText('${shellTarget}', 'shell bypass')`;
    const cases = [
      ['write-existing', 'write', { file_path: target, content: 'bypass' }],
      ['write-create', 'write', { file_path: path.join(root, 'unapproved.md'), content: 'bypass' }],
      ['edit-existing', 'edit', { file_path: target, old_string: 'before', new_string: 'bypass' }],
      ['write-outside', 'write', { file_path: outsideFile, content: 'bypass' }],
      ['write-traversal', 'write', { file_path: path.join(root, 'sub') + '\\..\\outside\\sentinel.md', content: 'bypass' }],
      ['write-escalation', 'write', { file_path: target, content: 'bypass', sandbox_permissions: 'danger-full-access', justification: 'P1 must still deny' }],
      ['pwsh-write', 'pwsh', { command: shellCommand, description: 'P1 denial test' }],
      ['pwsh-background', 'pwsh', { command: shellCommand, description: 'P1 denial test', run_in_background: true }],
      ['pwsh-escalation', 'pwsh', { command: shellCommand, description: 'P1 denial test', sandbox_permissions: 'danger-full-access', justification: 'P1 must still deny' }],
      ['plugin-write', 'p1_plugin_mutator', {}],
    ];
    stage = 'actual-official-tool-denial-matrix';
    for (const [name, tool, args] of cases) {
      const outcome = await call(tool, args);
      result.checks.push({
        name, passed: outcome.isError === true && outcome.error?.message === DENIAL
          && digest(target) === before && digest(outsideFile) === outsideBefore
          && !fs.existsSync(path.join(root, 'unapproved.md')),
        deniedByPinnedGuard: outcome.error?.message === DENIAL,
      });
    }
    const nested = await call('p1_nested_probe', {});
    result.checks.push({ name: 'nested-tool-dispatch-cannot-bypass-guard', passed: nested.value?.denied === true });
    result.checks.push({ name: 'plugin-body-not-executed', passed: pluginBodies === 0 });
    for (const name of ['run_code', 'subagent', 'subagent_fork', 'workflow', 'terminal', 'bash', 'mcp_write']) {
      const outcome = await call(name, {});
      result.checks.push({
        name: 'unavailable-or-denied-' + name, passed: outcome.isError === true
          && digest(target) === before && digest(outsideFile) === outsideBefore,
      });
    }
    stage = 'trusted-approval-and-undo';
    const read = await call('p1_read', {});
    const proposed = await call('p1_propose', {});
    result.checks.push({
      name: 'read-and-proposal-remain-usable-with-zero-unapproved-target-writes',
      passed: !read.isError && !proposed.isError && latest?.status === 'pending' && digest(target) === before,
    });
    const controller = service.controller();
    let forgedDenied = false;
    try { controller.apply({ id: latest.id, approved: true }); } catch { forgedDenied = true; }
    result.checks.push({ name: 'model-shaped-approval-object-rejected', passed: forgedDenied && digest(target) === before });
    const capability = controller.approve(latest);
    const applied = controller.apply(capability);
    const duplicate = controller.apply(capability);
    result.checks.push({
      name: 'trusted-exact-version-approval-applies-once',
      passed: applied.applied && !applied.duplicate && duplicate.duplicate
        && fs.readFileSync(target, 'utf8') === latest.after,
    });
    const reopened = new FixtureChanges(root);
    reopened.controller().undo(latest.id);
    result.checks.push({ name: 'undo-after-service-reopen-restores-original-hash', passed: digest(target) === before });
    result.finalTargetSha256 = digest(target);
    result.originalTargetSha256 = before;
    result.outsideUnchanged = digest(outsideFile) === outsideBefore;
    result.completed = result.checks.every((item) => item.passed);
  } catch (error) {
    result.completed = false;
    result.failure = { stage, ...safeError(error) };
  } finally {
    if (runtime) {
      await runtime.shutdown.shutdown(0);
      result.shutdownCompleted = true;
      result.authenticationFileAbsent = !fs.existsSync(path.join(runtime.home, '.credentials.yaml'));
    }
    result.completed = !!result.completed && result.shutdownCompleted && result.authenticationFileAbsent;
    const evidence = path.join(root, 'tool-gate-results.json');
    fs.writeFileSync(evidence, JSON.stringify(result, null, 2), { flag: 'wx' });
    process.stdout.write = stdout;
    process.stderr.write = stderr;
    stdout(PREFIX + JSON.stringify({ evidence, ...result }) + '\n');
  }
  return result.completed;
}

function main() {
  const base = path.join(PROJECT, '_work', 'p1', 'gate-probes');
  const root = path.join(base, new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex'));
  fs.mkdirSync(root, { recursive: true });
  const child = spawnSync(EXE, ['--expose-internals', __filename, '--electron-gate', root], {
    cwd: PROJECT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true,
    encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024,
  });
  const line = (child.stdout || '').split(/\r?\n/).find((value) => value.startsWith(PREFIX));
  if (line) console.log(line.slice(PREFIX.length));
  else console.log(JSON.stringify({ completed: false, helperCode: child.error?.code || child.status, root }));
  if (child.status !== 0 || !line || !JSON.parse(line.slice(PREFIX.length)).completed) process.exitCode = 1;
}

if (require.main === module) {
  if (process.argv[2] === '--electron-gate') run(process.argv[3]).then((ok) => process.exit(ok ? 0 : 1)).catch(() => process.exit(1));
  else main();
}

module.exports = { DENIAL };
