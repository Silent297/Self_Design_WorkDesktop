const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { startOwnedHost } = require('../../src/main/agent/owned-host.cjs');
const { createControlledConversation } = require('../../src/main/agent/controlled-conversation.cjs');
const { createRequestJournal } = require('../../src/main/agent/request-journal.cjs');
const { createOwnedConversationService } = require('../../src/main/agent/owned-conversation-service.cjs');
const { journalDigest } = require('../../src/main/agent/recovery-summary.cjs');
const { directory, hash } = require('../../src/main/agent/host-storage.cjs');
const root = path.resolve(__dirname, '../..'), runDir = path.join(root, '_work/p5', 'recovery-' + Date.now() + '-' + randomUUID().slice(0, 8));
fs.mkdirSync(runDir, { recursive: true });
const files = ['official-runtime.cjs', 'recovery-summary.cjs', 'host-worker.cjs', 'host-storage.cjs', 'owned-host.cjs', 'owned-conversation-service.cjs', 'session-desktop.cjs', 'session-protocol.cjs', 'history-window.cjs', 'controlled-conversation.cjs', 'request-journal.cjs']
  .map(file => 'src/main/agent/' + file).concat(['scripts/p5/verify-recovery.cjs', 'scripts/p5/pending-inbox-child.cjs', 'tests/p5/recovery.test.cjs', 'tests/p5/host.test.cjs']);
