const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
const { createRequestJournal } = require('../../src/main/agent/request-journal.cjs');
const { createControlledConversation } = require('../../src/main/agent/controlled-conversation.cjs');
const { createNormalizer } = require('../../src/main/agent/session-protocol.cjs');
const { excerpt, normalizeMessages, mergeMessages, pageMessages } = require('../../src/main/agent/history-window.cjs');
const event = (seq, type, data) => ({ event: { seq, type, data } });
const tick = () => new Promise(resolve => setImmediate(resolve));

test('long records keep exact display boundaries and original metadata', () => {
  const text = 'A'.repeat(6143) + '📘' + 'B'.repeat(5000);
  const view = excerpt(text);
  assert.equal(view.truncated, true); assert.equal(view.originalLength, text.length);
  assert.equal(view.shownStart, 6143); assert.ok(view.shownStart + view.shownEnd <= 8192);
  assert.equal(view.shownStart + view.shownEnd, 8191);
  assert.equal(view.text.isWellFormed(), true); assert.match(view.text, /已截取显示/);
  const normalized = normalizeMessages([{ seq: 7, role: 'user', ...view }]);
  assert.equal(normalized.truncated, true); assert.equal(normalized.messages[0].originalLength, text.length);
  assert.equal(normalized.messages[0].shownStart, 6143);
});

test('8192/8193/8194/9000 boundaries remain valid while retaining exact source metadata', () => {
  for (const length of [8192, 8193, 8194, 9000]) {
    const text = 'x'.repeat(length), view = excerpt(text);
    if (length <= 8192) { assert.equal(view.truncated, false); assert.equal(view.text, text); continue; }
    assert.equal(view.originalLength, length);
    assert.equal(view.truncated, true); assert.equal(view.shownStart, 6144); assert.equal(view.shownEnd, 2048);
    assert.equal(view.shownStart + view.shownEnd, 8192);
    if (length < 8194) assert.equal(view.text.length > length, true);
    assert.equal(view.text.length >= 8192, true); assert.equal(view.text.isWellFormed(), true);
    assert.doesNotThrow(() => normalizeMessages([{ seq: 1, role: 'user', ...view }]));
  }
  const surrogate = 'A'.repeat(6143) + '📘' + 'B'.repeat(5000), view = excerpt(surrogate);
  assert.equal(view.shownStart, 6143); assert.equal(view.shownEnd, 2048);
  assert.equal(view.shownStart + view.shownEnd, 8191); assert.equal(view.text.isWellFormed(), true);
  assert.equal(normalizeMessages([{ seq: 2, role: 'assistant', ...view }]).messages[0].shownStart, 6143);
});
test('page rows advance by raw event seq even when the page has no visible message', () => {
  const page = pageMessages([
    event(10, 'turn/start', { turn: 1 }),
    event(11, 'user/message', { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'private' }] }),
    event(12, 'assistant/message', { content: [{ type: 'text', text: 'visible' }] }),
  ], { beforeSeq: 20 });
  assert.deepEqual(page.messages.map(m => [m.seq, m.text]), [[12, 'visible']]);
  assert.equal(page.nextBeforeSeq, 10);
  const empty = pageMessages([event(9, 'turn/start', { turn: 1 }), event(10, 'user/message', { source: { kind: 'runtime-context' }, content: [] })], { beforeSeq: 11 });
  assert.equal(empty.messages.length, 0); assert.equal(empty.nextBeforeSeq, 9);
});

test('merging older pages keeps every seq, sorts, and rejects conflicting duplicates', () => {
  const current = Array.from({ length: 120 }, (_, i) => ({ seq: 100 + i, role: i % 2 ? 'assistant' : 'user', text: `row-${100 + i}` }));
  const older = [{ seq: 10, role: 'user', text: 'older' }, { seq: 101, role: 'assistant', text: 'row-101' }];
  const merged = mergeMessages(current, older);
  assert.equal(merged.length, 121); assert.equal(merged[0].seq, 10);
  assert.equal(new Set(merged.map(m => m.seq)).size, merged.length);
  assert.deepEqual(merged.map(m => m.seq), [...merged.map(m => m.seq)].sort((a, b) => a - b));
  assert.throws(() => mergeMessages([{ seq: 1, role: 'user', text: 'a' }], [{ seq: 1, role: 'assistant', text: 'b' }]), { code: 'STREAM_PROTOCOL' });
});

