const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { fork } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');
const { archivePath } = require('../p1/runtime-probe.cjs');
const { availablePort } = require('../p1/session-probe.cjs');
const { createDesktopAgent } = require('../../src/main/agent/desktop-agent.cjs');
const { connectDshBridge } = require('../../src/main/agent/dsh-bridge-peer.cjs');
const { _electron } = require('playwright');
const { prepare } = require('../p3/runtime.cjs');

const archive = archivePath('dsh');
const installation = path.dirname(path.dirname(archive));
const executable = path.join(path.dirname(installation), 'DeepSeek Harness.exe');
const sessionId = 'session-bridge-target';
const scopedEnvironment = ['Path', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'USERPROFILE'];

async function eventually(check, label, timeout = 12000) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await wait(100);
  } while (Date.now() < end);
  throw new Error(label);
}

async function main() {
  const work = path.resolve(__dirname, '../../_work/p5');
  await fs.mkdir(work, { recursive: true });
  const root = await fs.mkdtemp(path.join(work, 'dsh-bridge-'));
  const home = path.join(root, 'home'), local = path.join(root, 'local'), temp = path.join(root, 'temp');
  const profile = path.join(home, 'profiles', 'desktop'), workspace = path.join(root, 'workspace');
  await Promise.all([profile, workspace, local, temp].map(dir => fs.mkdir(dir, { recursive: true })));
  const installed = name => path.join(archive, 'node_modules', '@deepseek-ai', name, 'lib', 'index.js');
  const manifest = { name: 'dsh-profile-desktop', private: true, dependencies: {},
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } };
  await fs.writeFile(path.join(profile, 'package.json'), JSON.stringify(manifest));
  const patchFile = path.join(profile, 'cordis.patch.yml');
  const disabled = ['llm-pi-ai', 'deepseek-account', 'schedule', 'session-title-llm', 'session-telemetry-otel'];
  const fixture = [
    ...disabled.map(id => ({ id, disabled: true })),
    { insert: [{ id: 'workdesktop-bridge-fixture', name: pathToFileURL(path.join(__dirname, 'dsh-bridge-fixture.mjs')).href,
      config: { workspace, sessionId, llmModule: pathToFileURL(installed('dsh-llm')).href } }] },
  ];
  const writePatch = rows => fs.writeFile(patchFile, JSON.stringify(rows, null, 2));
  await writePatch(fixture);
  const env = Object.fromEntries(scopedEnvironment.filter(name => process.env[name]).map(name => [name, process.env[name]]));
  const primaryRuntime = path.join(installation, 'runtime', 'primary-runtime');
  const port = await availablePort();
  const child = fork(installed('dsh-desktop-host'), [archive, profile, primaryRuntime], {
    execPath: executable, execArgv: ['--expose-internals'], cwd: workspace, windowsHide: true, silent: true,
    env: { ...env, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1',
      LOCALAPPDATA: local, APPDATA: local, TEMP: temp, TMP: temp },
  });
  let stderr = '', ready = false, failed = false, launches = 0, idle = 0;
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-10000); });
  child.stdout.resume();
  child.on('message', msg => {
    if (msg.type === 'ready') { ready = true; launches++; }
    if (msg.type === 'fatal' || msg.type === 'bridge-fixture-failed') failed = true;
    if (msg.type === 'bridge-fixture-idle') idle++;
  });
  const closed = once(child, 'exit');
  const checks = [];
  const agent = createDesktopAgent();
  const key = randomBytes(32).toString('hex');
  const origin = 'http://127.0.0.1:' + port;
  const url = origin + '/?token=' + key;
  const bridge = { insert: [{ id: 'workdesktop-bridge',
    name: pathToFileURL(path.resolve(__dirname, '../../plugins/dsh-workbench-bridge/bridge.mjs')).href,
    config: { port, sessionId, pairingKey: key, label: '合成 DSH 会话' } }] };
  let app, requestId, summary;
  const waitForPromptCapability = () => eventually(async () => {
    const probe = await connectDshBridge(url);
    try { return (await probe.list()).canPrompt; }
    catch (e) { if (e.code === 'CONNECTION_FAILED') return false; throw e; }
    finally { probe.close(); }
  }, 'Prompt capability hot activation');
  try {
    await eventually(() => {
      if (failed || child.exitCode !== null) throw new Error('Isolated Desktop Host failed');
      return ready;
    }, 'Isolated Desktop Host readiness', 40000);
    assert.equal((await agent.call('connectBridge', { url })).error.code, 'CONNECTION_FAILED');
    child.send({ type: 'bridge-fixture-prompt', text: 'native before hot load' });
    await eventually(() => idle === 1, 'Native turn before loading bridge');
    const runtimePid = child.pid;
    await writePatch([...fixture, bridge]);
    const connected = await eventually(async () => {
      if (failed || child.exitCode !== null) throw new Error('Host exited during HMR');
      const result = await agent.call('connectBridge', { url });
      return result.ok && result;
    }, 'Bridge hot activation', 20000);
    assert.equal(child.pid, runtimePid);
    assert.equal(launches, 1);
    assert.deepEqual(connected.data.rows.map(row => row.id), [sessionId]);
    assert.ok(!JSON.stringify(connected).includes(key));
    assert.equal((await agent.call('select', { id: 'session-bridge-excluded' })).error.code, 'INVALID_SESSION');
    assert.equal((await agent.call('prompt', { id: sessionId })).error.code, 'PERMISSION_DENIED');
    const unauthorized = await fetch(origin + '/v1/status');
    assert.equal(unauthorized.status, 401);
    const foreign = await fetch(origin + '/v1/history?id=session-bridge-excluded', { headers: { Authorization: 'Bearer ' + key } });
    assert.equal(foreign.status, 404);
    const webOrigin = await fetch(origin + '/v1/status', { headers: { Authorization: 'Bearer ' + key, Origin: 'https://example.invalid' } });
    assert.equal(webOrigin.status, 403);
    checks.push('hot activation in same Desktop Host and one-session authentication');
    const selected = await agent.call('select', { id: sessionId });
    assert.equal(selected.ok, true, selected.error?.code);
    assert.deepEqual(selected.data.messages.map(row => row.text), ['native before hot load', 'fixture reply']);
    child.send({ type: 'bridge-fixture-prompt', text: 'native after hot load' });
    await eventually(() => agent.snapshot().partial === 'fixture ', 'Live text before durable settlement');
    await eventually(() => agent.snapshot().messages.length === 4 && !agent.snapshot().running, 'Committed text and idle status');
    assert.equal(agent.snapshot().partial, '');
    assert.deepEqual(agent.snapshot().messages.slice(-2).map(x => x.text), ['native after hot load', 'fixture reply']);
    checks.push('original session history, live delta, and committed reply without duplicate display');
    const receiptDirectory = path.join(profile, 'workdesktop-receipts');
    Object.assign(bridge.insert[0].config, { allowPrompt: true, receiptDirectory });
    agent.dispose();
    await writePatch([...fixture, bridge]);
    await waitForPromptCapability();
    const peer = await connectDshBridge(url);
    try {
      assert.equal((await peer.list()).canPrompt, true);
      const { instance } = await peer.history(sessionId);
      requestId = randomUUID();
      const replies = await Promise.all([
        peer.prompt(sessionId, instance, requestId, 'same request once'),
        peer.prompt(sessionId, instance, requestId, 'same request once'),
      ]);
      assert.ok(replies.includes('accepted'));
      await assert.rejects(peer.prompt(sessionId, instance, requestId, 'different text'), { code: 'REQUEST_CONFLICT' });
      assert.equal(await peer.requestStatus(sessionId, requestId), 'accepted');
      await eventually(() => idle === 2, 'Two native turns completed');
      await eventually(async () => {
        const page = await peer.history(sessionId);
        return page.messages.length === 6 && !page.running;
      }, 'Deduplicated send settled');
      assert.equal((await peer.history(sessionId)).messages.filter(x => x.text === 'same request once').length, 1);
      checks.push('same request admitted once, altered retry refused, accepted receipt queryable');
    } finally { peer.close(); }
    const runtime = prepare();
    const env = { ...process.env, P3_USER_DATA: path.join(root, 'workdesktop-profile') };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await _electron.launch({ executablePath: runtime.executablePath, args: [runtime.application],
      env, timeout: 20000 });
    const window = await app.firstWindow();
    window.setDefaultTimeout(12000);
    await window.waitForFunction(() => !document.querySelector('#app').inert);
    await window.locator('#home [data-action="preset"][data-id="agent"]').click();
    await window.locator('[data-agent-mode="gateway"]').click();
    const view = window.locator('[data-agent-view="gateway"]');
    await view.locator('[data-agent="bridge-connection"]').click();
    await window.getByLabel('桥接配对链接').fill(url);
    await view.locator('dialog').getByRole('button', { name: '连接并读取列表' }).click();
    await view.getByRole('button', { name: '合成 DSH 会话' }).click();
    await view.getByLabel('对话草稿').fill('recall original context');
    await view.getByRole('button', { name: '发送', exact: true }).click();
    await view.locator('.agent-messages article pre').filter({ hasText: 'fixture recall: native before hot load' }).waitFor();
    assert.equal(await view.getByLabel('对话草稿').inputValue(), '');
    const history = await window.evaluate(() => window.workbench.agent('status'));
    assert.equal(history.data.selected, sessionId);
    assert.ok(!JSON.stringify(history).includes(key));
    checks.push('Electron UI paired, sent in the exact same Session, and model recalled native message');
    const own = await agent.call('connectBridge', { url });
    assert.equal(own.ok, true, own.error?.code);
    assert.equal((await agent.call('select', { id: sessionId })).ok, true);
    await writePatch(fixture);
    await eventually(() => agent.snapshot().status === 'offline', 'Hot removal and desktop disconnect');
    assert.equal(launches, 1);
    assert.equal(agent.snapshot().messages.length, 8);
    checks.push('hot removal closes listener and preserves offline display');
    await writePatch([...fixture, bridge]);
    await waitForPromptCapability();
    const reopened = await connectDshBridge(url);
    try {
      await reopened.list();
      const page = await reopened.history(sessionId);
      assert.equal(await reopened.requestStatus(sessionId, requestId), 'accepted');
      assert.equal(await reopened.prompt(sessionId, page.instance, requestId, 'same request once'), 'accepted');
      assert.equal((await reopened.history(sessionId)).messages.length, 8);
    } finally { reopened.close(); }
    checks.push('reloaded plugin preserves the accepted receipt and does not re-enqueue');
    summary = { checks, hostProtocol: 'Desktop Host', launches };
  } catch (e) {
    console.error(stderr.split('\n').slice(-18).join('\n').replaceAll(key, '[redacted]').replace(/token=[^\s]+/g, 'token=[redacted]'));
    throw new Error(String(e.stack || e).replaceAll(key, '[redacted]').replace(/token=[^\s]+/g, 'token=[redacted]'));
  } finally {
    agent.dispose();
    try {
      if (app) await app.close();
      await writePatch(fixture);
    } finally {
      if (child.connected) child.send({ type: 'shutdown' });
      const stopped = await Promise.race([closed, wait(6000, [], { ref: false })]);
      if (!stopped.length) { child.kill(); await closed; }
      if (summary) assert.deepEqual(stopped, [0, null], 'Isolated Desktop Host shut down normally');
    }
  }
  await fs.writeFile(path.join(root, 'summary.json'), JSON.stringify(summary, null, 2));
  process.stdout.write(JSON.stringify({ ...summary, summary: path.join(root, 'summary.json') }) + '\n');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
