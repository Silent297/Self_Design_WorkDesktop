const { test } = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path'), { randomUUID } = require('node:crypto');
const { createOwnedConversationService } = require('../../src/main/agent/owned-conversation-service.cjs');
function fixture(overrides = {}) {
  let feed, prompts = 0, cancels = 0, closes = 0;
  const host = { id: 'owned-service-host', sessions: ['owned-session'],
    async follow(input) { feed = input; input.onFrame({ type: 'snapshot', sessionId: 'owned-session', cursor: -1 }); return { close() {} }; },
    async prompt() { prompts++; return { accepted: true }; },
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
test('failure is sanitized and service can retry; unknown operations cannot reach host', async () => {
  let attempts = 0; const f = fixture();
  const service = createOwnedConversationService({ root: path.resolve('_work/p5/service-unit', randomUUID()), startHost: async () => { if (!attempts++) throw Error('secret'); return f.host; } });
  assert.deepEqual(await connect(service), { ok: false, error: { code: 'HOST_CONNECTION_FAILED' } });
  assert.equal((await connect(service)).ok, true);
  assert.equal((await service.call('prompt')).error.code, 'INVALID_REQUEST');
  assert.equal((await service.call('cancel', { sessionId: 'foreign' })).error.code, 'INVALID_REQUEST');
  await Promise.all([service.close(), service.close()]); assert.equal(f.counts().closes, 1);
});