const hashes = () => Object.fromEntries(files.map(file => [file, createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]));
const sources = hashes();
const emptyJournalDigest = journalDigest([]);
const currentJournalDigest = rootDir => { const own = require('../../src/main/agent/host-storage.cjs').owner(rootDir, false, 'synthetic-validation'); return journalDigest(createRequestJournal(path.join(rootDir, 'requests')).unsettled(own.hostId, own.sessionId)); };
function copyOwnedRoot(source, target) {
  fs.cpSync(source, target, { recursive: true });
  const envelope = JSON.parse(fs.readFileSync(path.join(source, 'owner.json'), 'utf8'));
  const data = { ...envelope.data, rootId: directory(target), rootKey: hash(target.toLowerCase()) };
  fs.writeFileSync(path.join(target, 'owner.json'), JSON.stringify({ data, sha256: hash(JSON.stringify(data)) }));
}
const wait = async (fn, label) => { const deadline = Date.now() + 15000; while (!await fn()) { if (Date.now() > deadline) throw Error(label); await new Promise(resolve => setTimeout(resolve, 20)); } };
let host, conversation, failure; const results = [];
(async () => {
  const check = async (name, fn) => { await fn(); results.push({ name, pass: true }); console.log('PASS ' + name); };
  const home = path.join(runDir, 'owned');
  try {
    await check('interrupted-tail-and-closed-interrupted-are-distinguished', async () => {
      host = await startOwnedHost({ root: home, mode: 'synthetic-validation' });
      const sessionId = host.sessions[0];
      conversation = createControlledConversation({ host, journal: createRequestJournal(path.join(home, 'requests')) });
      assert.equal((await conversation.open(sessionId)).ok, true);
      assert.equal((await conversation.send({ requestId: 'request-recovery-interrupted', text: '[slow]' + 'x'.repeat(600) })).ok, true);
      await wait(() => conversation.snapshot().liveText.length > 0, 'interrupted turn did not stream');
      conversation.dispose(); await host.close({ force: true }); host = null;
      await assert.rejects(startOwnedHost({ root: home, mode: 'synthetic-validation' }), { code: 'HOST_RECOVERY_REQUIRED' });
    });
    await check('service-journal-precheck-rejects-corruption-before-repair-host', async () => {
      const serviceRoot = path.join(runDir, 'service-corrupt'); copyOwnedRoot(home, serviceRoot);
      const service = createOwnedConversationService({ root: serviceRoot });
      assert.equal((await service.connect({ mode: 'synthetic-validation' })).error.code, 'HOST_RECOVERY_REQUIRED');
      const inspected = await service.inspectRecovery();
      assert.equal(inspected.ok, true);
      const zstd = dir => { let found; const walk = d => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (n.endsWith('.zstd')) found = p; } }; walk(path.join(dir, 'home', 'sessions')); return found; };
      const sessionFile = zstd(serviceRoot); const before = createHash('sha256').update(fs.readFileSync(sessionFile)).digest('hex');
      fs.mkdirSync(path.join(serviceRoot, 'requests', 'not-a-journal-key'), { recursive: true });
      const result = await service.repairRecovery({ nonce: randomUUID(), context: inspected.recovery.context });
      assert.equal(result.error.code, 'RECOVERY_CORRUPT');
      assert.equal(createHash('sha256').update(fs.readFileSync(sessionFile)).digest('hex'), before);
      await service.close();
    });
    await check('read-only-inspection-reports-the-raw-tail-without-activation', async () => {
      host = await startOwnedHost({ root: home, mode: 'synthetic-validation', recovery: 'inspect' });
      assert.equal(host.recovery.state, 'repair-available'); assert.equal(host.recovery.unclosed, true);
      assert.equal(host.recovery.pendingInbox, 0); assert.equal(host.recovery.eventCount > 0, true);
      assert.deepEqual(await host.diagnostics(), { modelCalls: 0, blockedTools: 0, toolBodies: 0, toolErrors: 0, busy: false, mode: 'synthetic-validation', toolsBefore: [] });
      await host.close();
    });
    await check('stale-confirmation-is-rejected-without-a-write', async () => {
      const inspected = await startOwnedHost({ root: home, mode: 'synthetic-validation', recovery: 'inspect' });
      const before = inspected.recovery; await inspected.close();
      await assert.rejects(startOwnedHost({ root: home, mode: 'synthetic-validation', recovery: 'repair', expectedDigest: '0'.repeat(64), expectedJournalDigest: emptyJournalDigest }), { code: 'RECOVERY_CHANGED' });
      const again = await startOwnedHost({ root: home, mode: 'synthetic-validation', recovery: 'inspect' });
      assert.equal(again.recovery.eventCount, before.eventCount); assert.equal(again.recovery.digest, before.digest); await again.close();
    });
    await check('official-repair-closes-only-the-tail-and-adds-no-model-or-tool-work', async () => {
      const inspected = await startOwnedHost({ root: home, mode: 'synthetic-validation', recovery: 'inspect' });
      const before = inspected.recovery; await inspected.close();
      host = await startOwnedHost({ root: home, mode: 'synthetic-validation', recovery: 'repair', expectedDigest: before.digest, expectedJournalDigest: currentJournalDigest(home) });
      assert.equal(host.recovery.repaired, true); assert.equal(host.recovery.unclosed, false);
      assert.equal(host.recovery.interruptedTurns, 1); assert.equal(host.recovery.lastOutcome, 'interrupted');
      assert.equal(host.recovery.eventCount > before.eventCount, true);
      assert.equal(host.recovery.repairedEvents, 2); assert.deepEqual(host.recovery.repairedTypes, ['step/end', 'turn/end']);
      assert.deepEqual(host.recovery.postRepairTypes, []); assert.deepEqual(host.recovery.finalTypes, ['step/end', 'turn/end', 'session/end-seed']);
      assert.equal(host.recovery.repairedTypes.includes('turn/start'), false); assert.equal(host.recovery.repairedTypes.includes('turn/end'), true);
      assert.deepEqual(await host.diagnostics(), { modelCalls: 0, blockedTools: 0, toolBodies: 0, toolErrors: 0, busy: false, mode: 'synthetic-validation', toolsBefore: [] });
      const repairedCount = host.recovery.eventCount; await host.close();
      const after = await startOwnedHost({ root: home, mode: 'synthetic-validation', recovery: 'inspect' });
      try {
        assert.equal(after.recovery.state, 'interrupted-closed'); assert.equal(after.recovery.unclosed, false);
        assert.equal(after.recovery.interruptedTurns, 1); assert.equal(after.recovery.lastTurnStart, null);
        assert.equal(after.recovery.eventCount >= repairedCount, true);
      } finally { await after.close(); }
    });
    await check('closed-interrupted-session-reopens-normally-without-another-repair', async () => {
      host = await startOwnedHost({ root: home, mode: 'synthetic-validation' });
      assert.equal(host.recovery.state, 'interrupted-closed'); assert.equal(host.recovery.interruptedTurns, 1);
      assert.equal(host.recovery.lastTurnStart, null); await host.close();
      const fresh = await startOwnedHost({ root: home, mode: 'synthetic-validation', recovery: 'inspect' });
      const count = fresh.recovery.eventCount, digest = fresh.recovery.digest; await fresh.close();
      const repair = await startOwnedHost({ root: home, mode: 'synthetic-validation', recovery: 'repair', expectedDigest: digest, expectedJournalDigest: currentJournalDigest(home) });
      assert.equal(repair.recovery.repaired, false); assert.equal(repair.recovery.unclosed, false);
      assert.equal(repair.recovery.eventCount >= count, true); assert.equal(repair.recovery.lastTurnStart, null); await repair.close();
    });
    await check('two-real-pending-inbox-items-block-repair-and-are-never-cleared', async () => {
      const pendingRoot = path.join(runDir, 'pending');
      const child = spawnSync('D:/DSHDesktop/Official/DeepSeek Harness.exe', [path.join(root, 'scripts/p5/pending-inbox-child.cjs'), pendingRoot],
        { cwd: root, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', windowsHide: true, timeout: 60000 });
      assert.equal(child.status, 0, child.stderr || child.stdout);
      const inspected = await startOwnedHost({ root: pendingRoot, mode: 'synthetic-validation', recovery: 'inspect' });
      const summary = inspected.recovery;
      assert.equal(summary.unclosed, true); assert.equal(summary.pendingInbox, 2); assert.equal(summary.state, 'pending-inbox');
      await inspected.close();
      await assert.rejects(startOwnedHost({ root: pendingRoot, mode: 'synthetic-validation', recovery: 'repair', expectedDigest: summary.digest, expectedJournalDigest: currentJournalDigest(pendingRoot) }), { code: 'RECOVERY_PENDING' });
      await assert.rejects(startOwnedHost({ root: pendingRoot, mode: 'synthetic-validation' }), { code: 'HOST_RECOVERY_REQUIRED' });
      const again = await startOwnedHost({ root: pendingRoot, mode: 'synthetic-validation', recovery: 'inspect' });
      try {
        assert.equal(again.recovery.eventCount, summary.eventCount);
        assert.equal(again.recovery.pendingInbox, 2); assert.equal(again.recovery.unclosed, true);
      } finally { await again.close(); }
    });
    await check('copied-torn-tail-missing-session-and-original-bytes-are-rejected', async () => {
      const corrupt = path.join(runDir, 'corrupt-copy'), missing = path.join(runDir, 'missing-copy');
      copyOwnedRoot(home, corrupt); copyOwnedRoot(home, missing);
      const zstd = dir => { let found; const walk = d => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (n.endsWith('.zstd')) found = p; } }; walk(path.join(dir, 'home', 'sessions')); return found; };
      const original = zstd(home), originalHash = createHash('sha256').update(fs.readFileSync(original)).digest('hex');
      const damaged = zstd(corrupt); fs.appendFileSync(damaged, Buffer.from([0x00, 0x01, 0x02]));
      await assert.rejects(startOwnedHost({ root: corrupt, mode: 'synthetic-validation', recovery: 'inspect' }), error => ['HOST_STORAGE_CORRUPT', 'RECOVERY_CORRUPT', 'RECOVERY_LIMIT'].includes(error.code));
      assert.equal(createHash('sha256').update(fs.readFileSync(original)).digest('hex'), originalHash);
      fs.rmSync(path.join(missing, 'home', 'sessions'), { recursive: true, force: true });
      await assert.rejects(startOwnedHost({ root: missing, mode: 'synthetic-validation', recovery: 'inspect' }), error => ['RECOVERY_NOT_FOUND', 'HOST_STORAGE_CORRUPT'].includes(error.code));
      const created = fs.existsSync(path.join(missing, 'home', 'sessions')) ? fs.readdirSync(path.join(missing, 'home', 'sessions')).length : 0;
      assert.equal(created, 0);
      const header = path.join(runDir, 'header-copy'); copyOwnedRoot(home, header);
      const headerFile = zstd(header); fs.writeFileSync(headerFile, Buffer.from('not-a-zstd-frame'));
      await assert.rejects(startOwnedHost({ root: header, mode: 'synthetic-validation', recovery: 'inspect' }), error => ['HOST_STORAGE_CORRUPT', 'RECOVERY_CORRUPT'].includes(error.code));
      assert.equal(createHash('sha256').update(fs.readFileSync(original)).digest('hex'), originalHash);
    });
    await check('unknown-journal-entry-is-retained-and-can-only-be-abandoned', async () => {
      const journal = createRequestJournal(path.join(home, 'requests'));
      const owned = require('../../src/main/agent/host-storage.cjs').owner(home, false, 'synthetic-validation');
      const all = journal.unsettled(owned.hostId, owned.sessionId);
      assert.equal(all.length, 1); assert.equal(all[0].requestId, 'request-recovery-interrupted');
      assert.equal(journal.abandon({ hostId: all[0].hostId, sessionId: all[0].sessionId, requestId: all[0].requestId }).status, 'abandoned');
      await assert.rejects(journal.submit({ hostId: all[0].hostId, sessionId: all[0].sessionId, requestId: all[0].requestId, text: '[slow]' + 'x'.repeat(600) }, () => assert.fail('must not dispatch')), { code: 'REQUEST_ABANDONED' });
    });
  } catch (e) { failure = String(e.stack || e); }
  finally { try { await host?.close({ force: true }); } catch {} }
  const sourceUnchanged = JSON.stringify(sources) === JSON.stringify(hashes());
  const report = { pass: !failure && sourceUnchanged, failure, results, sourceUnchanged, sources, runDir,
    scope: 'owned synthetic Session only; actual installed AgentLoop repair, no model request, no tool body, no original notes/configuration/credentials/sessions' };
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ pass: report.pass, groups: results.length, evidence: path.join(runDir, 'summary.json'), failure }));
  if (!report.pass) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