test('normalizer exposes stable history cursor and official hasMore', () => {
  const frames = [], n = createNormalizer('s', f => frames.push(f));
  n({ type: 'snapshot', header: { id: 's' }, cursor: 4, hasMore: true, records: [
    event(0, 'turn/start', { turn: 1 }),
    event(1, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'q' }] }),
    event(2, 'assistant/message', { content: [{ type: 'text', text: 'a' }] }),
  ] });
  assert.deepEqual(frames[0].messages.map(m => m.text), ['q', 'a']);
  assert.equal(frames[0].historyBefore, 0); assert.equal(frames[0].hasMore, true);
});

function fixture({ snapshot, page } = {}) {
  const root = path.resolve('_work/p5/history-unit', randomUUID()); fs.mkdirSync(root, { recursive: true });
  const journal = createRequestJournal(root), calls = [], follows = [];
  const host = { id: 'owned-host-history', sessions: ['session-one', 'session-two'],
    async follow(options) {
      calls.push('follow'); follows.push(options);
      const opening = snapshot?.[options.sessionId] || snapshot;
      options.onFrame({ type: 'snapshot', sessionId: options.sessionId, cursor: opening?.cursor ?? -1,
        messages: opening?.messages || [], historyBefore: opening?.historyBefore, hasMore: opening?.hasMore === true });
      return { close() { calls.push('close-follow'); } };
    },
    async page(input) { calls.push(['page', input]); return page(input); },
    async prompt() { return { accepted: true }; },
    async cancel() { return { accepted: true }; },
    async inspect() { return { occurrences: 1, completed: true, outcome: 'completed' }; },
  };
  const conversation = createControlledConversation({ host, journal, timeoutMs: 1000, changed: () => {} });
  const emit = data => follows.at(-1).onFrame({ sessionId: follows.at(-1).sessionId, ...data });
  return { root, conversation, calls, emit };
}

test('manual history loads bounded pages, skips context-only pages, and keeps live rows', async t => {
  const f = fixture({ snapshot: { cursor: 400, historyBefore: 350, hasMore: true,
    messages: Array.from({ length: 50 }, (_, i) => ({ seq: 350 + i, role: i % 2 ? 'assistant' : 'user', text: `row-${350 + i}` })) },
  page: async input => {
    f.emit({ type: 'event', seq: input.beforeSeq === 350 ? 401 : 402, kind: 'assistant/message', requestId: 'r', text: 'live' });
    if (input.beforeSeq === 350) return { messages: [], beforeSeq: 340, hasMore: true };
    if (input.beforeSeq === 340) return { messages: [{ seq: 320, role: 'user', text: 'older-a' }, { seq: 330, role: 'assistant', text: 'older-b' }], beforeSeq: 320, hasMore: true };
    return { messages: [{ seq: 300, role: 'user', text: 'oldest' }], beforeSeq: 300, hasMore: false };
  } });
  t.after(() => f.conversation.dispose());
  assert.equal((await f.conversation.open('session-one')).ok, true);
  assert.equal(f.conversation.snapshot().canLoadEarlier, true);
  let result = await f.conversation.loadEarlier();
  assert.equal(result.ok, true);
  let s = f.conversation.snapshot();
  assert.equal(s.historyBefore, 320); assert.equal(s.historyHasMore, true); assert.equal(s.historySkipped, 1);
  assert.equal(s.messages.find(m => m.seq === 320).text, 'older-a');
  result = await f.conversation.loadEarlier();
  assert.equal(result.ok, true);
  s = f.conversation.snapshot();
  assert.deepEqual(f.calls.filter(x => Array.isArray(x) && x[0] === 'page').map(x => x[1]), [
    { sessionId: 'session-one', beforeSeq: 350, maxMessages: 20 },
    { sessionId: 'session-one', beforeSeq: 340, maxMessages: 20 },
    { sessionId: 'session-one', beforeSeq: 320, maxMessages: 20 },
  ]);
  assert.deepEqual(s.messages.map(m => m.seq), [...s.messages.map(m => m.seq)].sort((a, b) => a - b));
  assert.equal(new Set(s.messages.map(m => m.seq)).size, s.messages.length);
  assert.deepEqual(s.messages.filter(m => m.text === 'live').map(m => m.seq), [401, 402]);
  assert.equal(s.messages.find(m => m.seq === 300).text, 'oldest');
  assert.equal(s.historyBefore, 300); assert.equal(s.historyHasMore, false);
  assert.equal(s.historySkipped, 0); assert.equal(s.historyLoading, false); assert.equal(s.canLoadEarlier, false);
});

