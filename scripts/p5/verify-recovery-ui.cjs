const { _electron } = require('playwright'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { root, prepare } = require('../p3/runtime.cjs');
const { startOwnedHost } = require('../../src/main/agent/owned-host.cjs');
const { createControlledConversation } = require('../../src/main/agent/controlled-conversation.cjs');
const { createRequestJournal } = require('../../src/main/agent/request-journal.cjs');
const { owner } = require('../../src/main/agent/host-storage.cjs');
const runDir = path.join(root, '_work/p5', 'recovery-ui-' + Date.now() + '-' + randomUUID().slice(0, 8));
fs.mkdirSync(runDir, { recursive: true });
const sourceFiles = ['src/main/main.cjs', 'src/main/agent/recovery-summary.cjs', 'src/main/agent/official-runtime.cjs', 'src/main/agent/host-worker.cjs', 'src/main/agent/owned-host.cjs', 'src/main/agent/owned-conversation-service.cjs', 'src/main/agent/owned-desktop.cjs', 'src/main/agent/session-desktop.cjs', 'src/main/agent/controlled-conversation.cjs', 'src/main/agent/request-journal.cjs', 'src/renderer/owned-agent.js', 'src/renderer/styles.css', 'scripts/p5/verify-recovery-ui.cjs', 'tests/p5/recovery.test.cjs', 'tests/p5/conversation.test.cjs', 'tests/p5/business-tools.test.cjs', 'src/main/agent/business-tools.cjs', 'src/main/files/desktop-notes.cjs', 'src/main/time/workbench.cjs', 'src/main/time/desktop.cjs', 'dist/renderer.js'];
const hashes = () => Object.fromEntries(sourceFiles.map(file => [file, createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]));
const sources = hashes();
function treeHash(dir) {
  if (!fs.existsSync(dir)) return 'missing';
  const lines = []; const walk = d => { for (const n of fs.readdirSync(d).sort()) { const p = path.join(d, n), st = fs.lstatSync(p); if (st.isDirectory()) walk(p); else lines.push(path.relative(dir, p) + ':' + createHash('sha256').update(fs.readFileSync(p)).digest('hex')); } };
  walk(dir); return createHash('sha256').update(lines.join('\n')).digest('hex');
}
const wait = async (fn, label, timeout = 20000) => { const deadline = Date.now() + timeout; while (!await fn()) { if (Date.now() > deadline) throw Error(label); await new Promise(resolve => setTimeout(resolve, 25)); } };
const stableTree = async dir => {
  let previous, since = 0;
  for (let i = 0; i < 120; i++) {
    const current = treeHash(dir), now = Date.now();
    if (current === previous) { if (now - since >= 1500) return current; }
    else { previous = current; since = now; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error('tree did not stabilize: ' + dir);
};
let app, page, failure;
(async () => {
  const userData = path.join(runDir, 'profile'), hostRoot = path.join(userData, 'agent-synthetic-validation');
  let host = await startOwnedHost({ root: hostRoot, mode: 'synthetic-validation' });
  const sessionId = host.sessions[0], oldRequest = randomUUID();
  const conversation = createControlledConversation({ host, journal: createRequestJournal(path.join(hostRoot, 'requests')) });
  assert.equal((await conversation.open(sessionId)).ok, true);
  assert.equal((await conversation.send({ requestId: oldRequest, text: '[slow]' + 'x'.repeat(800) })).ok, true);
  await wait(() => conversation.snapshot().liveText.length > 0, 'interrupted UI turn did not start');
  conversation.dispose(); await host.close({ force: true }); host = undefined;
  const runtime = prepare(), env = { ...process.env, P3_USER_DATA: userData }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: runtime.executablePath, args: [runtime.application], env });
  page = await app.firstWindow(); const errors = [];
  page.on('pageerror', () => errors.push('renderer-pageerror'));
  await page.waitForFunction(() => !document.querySelector('#app').inert);
  await page.locator('#home [data-action="preset"][data-id="agent"]').click();
  const synthetic = page.locator('[data-agent-view="synthetic"]');
  await page.locator('[data-agent-mode="synthetic"]').click(); await synthetic.waitFor({ state: 'visible' });
  await synthetic.locator('[data-owned="connect"]').click();
  await wait(async () => { try { return (await page.evaluate(() => window.workbench.ownedAgent('status'))).data.phase === 'recovery-required'; } catch { return false; } }, 'recovery phase was not exposed');
  await synthetic.locator('[data-owned="inspectRecovery"]').waitFor();
  const original = (await page.evaluate(() => window.workbench.ownedAgent('status'))).data.selectedSessionId;
  await synthetic.locator('[data-owned="inspectRecovery"]').click();
  await wait(async () => (await synthetic.locator('.owned-recovery').textContent()).includes('原始记录'), 'inspection summary missing');
  assert.ok((await synthetic.locator('.owned-recovery-preview').textContent()).includes('[slow]'));
  await synthetic.locator('[data-owned="repairRecovery"]').waitFor();
  const inspected = await page.evaluate(() => window.workbench.ownedAgent('status'));
  assert.equal(inspected.data.recovery.pendingInbox, 0); assert.equal(inspected.data.recovery.unclosed, true);
  assert.equal(inspected.data.selectedSessionId, original);
  const sessionDir = path.join(userData, 'agent-synthetic-validation', 'home', 'sessions');
  const journalDir = path.join(userData, 'agent-synthetic-validation', 'requests');
  const cancelSession = treeHash(sessionDir), cancelJournal = treeHash(journalDir);
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 0; });
  await synthetic.locator('[data-owned="repairRecovery"]').click();
  await wait(async () => (await synthetic.locator('.owned-status').textContent()).includes('RECOVERY_CANCELLED'), 'repair cancellation not surfaced');
  const cancelledRepair = await page.evaluate(() => window.workbench.ownedAgent('status'));
  assert.equal(cancelledRepair.data.phase, 'recovery-required'); assert.equal(cancelledRepair.data.selectedSessionId, original);
  assert.equal(cancelledRepair.data.recovery.eventCount, inspected.data.recovery.eventCount);
  assert.equal(treeHash(sessionDir), cancelSession); assert.equal(treeHash(journalDir), cancelJournal);
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
  await synthetic.locator('[data-owned="repairRecovery"]').click();
  await wait(async () => { const s = (await page.evaluate(() => window.workbench.ownedAgent('status'))).data; return s.phase === 'connected' && !!s.recovery?.repaired; }, 'repair did not reconnect');
  await synthetic.locator('.owned-recovery').filter({ hasText: '已按官方 AgentLoop 修复' }).waitFor();
  const repairedState = (await page.evaluate(() => window.workbench.ownedAgent('status'))).data;
  assert.equal(repairedState.selectedSessionId, original);
  assert.equal(repairedState.conversation.canSend, false);
  await synthetic.locator('[data-owned="abandon"]').waitFor();
  await synthetic.locator('[data-owned="disconnect"]').click(); await synthetic.locator('.owned-status').filter({ hasText: ' · disconnected · ' }).waitFor();
  await synthetic.locator('[data-owned="connect"]').click();
  await wait(async () => { const s = (await page.evaluate(() => window.workbench.ownedAgent('status'))).data; return s.phase === 'connected' && s.selectedSessionId === original && s.conversation?.canSend === false; }, 'closed interrupted reconnect lost the original Session or unknown barrier');
  await synthetic.locator('[data-owned="abandon"]').waitFor();
  assert.equal((await page.evaluate(() => window.workbench.ownedAgent('status'))).data.selectedSessionId, original);
  const abandonSession = await stableTree(sessionDir), abandonJournal = await stableTree(journalDir);
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 0; });
  await synthetic.locator('[data-owned="abandon"]').click();
  await wait(async () => (await synthetic.locator('.owned-status').textContent()).includes('RECOVERY_CANCELLED'), 'abandon cancellation not surfaced');
  assert.equal((await page.evaluate(() => window.workbench.ownedAgent('status'))).data.conversation.canSend, false);
  assert.equal(treeHash(sessionDir), abandonSession); assert.equal(treeHash(journalDir), abandonJournal);
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
  await wait(async () => !(await synthetic.locator('[data-owned="abandon"]').isDisabled()), 'abandon button did not re-enable');
  await synthetic.locator('[data-owned="abandon"]').click();
  await wait(async () => (await page.evaluate(() => window.workbench.ownedAgent('status'))).data.conversation.canSend, 'abandon did not release the send barrier', 45000);
  assert.equal((await page.evaluate(() => window.workbench.ownedAgent('status'))).data.selectedSessionId, original);
  await page.getByLabel('验证消息', { exact: true }).fill('new after recovery');
  await synthetic.locator('[data-owned="send"]').click();
  await wait(async () => { const s = (await page.evaluate(() => window.workbench.ownedAgent('status'))).data.conversation; return s.run === 'completed' && s.canSend; }, 'new message after recovery did not complete');
  assert.equal(await synthetic.locator('.owned-output').textContent(), 'synthetic: new after recovery');
  const finalRequest = (await page.evaluate(() => window.workbench.ownedAgent('status'))).data.conversation.requestId;
  assert.notEqual(finalRequest, oldRequest);
  const owned = owner(path.join(userData, 'agent-synthetic-validation'), false, 'synthetic-validation');
  assert.equal(createRequestJournal(path.join(userData, 'agent-synthetic-validation', 'requests')).lookup({ hostId: owned.hostId, sessionId: owned.sessionId, requestId: oldRequest }).status, 'abandoned');

  assert.deepEqual(errors, []);
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  fs.writeFileSync(path.join(runDir, 'recovery-ui.png'), Buffer.from(png, 'base64'), { flag: 'wx' });
  await app.close(); app = undefined;
  const sourceUnchanged = JSON.stringify(sources) === JSON.stringify(hashes());
  const report = { pass: !failure && sourceUnchanged, failure, sourceUnchanged, sources, runDir,
    scope: 'owned synthetic UI; interrupted original Session repair through official AgentLoop; no model request, no tool body, no original DSH Session' };
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ pass: report.pass, evidence: path.join(runDir, 'summary.json'), failure }));
  if (!report.pass) process.exitCode = 1;
})().catch(async e => {
  failure = String(e.stack || e);
  try { if (page && !page.isClosed()) await page.screenshot({ path: path.join(runDir, 'failure.png') }); } catch {}
  try { await app?.close(); } catch {}
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify({ pass: false, failure, sources, runDir }, null, 2), { flag: 'wx' });
  console.error(failure); process.exitCode = 1;
});
