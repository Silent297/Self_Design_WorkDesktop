const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID, createHash } = require('node:crypto');
const { createOwnedConversationService } = require('../../src/main/agent/owned-conversation-service.cjs');
const { createRequestJournal } = require('../../src/main/agent/request-journal.cjs');
const { owner } = require('../../src/main/agent/host-storage.cjs');
function fixture(overrides = {}) {
  let feed, prompts = 0, cancels = 0, closes = 0;
  const host = { id: 'owned-service-host', sessions: ['owned-session'],
    async follow(input) { feed = input; input.onFrame({ type: 'snapshot', sessionId: 'owned-session', cursor: -1 }); return { close() {} }; },
    async prompt() { prompts++; if (promptUnknown) throw new Error('transport lost'); return { accepted: true }; },
    async cancel() { cancels++; return { accepted: true }; },
    async inspect() { return { occurrences: 1, completed: true, outcome: 'completed' }; },
    async close() { closes++; }, ...overrides };
  const service = createOwnedConversationService({ root: path.resolve('_work/p5/service-unit', randomUUID()), startHost: async () => host });
  return { service, host, emit: frame => feed.onFrame({ sessionId: 'owned-session', ...frame }), counts: () => ({ prompts, cancels, closes }) };
}
const connect = s => s.connect({ mode: 'synthetic-validation' });
test('service is inactive until explicit validation mode and never accepts renderer roots', async () => {
  const f = fixture(); assert.equal(f.service.snapshot().phase, 'disconnected');
  assert.equal((await f.service.connect({ mode: 'real' })).ok, false);
  assert.equal((await f.service.connect({ mode: 'synthetic-validation', root: 'foreign' })).ok, false);
  assert.equal((await f.service.call('send', { requestId: 'r', text: 'x' })).error.code, 'DISCONNECTED');
  assert.equal((await connect(f.service)).ok, true); await f.service.close(); assert.equal(f.counts().closes, 1);
});
test('loadEarlier is an explicit bounded history operation and rejects extra input', async () => {
  const f = fixture({
    follow: async input => { input.onFrame({ type: 'snapshot', sessionId: 'owned-session', cursor: 10,
      messages: [{ seq: 5, role: 'user', text: 'new' }], historyBefore: 5, hasMore: true }); return { close() {} }; },
    page: async input => ({ messages: [{ seq: 1, role: 'assistant', text: `older-${input.beforeSeq}` }], beforeSeq: 1, hasMore: false }),
  });
  assert.equal((await connect(f.service)).ok, true);
  assert.equal(f.service.snapshot().conversation.canLoadEarlier, true);
  assert.equal((await f.service.call('loadEarlier', { beforeSeq: 1 })).error.code, 'INVALID_REQUEST');
  const result = await f.service.call('loadEarlier');
  assert.equal(result.ok, true); assert.deepEqual(result.data.messages.map(m => m.text), ['older-5', 'new']);
  assert.equal(result.data.historyHasMore, false);
  await f.service.close();
});
test('recovery inspection and repair are explicit, bounded to the selected host, and never create a session', async () => {
  const root = path.resolve('_work/p5/service-unit', randomUUID()), calls = [], own = owner(root, true, 'synthetic-validation'),
    summary = { version: 1, eventCount: 9, digest: 'a'.repeat(64), revision: 'revision-a', eventState: 'shared-frozen',
      unclosed: true, interruptedTurns: 0, pendingInbox: 0, pendingJournal: [], state: 'repair-available' };
  const host = { id: own.hostId, sessions: [own.sessionId],
    async follow(input) { input.onFrame({ type: 'snapshot', sessionId: own.sessionId, cursor: -1 }); return { close() {} }; },
    async prompt() { return { accepted: true }; }, async cancel() { return { accepted: true }; },
    async inspect() { return { occurrences: 0, completed: false }; }, async close() { calls.push('close'); }, recovery: summary };
  const repaired = { ...host, recovery: { ...summary, unclosed: false, interruptedTurns: 1, repaired: true, repairedEvents: 3 } };
  let started;
  const service = createOwnedConversationService({ root, startHost: async input => { started = input; return input.recovery === 'inspect' ? host : repaired; } });
  const inspected = await service.inspectRecovery();
  assert.equal(inspected.ok, true); assert.equal(started.recovery, 'inspect'); assert.equal(inspected.recovery.state, 'repair-available');
  assert.equal(service.snapshot().phase, 'recovery-required'); assert.equal(calls.includes('close'), true);
  const starts = calls.length;
  const stale = await service.repairRecovery({ nonce: randomUUID(), context: { ...inspected.recovery.context, serviceEpoch: inspected.recovery.context.serviceEpoch + 1 } });
  assert.equal(stale.error.code, 'RECOVERY_CHANGED'); assert.equal(calls.length, starts);
  const result = await service.repairRecovery({ nonce: randomUUID(), context: inspected.recovery.context });
  assert.equal(result.ok, true); assert.equal(started.recovery, 'repair'); assert.equal(started.expectedDigest, summary.digest);
  assert.equal(service.snapshot().phase, 'connected'); assert.equal(service.snapshot().recovery.repaired, true);
  await service.close();
});
function treeHash(root) {
  const lines = [];
  const walk = dir => {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name), stat = fs.lstatSync(file);
      if (stat.isDirectory()) { walk(file); continue; }
      lines.push(path.relative(root, file) + ':' + createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
    }
  };
  walk(root);
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}
function directRecovery(seed) {
  const root = path.resolve('_work/p5/service-unit', randomUUID()), own = owner(root, true, 'synthetic-validation');
  fs.writeFileSync(path.join(root, 'session.log'), 'synthetic official log sentinel', { flag: 'wx' });
  const summary = { version: 1, eventCount: 9, digest: 'e'.repeat(64), revision: 'revision-' + seed,
    eventState: 'shared-frozen', unclosed: true, interruptedTurns: 0, pendingInbox: 0, pendingJournal: [], state: 'repair-available' };
  let calls = 0;
  const service = createOwnedConversationService({ root, startHost: async input => {
    calls++;
    if (input.recovery === 'inspect') return { id: own.hostId, sessions: [own.sessionId], recovery: summary, close: async () => {} };
    throw Object.assign(Error('private'), { code: 'HOST_RECOVERY_REQUIRED' });
  } });
  return { root, own, service, summary, calls: () => calls, seed };
}
test('service repair rejects torn, corrupt and conflicting journals before spawning any repair host', async () => {
  for (const kind of ['corrupt', 'torn', 'conflict']) {
    const f = directRecovery(kind);
    assert.equal((await connect(f.service)).error.code, 'HOST_RECOVERY_REQUIRED');
    const inspected = await f.service.inspectRecovery();
    assert.equal(inspected.ok, true);
    const journalRoot = path.join(f.root, 'requests'), journal = createRequestJournal(journalRoot);
    if (kind === 'corrupt') {
      fs.mkdirSync(journalRoot, { recursive: true });
      fs.writeFileSync(path.join(journalRoot, 'not-a-key'), 'corrupt');
    } else {
      const input = { hostId: f.own.hostId, sessionId: f.own.sessionId, requestId: 'request-' + kind, text: 'synthetic' };
      await journal.submit(input, async () => ({}));
      if (kind === 'torn') {
        const loc = fs.readdirSync(journalRoot)[0], intent = path.join(journalRoot, loc, 'intent.json');
        fs.writeFileSync(intent, '{');
      } else {
        await journal.reconcile(input, async () => ({ occurrences: 2, completed: false }));
      }
    }
    const before = treeHash(f.root), calls = f.calls();
    const result = await f.service.repairRecovery({ nonce: randomUUID(), context: inspected.recovery.context });
    assert.equal(result.ok, false); assert.equal(result.error.code, 'RECOVERY_CORRUPT');
    assert.equal(f.calls(), calls); assert.equal(treeHash(f.root), before);
    assert.equal(f.service.snapshot().phase, 'recovery-required');
    await f.service.close();
  }
});
test('service repair revalidates an unknown journal but keeps it for manual abandonment', async () => {
  const root = path.resolve('_work/p5/service-unit', randomUUID()), own = owner(root, true, 'synthetic-validation');
  const summary = { version: 1, eventCount: 7, digest: 'd'.repeat(64), revision: 'revision-unknown', eventState: 'shared-frozen',
    unclosed: true, interruptedTurns: 0, pendingInbox: 0, pendingJournal: [], state: 'repair-available' };
  const journal = createRequestJournal(path.join(root, 'requests'));
  const request = { hostId: own.hostId, sessionId: own.sessionId, requestId: 'request-unknown', text: 'synthetic' };
  await journal.submit(request, async () => ({}));
  let calls = 0;
  const repaired = { id: own.hostId, sessions: [own.sessionId], recovery: { ...summary, repaired: true, repairedEvents: 3 },
    follow(input) { input.onFrame({ type: 'snapshot', sessionId: own.sessionId, cursor: -1 }); return { close() {} }; },
    async prompt() { return { accepted: true }; }, async cancel() { return { accepted: true }; },
    async inspect() { return { occurrences: 0, completed: false }; }, async close() {} };
  const service = createOwnedConversationService({ root, startHost: async input => {
    calls++;
    if (input.recovery === 'inspect') return { id: own.hostId, sessions: [own.sessionId], recovery: summary, close: async () => {} };
    if (input.recovery === 'repair') return repaired;
    throw Object.assign(Error('private'), { code: 'HOST_RECOVERY_REQUIRED' });
  } });
  assert.equal((await connect(service)).error.code, 'HOST_RECOVERY_REQUIRED');
  const inspected = await service.inspectRecovery();
  assert.equal(inspected.ok, true);
  const result = await service.repairRecovery({ nonce: randomUUID(), context: inspected.recovery.context });
  assert.equal(result.ok, true); assert.equal(calls, 3); assert.equal(result.recovery.pendingJournal.length, 1);
  assert.equal(result.recovery.pendingJournal[0].status, 'unknown'); assert.equal(journal.lookup(request).status, 'unknown');
  await service.close();
});
test('repair nonce and old contexts are one-time and cannot be replayed', async () => {
  const root = path.resolve('_work/p5/service-unit', randomUUID()), own = owner(root, true, 'synthetic-validation');
  const summary = { version: 1, eventCount: 9, digest: 'f'.repeat(64), revision: 'revision-replay', eventState: 'shared-frozen',
    unclosed: true, interruptedTurns: 0, pendingInbox: 0, pendingJournal: [], state: 'repair-available' };
  let repairs = 0;
  const service = createOwnedConversationService({ root, startHost: async input => {
    if (input.recovery === 'inspect') return { id: own.hostId, sessions: [own.sessionId], recovery: summary, close: async () => {} };
    if (input.recovery === 'repair') { repairs++; throw Object.assign(Error('synthetic'), { code: 'RECOVERY_FAILED' }); }
    throw Object.assign(Error('private'), { code: 'HOST_RECOVERY_REQUIRED' });
  } });
  assert.equal((await connect(service)).error.code, 'HOST_RECOVERY_REQUIRED');
  const inspected = await service.inspectRecovery(); assert.equal(inspected.ok, true);
  const confirmation = { nonce: randomUUID(), context: inspected.recovery.context };
  assert.equal((await service.repairRecovery(confirmation)).error.code, 'RECOVERY_FAILED'); assert.equal(repairs, 1);
  assert.equal((await service.repairRecovery(confirmation)).error.code, 'RECOVERY_CHANGED'); assert.equal(repairs, 1);
  await service.close();
});
test('cancel is denied before correlated output; accepted cancellation is not completion', async () => {
  const f = fixture(); await connect(f.service);
  await f.service.call('send', { requestId: 'r', text: 'x' });
  assert.equal((await f.service.call('cancel')).error.code, 'CANCEL_NOT_STREAMING');
  f.emit({ type: 'delta', requestId: 'other', text: 'wrong' }); assert.equal(f.service.snapshot().conversation.canCancel, false);
  f.emit({ type: 'delta', requestId: 'r', text: 'stream' }); assert.equal(f.service.snapshot().conversation.canCancel, true);
  assert.equal((await f.service.call('cancel')).ok, true); assert.equal(f.service.snapshot().conversation.run, 'canceling');
  f.emit({ type: 'event', seq: 0, kind: 'turn/end', requestId: 'r', outcome: 'aborted' });
  await f.service.call('send', { requestId: 'next', text: 'next' }); assert.equal(f.service.snapshot().conversation.canCancel, false);
  await f.service.close(); assert.deepEqual(f.counts(), { prompts: 2, cancels: 1, closes: 1 });
});
test('close during startup awaits and releases a late host without following', async () => {
  let release, closed = 0, followed = 0;
  const service = createOwnedConversationService({ root: path.resolve('_work/p5/service-unit', randomUUID()),
    startHost: () => new Promise(resolve => { release = resolve; }) });
  const opening = connect(service), closing = service.close();
  release({ close: async () => { closed++; }, follow() { followed++; } });
  assert.equal((await opening).ok, false); await closing;
  assert.equal(closed, 1); assert.equal(followed, 0); assert.equal(service.snapshot().phase, 'disconnected');
});