test('more than eight context-only pages leave a usable cursor and a later action can finish', async t => {
  let calls = 0;
  const f = fixture({ snapshot: { cursor: 100, historyBefore: 100, hasMore: true, messages: [] },
    page: async input => {
      calls++;
      if (calls <= 9) return { messages: [], beforeSeq: input.beforeSeq - 1, hasMore: true };
      return { messages: [{ seq: 1, role: 'user', text: 'late' }], beforeSeq: 1, hasMore: false };
    } });
  t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  const first = await f.conversation.loadEarlier();
  assert.equal(first.ok, true); assert.equal(f.conversation.snapshot().historyBefore, 92);
  assert.equal(f.conversation.snapshot().historySkipped, 8); assert.equal(f.conversation.snapshot().canLoadEarlier, true);
  const second = await f.conversation.loadEarlier();
  assert.equal(second.ok, true); assert.equal(f.conversation.snapshot().messages.at(-1).text, 'late');
  assert.equal(calls, 10); assert.equal(f.conversation.snapshot().historyHasMore, false);
});
test('a page without progress fails closed and leaves the displayed window unchanged', async t => {
  const f = fixture({ snapshot: { cursor: 10, historyBefore: 5, hasMore: true, messages: [{ seq: 5, role: 'user', text: 'kept' }] },
    page: async () => ({ messages: [{ seq: 5, role: 'user', text: 'kept' }], beforeSeq: 5, hasMore: true }) });
  t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  const before = f.conversation.snapshot();
  const result = await f.conversation.loadEarlier();
  assert.equal(result.ok, false); assert.equal(result.error.code, 'STREAM_PROTOCOL');
  const after = f.conversation.snapshot();
  assert.deepEqual(after.messages, before.messages); assert.equal(after.historyBefore, 5);
  assert.equal(after.historyHasMore, true); assert.equal(after.historyLoading, false);
});

test('a stale page cannot alter a newly selected session', async t => {
  let release; const f = fixture({ snapshot: {
    'session-one': { cursor: 10, historyBefore: 5, hasMore: true, messages: [] },
    'session-two': { cursor: -1, messages: [] },
  }, page: () => new Promise(resolve => { release = resolve; }) });
  t.after(() => f.conversation.dispose()); await f.conversation.open('session-one');
  const loading = f.conversation.loadEarlier(); await tick();
  assert.equal(f.conversation.snapshot().historyLoading, true);
  assert.equal((await f.conversation.open('session-two')).ok, true);
  release({ messages: [{ seq: 1, role: 'user', text: 'stale' }], beforeSeq: 1, hasMore: false });
  const result = await loading;
  assert.equal(result.ok, false); assert.equal(result.error.code, 'DISCONNECTED');
  const s = f.conversation.snapshot();
  assert.equal(s.sessionId, 'session-two'); assert.deepEqual(s.messages, []); assert.equal(s.historyBefore, null);
});
