const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { fork } = require('node:child_process');
const { owner } = require('../../src/main/agent/host-storage.cjs');
const { startOwnedHost } = require('../../src/main/agent/owned-host.cjs');
const { createRequestJournal } = require('../../src/main/agent/request-journal.cjs');
const { createControlledConversation } = require('../../src/main/agent/controlled-conversation.cjs');
const root = path.resolve(__dirname, '../..'), runDir = path.join(root, '_work/p5', 'owned-host-' + Date.now() + '-' + randomUUID().slice(0, 8));
fs.mkdirSync(runDir, { recursive: true });
const files = ['host-worker.cjs', 'host-storage.cjs', 'owned-host.cjs', 'official-runtime.cjs', 'recovery-summary.cjs', 'empty-credentials.mjs', 'session-protocol.cjs', 'history-window.cjs', 'controlled-conversation.cjs', 'request-journal.cjs'].map(f => 'src/main/agent/' + f).concat(['scripts/p5/verify-owned-host.cjs', 'tests/p5/host-owner-child.cjs']);
files.push(...['recent-messages.cjs','model-network.cjs','runtime-secret.cjs','model-config.cjs'].map(f=>'src/main/agent/'+f));
const hashes = () => Object.fromEntries(files.map(f => [f, createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex')])), sources = hashes();
const results = []; let host, conversation, failure;
const wait = async (fn, label) => { const deadline = Date.now() + 12000; while (!fn()) { if (Date.now() > deadline) throw Error(label); await new Promise(resolve => setTimeout(resolve, 20)); } };
(async () => {
  const check = async (name, fn) => { await fn(); results.push({ name, pass: true }); fs.writeFileSync(path.join(runDir, 'checkpoint-' + results.length + '.json'), JSON.stringify(results), { flag: 'wx' }); };
  const home = path.join(runDir, 'controlled'), changes = [], journal = () => createRequestJournal(path.join(home, 'requests'));
  const marker = 'remember: 学习 ' + '📘abcdefg'.repeat(8);
  const attach = () => { conversation = createControlledConversation({ host, journal: journal(), changed: value => changes.push(value) }); };
  try {
    await check('explicit-validation-mode-and-official-installation-start', async () => {
      await assert.rejects(startOwnedHost({ root: home, mode: 'real-model' }), { code: 'INVALID_HOST' });
      host = await startOwnedHost({ root: home, mode: 'synthetic-validation' }); assert.equal(host.sessions.length, 1);
      const d = await host.diagnostics(); assert.equal(d.mode, 'synthetic-validation'); assert.deepEqual(d.toolsBefore, []); assert.equal(d.modelCalls, 0); assert.equal(d.toolBodies, 0);
    });
    const identity = () => ({ hostId: host.id, sessionId: host.sessions[0] }); let firstId, firstSession, firstCursor;
    await check('second-process-cannot-own-the-same-home-or-send-a-different-request', async () => {
      firstId = host.id; firstSession = host.sessions[0];
      await assert.rejects(startOwnedHost({ root: home, mode: 'synthetic-validation' }), { code: 'HOST_LOCKED' });
      assert.equal((await host.diagnostics()).modelCalls, 0);
    });
    await check('official-follow-and-prompt-feed-the-durable-conversation-core', async () => {
      attach(); assert.equal((await conversation.open(firstSession)).ok, true); firstCursor = conversation.snapshot().cursor;
      const r = await conversation.send({ requestId: 'request-remember', text: marker }); assert.equal(r.ok, true);
      await wait(() => conversation.snapshot().run === 'completed', 'first turn did not complete');
      assert.equal(conversation.snapshot().lastMessage.text, 'synthetic: ' + marker);
      assert.ok(changes.some(x => x.liveText.includes('syntheti'))); assert.ok(conversation.snapshot().cursor > firstCursor);
      assert.deepEqual(await host.inspect({ ...identity(), requestId: 'request-remember' }), { occurrences: 1, completed: true, outcome: 'completed' });
    });
    await check('real-model-loop-tool-call-is-denied-before-the-body', async () => {
      assert.equal((await conversation.send({ requestId: 'request-guard', text: '[guard-probe]' })).ok, true);
      await wait(() => conversation.snapshot().run === 'completed', 'guard turn did not complete');
      assert.equal(conversation.snapshot().lastMessage.text, 'guard refused tool'); const d = await host.diagnostics(); assert.ok(d.blockedTools >= 1); assert.equal(d.toolBodies, 0);
    });
    await check('completed-request-retry-does-not-make-another-model-call', async () => {
      const before = (await host.diagnostics()).modelCalls;
      assert.equal((await conversation.send({ requestId: 'request-guard', text: '[guard-probe]' })).data.duplicate, true);
      assert.equal((await conversation.send({ requestId: 'request-guard', text: 'changed' })).error.code, 'REQUEST_MISMATCH');
      assert.equal((await host.diagnostics()).modelCalls, before);
    });
    await check('forced-idle-exit-releases-lock-and-restores-the-same-owned-session', async () => {
      conversation.dispose(); await host.close({ force: true }); host = await startOwnedHost({ root: home, mode: 'synthetic-validation' });
      assert.equal(host.id, firstId); assert.equal(host.sessions[0], firstSession); assert.equal((await host.diagnostics()).modelCalls, 0);
      attach(); assert.equal((await conversation.open(firstSession)).ok, true); assert.ok(conversation.snapshot().cursor > firstCursor);
      await conversation.send({ requestId: 'request-recall', text: '[recall]' }); await wait(() => conversation.snapshot().run === 'completed', 'context recall did not complete');
      assert.equal(conversation.snapshot().lastMessage.text, marker);
    });
    await check('restored-broad-permission-still-cannot-bypass-the-global-tool-guard', async () => {
      await conversation.send({ requestId: 'request-guard-restored', text: '[guard-probe]' }); await wait(() => conversation.snapshot().run === 'completed', 'restored guard turn did not complete');
      const d = await host.diagnostics(); assert.ok(d.blockedTools >= 1); assert.equal(d.toolBodies, 0);
    });
    await check('official-bounded-history-reaches-beyond-thirty-and-one-hundred-messages', async () => {
      for (let i = 0; i < 55; i++) {
        assert.equal((await conversation.send({ requestId: `request-history-${i}`, text: `history-${i}` })).ok, true);
        await wait(() => conversation.snapshot().run === 'completed', `history turn ${i} did not complete`);
      }
      conversation.dispose(); attach(); assert.equal((await conversation.open(firstSession)).ok, true);
      const opening = conversation.snapshot(); assert.equal(opening.messages.length, 50); assert.equal(opening.historyHasMore, true);
      let pages = 0;
      while (conversation.snapshot().canLoadEarlier && pages < 10) {
        const result = await conversation.loadEarlier();
        if (!result.ok) throw Error(`history page ${pages + 1} failed: ${result.error?.code} before=${conversation.snapshot().historyBefore}`);
        pages++;
      }
      const s = conversation.snapshot();
      assert.ok(pages >= 3, 'expected multiple older pages'); assert.ok(s.messages.length > 100, 'expected more than one hundred rows');
      assert.equal(s.historyHasMore, false); assert.equal(s.messages.at(-1).text.startsWith('synthetic:'), true);
      const seqs = s.messages.map(m => m.seq); assert.equal(new Set(seqs).size, seqs.length);
      assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
      for (let i = 0; i < 55; i++) {
        assert.equal(s.messages.filter(m => m.role === 'user' && m.text === `history-${i}`).length, 1);
        assert.equal(s.messages.filter(m => m.role === 'assistant' && m.text === `synthetic: history-${i}`).length, 1);
      }
      assert.ok(s.messages.some(m => m.text === 'synthetic: history-0'));
    });
    await check('official-cancel-ends-an-actual-streaming-turn-without-dropping-the-session', async () => {
      await conversation.send({ requestId: 'request-cancel', text: '[slow]' + 'x'.repeat(240) });
      await wait(() => conversation.snapshot().liveText.length > 0, 'no actual incremental text before cancel');
      assert.equal((await conversation.cancel()).ok, true); await wait(() => conversation.snapshot().run === 'aborted', 'cancel did not terminate the official turn');
      assert.equal(conversation.snapshot().canSend, true);
      assert.deepEqual(await host.inspect({ ...identity(), requestId: 'request-cancel' }), { occurrences: 1, completed: true, outcome: 'aborted' });
    });
    await check('unknown-session-is-rejected-and-clean-shutdown-releases-ownership', async () => {
      await assert.rejects(host.prompt({ sessionId: 'original-unowned', requestId: 'bad', text: 'no' }), { code: 'INVALID_SESSION' });
      conversation.dispose(); await host.close(); await assert.rejects(host.diagnostics(), { code: 'DISCONNECTED' });
      host = await startOwnedHost({ root: home, mode: 'synthetic-validation' }); assert.equal(host.id, firstId); attach(); await conversation.open(firstSession);
    });
    await check('interrupted-turn-is-not-automatically-replayed-by-a-new-host', async () => {
      await conversation.send({ requestId: 'request-interrupted', text: '[slow]' + 'x'.repeat(480) }); await wait(() => conversation.snapshot().liveText.length > 0, 'interruption turn did not start');
      const observed = await host.inspect({ ...identity(), requestId: 'request-interrupted' }); assert.equal(observed.occurrences, 1); assert.equal(observed.completed, false);
      conversation.dispose(); await host.close({ force: true }); host = null;
      await assert.rejects(startOwnedHost({ root: home, mode: 'synthetic-validation' }).then(value => { host = value; return value; }), { code: 'HOST_RECOVERY_REQUIRED' });
    });
    await check('home-overlay-is-refused-before-it-can-reenable-plugins', async () => {
      const isolated = path.join(runDir, 'configuration-blocked'); owner(isolated, true); fs.mkdirSync(path.join(isolated, 'home'));
      const file = path.join(isolated, 'home/cordis.patch.yml'), body = 'untrusted synthetic configuration, never parsed'; fs.writeFileSync(file, body, { flag: 'wx' });
      await assert.rejects(startOwnedHost({ root: isolated, mode: 'synthetic-validation' }).then(value => { host = value; return value; }), { code: 'HOST_CONFIGURATION_DENIED' });
      assert.equal(fs.readFileSync(file, 'utf8'), body);
    });
    await check('parent-process-death-stops-its-worker-and-releases-the-OS-lock', async () => {
      const isolated = path.join(runDir, 'parent-death');
      const manager = fork(path.join(root, 'tests/p5/host-owner-child.cjs'), [isolated], { execArgv: [], windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      let timer;
      try {
        await new Promise((resolve, reject) => { timer = setTimeout(() => reject(Error('manager startup timeout')), 30000); manager.once('message', value => value?.ready ? resolve() : reject(Error('bad manager handshake'))); manager.once('exit', () => reject(Error('manager failed'))); });
        clearTimeout(timer); const exited = new Promise(resolve => manager.once('exit', resolve)); manager.kill(); await exited;
        const deadline = Date.now() + 12000;
        while (!host) {
          try { host = await startOwnedHost({ root: isolated, mode: 'synthetic-validation' }); }
          catch (e) { if (e.code !== 'HOST_LOCKED' || Date.now() > deadline) throw e; await new Promise(resolve => setTimeout(resolve, 200)); }
        }
        assert.equal((await host.diagnostics()).modelCalls, 0); await host.close(); host = null;
      } finally { clearTimeout(timer); if (manager.exitCode === null) manager.kill(); }
    });
  } catch (e) { failure = { code: e.code, message: String(e.message || e).slice(0, 1000), stack: String(e.stack || '').slice(0, 2000) }; }
  finally { conversation?.dispose(); if (host) await host.close().catch(() => {}); }
  const sourceUnchangedDuringRun = JSON.stringify(sources) === JSON.stringify(hashes());
  const report = { pass: !failure && sourceUnchangedDuringRun, failure, results, sourceUnchangedDuringRun, sources, runDir,
    scope: 'Installed official DSH controller/follow and real model loop with a deterministic no-network adapter, owned synthetic Session only; no original notes/configuration/credentials/sessions or paid model requests; no production UI chat claim' };
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ pass: report.pass, groups: results.length, evidence: path.join(runDir, 'summary.json'), failure })); if (!report.pass) process.exitCode = 1;
})().catch(e => { console.error(e.code || e.name); process.exitCode = 1; });