function deferred() {
  let resolve;
  const promise = new Promise(res => { resolve = res; });
  return { promise, resolve };
}
async function pendingRecovery({ snapshotDeferred = false, inspectDeferred = false, cancelDeferred = false, promptUnknown = false } = {}) {
  const root = path.resolve('_work/p5/service-unit', randomUUID()), own = owner(root, true, 'synthetic-validation');
  const raw = { version: 1, eventCount: 4, digest: 'a'.repeat(64), revision: 'revision-pending',
    eventState: 'shared-frozen', unclosed: false, interruptedTurns: 1, pendingInbox: 0, pendingJournal: [], state: 'interrupted-closed' };
  const snap = deferred(), insStart = deferred(), insResult = deferred(), cancelStart = deferred(), cancelResult = deferred();
  let prompts = 0, feed;
  const host = { id: own.hostId, sessions: [own.sessionId], recovery: raw,
    async follow(input) { feed = input; input.onFrame({ type: 'snapshot', sessionId: own.sessionId, cursor: -1 }); return { close() {} }; },
    async prompt() { prompts++; if (promptUnknown) throw new Error('transport lost'); return { accepted: true }; },
    async inspect() { insStart.resolve(); return inspectDeferred ? insResult.promise : { occurrences: 1, completed: true, outcome: 'completed' }; },
    async cancel() { cancelStart.resolve(); return cancelDeferred ? cancelResult.promise : { accepted: true }; },
    async recoverySnapshot() { snap.resolve(); return snapshotDeferred ? snap.promise : raw; },
    async close() {} };
  const service = createOwnedConversationService({ root, startHost: async () => host });
  assert.equal((await connect(service)).ok, true);
  assert.equal((await service.call('send', { requestId: 'req-old', text: 'x' })).ok, true);
  const validConfirmation = async () => {
    const inspected = await service.inspectCurrentRecovery(); assert.equal(inspected.ok, true);
    const st = service.snapshot().conversation;
    return { nonce: randomUUID(), context: { ...inspected.recovery.context, requestId: st.requestId,
      run: st.run, status: st.status, pendingInbox: inspected.recovery.pendingInbox } };
  };
  return { root, own, raw, host, service, prompts: () => prompts, snapStarted: snap.promise,
    emitDelta: text => feed.onFrame({ type: 'delta', sessionId: own.sessionId, requestId: 'req-old', text }),
    inspectStarted: insStart.promise, cancelStarted: cancelStart.promise, validConfirmation,
    resolveSnapshot: () => snap.resolve(), resolveInspect: value => insResult.resolve(value), resolveCancel: value => cancelResult.resolve(value) };
}
async function journalStatus(f, requestId) {
  return createRequestJournal(path.join(f.root, 'requests')).lookup({ hostId: f.own.hostId, sessionId: f.own.sessionId, requestId });
}
test('service abandon rejects a changed scope even when raw and journal are unchanged', async () => {
  const f = await pendingRecovery();
  const confirmation = await f.validConfirmation(), journalHash = treeHash(path.join(f.root, 'requests'));
  const result = await f.service.call('abandon', { confirmation: { ...confirmation, context: { ...confirmation.context, scope: 'foreign' } } });
  assert.equal(result.error.code, 'RECOVERY_CHANGED');
  assert.equal(f.service.snapshot().conversation.canSend, false);
  assert.equal(treeHash(path.join(f.root, 'requests')), journalHash);
  assert.equal((await journalStatus(f, 'req-old')).status, 'accepted');
  assert.equal(f.prompts(), 1);
  await f.service.close();
});
test('service abandon rejects changed raw digest and pending inbox without consuming the old request', async () => {
  const f = await pendingRecovery();
  const confirmation = await f.validConfirmation(), journalHash = treeHash(path.join(f.root, 'requests'));
  const original = f.raw.digest;
  f.raw.digest = 'b'.repeat(64);
  let result = await f.service.call('abandon', { confirmation });
  assert.equal(result.error.code, 'RECOVERY_CHANGED');
  f.raw.digest = original; f.raw.pendingInbox = 1;
  result = await f.service.call('abandon', { confirmation });
  assert.equal(result.error.code, 'RECOVERY_CHANGED');
  f.raw.pendingInbox = 0;
  result = await f.service.call('abandon', { confirmation: { ...confirmation, context: { ...confirmation.context, pendingInbox: 1 } } });
  assert.equal(result.error.code, 'RECOVERY_CHANGED');
  assert.equal(f.service.snapshot().conversation.canSend, false);
  assert.equal(treeHash(path.join(f.root, 'requests')), journalHash);
  assert.equal((await journalStatus(f, 'req-old')).status, 'accepted');
  await f.service.close();
});
test('service abandon nonce and old request context replay remain rejected after a new request', async () => {
  const f = await pendingRecovery();
  const confirmation = await f.validConfirmation();
  assert.equal((await f.service.call('abandon', { confirmation })).ok, true);
  assert.equal((await journalStatus(f, 'req-old')).status, 'abandoned');
  assert.equal(f.service.snapshot().conversation.canSend, true);
  const replay = await f.service.call('abandon', { confirmation });
  assert.equal(replay.error.code, 'RECOVERY_CHANGED');
  assert.equal((await journalStatus(f, 'req-old')).status, 'abandoned');
  assert.equal(f.service.snapshot().conversation.canSend, true);
  assert.equal((await f.service.call('send', { requestId: 'req-new', text: 'y' })).ok, true);
  const old = await f.service.call('abandon', { confirmation: { nonce: randomUUID(), context: confirmation.context } });
  assert.equal(old.error.code, 'RECOVERY_CHANGED');
  assert.equal((await journalStatus(f, 'req-old')).status, 'abandoned');
  assert.equal((await journalStatus(f, 'req-new')).status, 'accepted');
  assert.equal(f.service.snapshot().conversation.requestId, 'req-new');
  assert.equal(f.prompts(), 2);
  await f.service.close();
});
test('service abandon revalidates after a deferred recoverySnapshot against inspectCurrentRecovery', async () => {
  const f = await pendingRecovery();
  const confirmation = await f.validConfirmation();
  fs.writeFileSync(path.join(f.root, 'session.log'), 'synthetic-session', { flag: 'wx' });
  const before = treeHash(f.root), journalHash = treeHash(path.join(f.root, 'requests')), prompts = f.prompts();
  const started = deferred(), snap = deferred();
  f.host.recoverySnapshot = async () => { started.resolve(); return snap.promise; };
  const abandoning = f.service.call('abandon', { confirmation });
  await started.promise;
  const inspecting = f.service.inspectCurrentRecovery();
  assert.equal(f.service.snapshot().recoveryInspecting, true);
  snap.resolve(f.raw);
  const result = await abandoning;
  assert.ok(['REQUEST_BUSY', 'RECOVERY_CHANGED'].includes(result.error.code), result.error.code);
  await inspecting;
  assert.equal(treeHash(f.root), before);
  assert.equal(treeHash(path.join(f.root, 'requests')), journalHash);
  assert.equal((await journalStatus(f, 'req-old')).status, 'accepted');
  assert.equal(f.service.snapshot().conversation.canSend, false);
  assert.equal(f.prompts(), prompts);
  const replay = await f.service.call('abandon', { confirmation });
  assert.equal(replay.error.code, 'RECOVERY_CHANGED');
  assert.equal(treeHash(f.root), before);
  assert.equal((await journalStatus(f, 'req-old')).status, 'accepted');
  await f.service.close();
});
test('service manual abandon still closes an unknown request', async () => {
  const f = await pendingRecovery({ promptUnknown: true });
  assert.equal(f.service.snapshot().conversation.run, 'unknown');
  const confirmation = await f.validConfirmation();
  const result = await f.service.call('abandon', { confirmation });
  assert.equal(result.ok, true);
  assert.equal(result.data.run, 'abandoned');
  assert.equal((await journalStatus(f, 'req-old')).status, 'abandoned');
  assert.equal(f.service.snapshot().conversation.canSend, true);
  assert.equal(f.prompts(), 1);
  await f.service.close();
});
test('service call abandon is busy while inspectCurrentRecovery is deferred', async () => {
  const f = await pendingRecovery({ snapshotDeferred: true });
  const journalHash = treeHash(path.join(f.root, 'requests'));
  const inspecting = f.service.inspectCurrentRecovery();
  await f.snapStarted;
  const result = await f.service.call('abandon', { confirmation: { nonce: randomUUID(), context: {} } });
  assert.equal(result.error.code, 'REQUEST_BUSY');
  assert.equal(treeHash(path.join(f.root, 'requests')), journalHash);
  f.resolveSnapshot(); await inspecting;
  await f.service.close();
});
test('service abandon cannot win against a deferred reconcile inspect', async () => {
  const f = await pendingRecovery({ inspectDeferred: true });
  const confirmation = await f.validConfirmation(), journalHash = treeHash(path.join(f.root, 'requests'));
  const reconcile = f.service.call('reconcile');
  await f.inspectStarted;
  const result = await f.service.call('abandon', { confirmation });
  assert.equal(result.error.code, 'REQUEST_BUSY');
  assert.equal(treeHash(path.join(f.root, 'requests')), journalHash);
  assert.equal((await journalStatus(f, 'req-old')).status, 'accepted');
  assert.equal(f.prompts(), 1);
  f.resolveInspect({ occurrences: 1, completed: true, outcome: 'completed' });
  assert.equal((await reconcile).ok, true);
  assert.equal((await journalStatus(f, 'req-old')).status, 'completed');
  await f.service.close();
});
test('service abandon cannot win while a deferred cancel transport is open', async () => {
  const f = await pendingRecovery({ cancelDeferred: true });
  f.emitDelta('x'); assert.equal(f.service.snapshot().conversation.canCancel, true);
  const cancel = f.service.call('cancel');
  await f.cancelStarted;
  const confirmation = await f.validConfirmation(), journalHash = treeHash(path.join(f.root, 'requests'));
  const result = await f.service.call('abandon', { confirmation });
  assert.equal(result.error.code, 'REQUEST_BUSY');
  assert.equal(treeHash(path.join(f.root, 'requests')), journalHash);
  assert.equal((await journalStatus(f, 'req-old')).status, 'accepted');
  assert.equal(f.prompts(), 1);
  f.resolveCancel({ accepted: true });
  assert.equal((await cancel).ok, true);
  assert.equal((await journalStatus(f, 'req-old')).status, 'accepted');
  await f.service.close();
});
test('failure is sanitized and service can retry; unknown operations cannot reach host', async () => {
  let attempts = 0; const f = fixture();
  const service = createOwnedConversationService({ root: path.resolve('_work/p5/service-unit', randomUUID()), startHost: async () => { if (!attempts++) throw Error('secret'); return f.host; } });
  assert.deepEqual(await connect(service), { ok: false, error: { code: 'HOST_CONNECTION_FAILED' } });
  assert.equal((await connect(service)).ok, true);
  assert.equal((await service.call('prompt')).error.code, 'INVALID_REQUEST');
  assert.equal((await service.call('cancel', { sessionId: 'foreign' })).error.code, 'INVALID_REQUEST');
  await Promise.all([service.close(), service.close()]); assert.equal(f.counts().closes, 1);
});
