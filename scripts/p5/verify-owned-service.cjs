const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { createOwnedConversationService } = require('../../src/main/agent/owned-conversation-service.cjs');
const runDir = path.resolve('_work/p5/owned-service-' + Date.now() + '-' + randomUUID().slice(0, 8));
fs.mkdirSync(runDir, { recursive: true });
const files = ['owned-conversation-service.cjs', 'owned-host.cjs', 'host-worker.cjs', 'host-storage.cjs', 'official-runtime.cjs', 'recovery-summary.cjs', 'empty-credentials.mjs', 'session-protocol.cjs', 'history-window.cjs', 'controlled-conversation.cjs', 'request-journal.cjs'].map(f => 'src/main/agent/' + f).concat(['scripts/p5/verify-owned-service.cjs']);
const hashes = () => Object.fromEntries(files.map(f => [f, createHash('sha256').update(fs.readFileSync(f)).digest('hex')]));
const sources = hashes(), results = [], service = createOwnedConversationService({ root: path.join(runDir, 'owned') });
const wait = async fn => { const end = Date.now() + 12000; while (!fn()) { if (Date.now() > end) throw Error('deadline'); await new Promise(r => setTimeout(r, 20)); } };
(async () => {
  let failure;
  const check = async (name, fn) => { await fn(); results.push({ name, pass: true }); };
  try {
    await check('explicit-connect-and-official-stream-complete', async () => {
      assert.equal((await service.connect({ mode: 'synthetic-validation' })).ok, true);
      assert.equal((await service.call('send', { requestId: 'service-one', text: 'remember: 学习笔记' })).ok, true);
      await wait(() => service.snapshot().conversation.run === 'completed');
      assert.equal(service.snapshot().conversation.lastMessage.text, 'synthetic: remember: 学习笔记');
    });
    const id = service.snapshot().hostId, session = service.snapshot().sessions[0];
    await check('close-and-reconnect-preserve-owned-context', async () => {
      await service.close(); assert.equal(service.snapshot().phase, 'disconnected');
      assert.equal((await service.connect({ mode: 'synthetic-validation' })).ok, true);
      assert.equal(service.snapshot().hostId, id); assert.equal(service.snapshot().sessions[0], session);
      await service.call('send', { requestId: 'service-two', text: '[recall]' });
      await wait(() => service.snapshot().conversation.run === 'completed');
      assert.ok(service.snapshot().conversation.lastMessage.text.includes('学习笔记'));
    });
    await check('stream-gated-cancel-and-explicit-history-reconciliation', async () => {
      await service.call('send', { requestId: 'service-slow', text: '[slow] long streaming answer' });
      await wait(() => service.snapshot().conversation.canCancel);
      assert.equal((await service.call('cancel')).ok, true);
      await wait(() => service.snapshot().conversation.run === 'aborted');
      assert.equal((await service.call('reconcile')).data.run, 'aborted');
    });
  } catch (e) { failure = String(e.stack || e); }
  finally { await service.close(); }
  const report = { pass: !failure && JSON.stringify(sources) === JSON.stringify(hashes()), failure, results, sources,
    scope: 'Official isolated synthetic model only; no original notes/sessions/credentials, production IPC or UI' };
  const evidence = path.join(runDir, 'summary.json'); fs.writeFileSync(evidence, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ pass: report.pass, evidence, failure })); process.exitCode = report.pass ? 0 : 1;
})();
