const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
const { createRequestJournal } = require('../../src/main/agent/request-journal.cjs');
const { createControlledConversation } = require('../../src/main/agent/controlled-conversation.cjs');
function fixture({ timeoutMs = 1000, ...overrides } = {}) {
  const root = path.resolve('_work/p5/conversation-unit', randomUUID()); fs.mkdirSync(root, { recursive: true });
  const journal = createRequestJournal(root), calls = [], follows = [], changes = [];
  const host = { id: 'owned-host-fixture', sessions: ['session-one', 'session-two'],
    async follow(options) { calls.push('follow'); follows.push(options); options.onFrame({ type: 'snapshot', sessionId: options.sessionId, cursor: -1 }); return { close() { calls.push('close-follow'); } }; },
    async prompt(input) { calls.push(['prompt', input]); return { accepted: true }; },
    async cancel(input) { calls.push(['cancel', input]); return { accepted: true }; },
    async inspect(input) { calls.push(['inspect', input]); return { occurrences: 1, completed: true, outcome: 'completed' }; },
    ...overrides,
  };
  const conversation = createControlledConversation({ host, journal, timeoutMs, changed: x => changes.push(x) });
  const emit = data => follows.at(-1).onFrame({ sessionId: follows.at(-1).sessionId, ...data });
  return { root, journal, host, conversation, calls, follows, changes, emit };
}
const send = (c, requestId = 'request-one', text = 'synthetic prompt') => c.send({ requestId, text });
const tick = () => new Promise(resolve => setImmediate(resolve));
test('reconnected text history never settles an uncertain request without terminal evidence', async t => {
  const f = fixture({prompt:async()=>{throw Error('lost reply');}});t.after(()=>f.conversation.dispose());
  await f.conversation.open('session-one');await send(f.conversation);
  f.host.follow=async options=>{options.onFrame({type:'snapshot',sessionId:options.sessionId,cursor:4,messages:[{seq:3,role:'assistant',text:'looks complete'}]});return {close(){}};};
  assert.equal((await f.conversation.open('session-one')).ok,true);
  const s=f.conversation.snapshot();assert.equal(s.messages[0].text,'looks complete');assert.equal(s.run,'unknown');assert.equal(s.canSend,false);
});
test('manual abandonment is explicit, releases only the unknown barrier, and never retries the old ID', async t => {
  const f = fixture(); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  await send(f.conversation); f.follows.at(-1).onClose();
  f.host.follow = async options => { options.onFrame({ type: 'snapshot', sessionId: options.sessionId, cursor: 0 }); return { close() {} }; };
  assert.equal((await f.conversation.open('session-one')).ok, true);
  assert.equal(f.conversation.snapshot().run, 'unknown'); assert.equal(f.conversation.snapshot().canSend, false);
  assert.equal((await f.conversation.abandon({ requestId: 'request-one' })).ok, true);
  assert.equal(f.conversation.snapshot().run, 'abandoned'); assert.equal(f.conversation.snapshot().canSend, true);
  assert.equal(f.calls.filter(x => Array.isArray(x) && x[0] === 'prompt').length, 1);
  assert.equal((await f.conversation.send({ requestId: 'request-one', text: 'synthetic prompt' })).error.code, 'REQUEST_ABANDONED');
  assert.equal(f.calls.filter(x => Array.isArray(x) && x[0] === 'prompt').length, 1);
  assert.equal((await f.conversation.send({ requestId: 'request-new', text: 'new prompt' })).ok, true);
});
test('abandon cannot race an in-flight dispatch', async t => {
  let release, dispatches = 0;
  const f = fixture({ prompt: () => { dispatches++; return new Promise(resolve => { release = resolve; }); } });
  t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  const pending = send(f.conversation);
  for (let i = 0; i < 20 && dispatches === 0; i++) await tick();
  assert.equal((await f.conversation.abandon({ requestId: 'request-one' })).error.code, 'REQUEST_BUSY');
  release({ accepted: true }); await pending;
  assert.equal(dispatches, 1);
});
test('no startup activity; only a main-process-selected owned session may be followed', async t => {
  const f = fixture(); t.after(() => f.conversation.dispose()); assert.deepEqual(f.calls, []); assert.equal(f.conversation.snapshot().canSend, false);
  assert.equal((await f.conversation.open('original-unowned-session')).error.code, 'INVALID_SESSION'); assert.deepEqual(f.calls, []);
  assert.equal((await f.conversation.open('session-one')).ok, true); assert.deepEqual(f.calls, ['follow']); assert.equal(f.conversation.snapshot().canSend, true);
});
test('send, correlated text deltas, final message and turn completion use the same stable request', async t => {
  const f = fixture(); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  assert.equal((await send(f.conversation)).ok, true); assert.equal(f.conversation.snapshot().run, 'running');
  f.emit({ type: 'delta', requestId: 'other-request', text: 'must not appear' }); assert.equal(f.conversation.snapshot().liveText, '');
  f.emit({ type: 'delta', requestId: 'request-one', text: '<script>plain text</script>' }); assert.equal(f.conversation.snapshot().liveText, '<script>plain text</script>');
  f.emit({ type: 'event', seq: 0, kind: 'assistant/message', requestId: 'request-one', text: 'answer' }); assert.equal(f.conversation.snapshot().lastMessage.text, 'answer'); assert.equal(f.conversation.snapshot().liveText, '');
  f.emit({ type: 'event', seq: 1, kind: 'turn/end', requestId: 'request-one', outcome: 'completed' });
  assert.equal(f.conversation.snapshot().run, 'completed'); assert.equal(f.conversation.snapshot().canSend, true);
  const req = f.calls.find(x => Array.isArray(x) && x[0] === 'prompt')[1]; assert.deepEqual(req, { sessionId: 'session-one', requestId: 'request-one', text: 'synthetic prompt' });
  await send(f.conversation, 'request-two'); assert.equal(f.calls.filter(x => Array.isArray(x) && x[0] === 'prompt').length, 2);
});
test('simultaneous send and session switches cannot dispatch a second active request', async t => {
  let release; const f = fixture({ prompt: () => new Promise(resolve => { release = resolve; }) }); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  const pending = send(f.conversation); await tick();
  assert.equal((await send(f.conversation, 'request-two')).error.code, 'SESSION_BUSY'); assert.equal((await f.conversation.open('session-two')).error.code, 'SESSION_BUSY');
  release({ accepted: true }); await pending; assert.equal((await send(f.conversation, 'request-two')).error.code, 'SESSION_BUSY');
});
test('cancel is available while prompt acceptance is pending, and acceptance never means aborted', async t => {
  let release; const f = fixture({ prompt: () => new Promise(resolve => { release = resolve; }) }); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  const pending = send(f.conversation); await tick(); assert.equal((await f.conversation.cancel()).ok, true); assert.equal(f.conversation.snapshot().run, 'canceling');
  release({ accepted: true }); await pending; assert.equal(f.conversation.snapshot().run, 'canceling'); assert.equal(f.conversation.snapshot().canSend, false);
  f.emit({ type: 'event', seq: 0, kind: 'turn/end', requestId: 'other-request', outcome: 'aborted' }); assert.equal(f.conversation.snapshot().run, 'canceling');
  f.emit({ type: 'event', seq: 1, kind: 'turn/end', requestId: 'request-one', outcome: 'aborted' }); assert.equal(f.conversation.snapshot().run, 'aborted');
});
test('terminal event arriving before prompt RPC response cannot regress to running', async t => {
  let release; const f = fixture({ prompt: () => new Promise(resolve => { release = resolve; }) }); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  const pending = send(f.conversation); await tick(); f.emit({ type: 'event', seq: 0, kind: 'turn/end', requestId: 'request-one', outcome: 'completed' });
  release({ accepted: true }); const response = await pending; assert.equal(response.data.run, 'completed'); assert.equal(response.data.canSend, true);
});
test('lost response is bounded and explicit same-ID retry never reissues a prompt', async t => {
  let calls = 0; const f = fixture({ timeoutMs: 25, prompt: () => { calls++; return new Promise(() => {}); } }); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  const first = await send(f.conversation); assert.equal(first.data.admission, 'unknown'); assert.equal(f.conversation.snapshot().run, 'unknown');
  assert.equal((await send(f.conversation)).data.duplicate, true); assert.equal(calls, 1); assert.equal((await send(f.conversation, 'new-id')).error.code, 'SESSION_BUSY');
});
test('restart reconnects to an uncertain request and requires history evidence instead of a resend', async t => {
  const f = fixture({ prompt: async () => { throw Error('lost response'); } }); await f.conversation.open('session-one'); await send(f.conversation); f.conversation.dispose();
  let prompts = 0, follows = 0; const restored = createControlledConversation({ journal: createRequestJournal(f.root), host: { ...f.host,
    follow(options) { follows++; options.onFrame({ type: 'snapshot', sessionId: options.sessionId, cursor: 10 }); return { close() {} }; },
    prompt() { prompts++; assert.fail('must not resend'); },
  } }); t.after(() => restored.dispose());
  assert.equal((await restored.open('session-one')).ok, true); assert.equal(restored.snapshot().run, 'unknown'); assert.equal(restored.snapshot().requestId, 'request-one');
  assert.equal((await restored.reconcile()).data.run, 'completed'); assert.equal(restored.snapshot().canSend, true); assert.equal(prompts, 0); assert.equal(follows, 1);
});
test('zero-match history stays unknown; duplicate-match history blocks the session', async t => {
  const f = fixture({ prompt: async () => ({}), inspect: async () => ({ occurrences: 0, completed: false }) }); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one'); await send(f.conversation);
  assert.equal((await f.conversation.reconcile()).data.run, 'unknown'); f.host.inspect = async () => ({ occurrences: 2, completed: false });
  assert.equal((await f.conversation.reconcile()).data.run, 'conflict'); assert.equal(f.conversation.snapshot().canSend, false); assert.equal((await send(f.conversation)).error.code, 'SESSION_BUSY');
});
test('late frames and RPC results after disconnect cannot revive a session or erase admission evidence', async t => {
  let release; const f = fixture({ prompt: () => new Promise(resolve => { release = resolve; }) }); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  const pending = send(f.conversation); await tick(); const old = f.follows[0]; f.conversation.disconnect();
  old.onFrame({ type: 'snapshot', sessionId: 'session-one', cursor: 999 }); old.onFrame({ type: 'delta', sessionId: 'session-one', requestId: 'request-one', text: 'stale' });
  release({ accepted: true }); await pending; assert.equal(f.conversation.snapshot().status, 'offline'); assert.equal(f.conversation.snapshot().run, 'unknown'); assert.equal(f.conversation.snapshot().liveText, '');
  assert.equal(f.journal.lookup({ hostId: f.host.id, sessionId: 'session-one', requestId: 'request-one' }).status, 'accepted');
});
test('stream gaps, wrong identities and overflow stop following without triggering another prompt', async t => {
  for (const bad of [{ type: 'event', seq: 2, kind: 'other' }, { type: 'snapshot', cursor: 0, sessionId: 'foreign' }, { type: 'delta', requestId: 'request-one', text: 'x'.repeat(65537) }]) {
    const f = fixture(); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one'); await send(f.conversation); f.emit(bad);
    assert.equal(f.conversation.snapshot().status, 'offline'); assert.equal(f.conversation.snapshot().canSend, false); assert.equal(f.calls.filter(x => Array.isArray(x) && x[0] === 'prompt').length, 1);
  }
});
test('stream buffers stay bounded and do not become durable prompt/history storage', async t => {
  const f = fixture(); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one'); await send(f.conversation);
  for (let i = 0; i < 4; i++) f.emit({ type: 'delta', requestId: 'request-one', text: 'x'.repeat(65536) });
  assert.equal(f.conversation.snapshot().liveText.length, 262144); f.emit({ type: 'delta', requestId: 'request-one', text: 'x' }); assert.equal(f.conversation.snapshot().error, 'STREAM_LIMIT');
});
test('reopening a connection revokes old callbacks and cannot activate an unowned session', async t => {
  const f = fixture(); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one'); const old = f.follows[0]; await f.conversation.open('session-two');
  old.onClose(); old.onFrame({ type: 'event', seq: 0, sessionId: 'session-one', kind: 'assistant/message', text: 'stale' }); assert.equal(f.conversation.snapshot().status, 'ready'); assert.equal(f.conversation.snapshot().sessionId, 'session-two'); assert.equal(f.conversation.snapshot().lastMessage, null);
});
test('failed cancellation preserves uncertainty and cannot falsely complete the request', async t => {
  const f = fixture({ cancel: async () => { throw Object.assign(Error('token=private'), { code: 'PRIVATE_SECRET_TOKEN' }); } }); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one'); await send(f.conversation);
  const response = await f.conversation.cancel(); assert.equal(response.ok, false); assert.equal(response.error.code, 'CONVERSATION_ERROR'); assert.ok(!JSON.stringify(response).toLowerCase().includes('private')); assert.equal(f.conversation.snapshot().run, 'unknown'); assert.equal(f.conversation.snapshot().canSend, false);
});
test('snapshot handshake has a deadline and closes a late subscription', async t => {
  let release, closed = 0;
  const f = fixture({ timeoutMs: 25, follow: () => new Promise(resolve => { release = resolve; }) }); t.after(() => f.conversation.dispose());
  assert.equal((await f.conversation.open('session-one')).error.code, 'TIMEOUT'); release({ close() { closed++; } }); await tick(); assert.equal(closed, 1); assert.equal(f.conversation.snapshot().status, 'offline');
});
test('untrusted send fields and changed-body retries are refused without losing the current run', async t => {
  const f = fixture(); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  assert.equal((await f.conversation.send({ requestId: 'request-one', text: 'synthetic', sessionId: 'session-two' })).error.code, 'INVALID_REQUEST'); assert.equal(f.calls.filter(Array.isArray).length, 0);
  await send(f.conversation); const prior = f.conversation.snapshot(); assert.equal((await send(f.conversation, 'request-one', 'changed')).error.code, 'REQUEST_MISMATCH'); assert.equal(f.conversation.snapshot().run, prior.run); assert.equal(f.conversation.snapshot().requestId, prior.requestId);
});
test('dispose is idempotent, clears transient text, and refuses all subsequent actions', async () => {
  const f = fixture(); await f.conversation.open('session-one'); await send(f.conversation); f.emit({ type: 'delta', requestId: 'request-one', text: 'transient private text' });
  f.conversation.dispose(); f.conversation.dispose(); assert.equal(f.conversation.snapshot().liveText, ''); assert.equal(f.conversation.snapshot().canSend, false); assert.equal((await send(f.conversation)).error.code, 'DISPOSED'); assert.equal(f.calls.filter(x => x === 'close-follow').length, 1);
});
test('duplicate checking retains live chunks and the accepted cancellation state', async t => {
  const f = fixture(); t.after(() => f.conversation.dispose()); await f.conversation.open('session-one'); await send(f.conversation);
  f.emit({ type: 'delta', requestId: 'request-one', text: 'keep this stream' }); await f.conversation.cancel();
  assert.equal((await send(f.conversation)).data.duplicate, true); assert.equal(f.conversation.snapshot().liveText, 'keep this stream'); assert.equal(f.conversation.snapshot().run, 'canceling');
  assert.equal((await f.conversation.cancel()).error.code, 'CANCEL_PENDING'); assert.equal(f.calls.filter(x => Array.isArray(x) && x[0] === 'cancel').length, 1);
});
test('a late session-wide cancel cannot spill into a new request after its timeout', async t => {
  let release; const f = fixture({ timeoutMs: 25, cancel: () => new Promise(resolve => { release = resolve; }) }); t.after(() => f.conversation.dispose());
  await f.conversation.open('session-one'); await send(f.conversation); assert.equal((await f.conversation.cancel()).error.code, 'TIMEOUT');
  f.emit({ type: 'event', seq: 0, kind: 'turn/end', requestId: 'request-one', outcome: 'completed' }); assert.equal(f.conversation.snapshot().canSend, false);
  assert.equal((await send(f.conversation, 'request-two')).error.code, 'SESSION_BUSY'); assert.equal((await f.conversation.open('session-two')).error.code, 'SESSION_BUSY');
  release({ accepted: true }); await tick(); assert.equal(f.conversation.snapshot().canSend, true);
});
test('failure of an obsolete connection attempt cannot overwrite the next connection', async t => {
  let release, tries = 0;
  const f = fixture({ timeoutMs: 30, follow(options) {
    if (++tries === 1) return new Promise(resolve => { release = resolve; });
    options.onFrame({ type: 'snapshot', sessionId: options.sessionId, cursor: -1 }); return { close() {} };
  } }); t.after(() => f.conversation.dispose());
  const first = f.conversation.open('session-one'); await tick(); f.conversation.disconnect(); await f.conversation.open('session-two');
  release({ close() {} }); await first; assert.equal(f.conversation.snapshot().status, 'ready'); assert.equal(f.conversation.snapshot().sessionId, 'session-two'); assert.equal(f.conversation.snapshot().error, null);
});
