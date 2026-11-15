const { test } = require('node:test'), assert = require('node:assert/strict');
const { summarize, requireRepair } = require('../../src/main/agent/recovery-summary.cjs');
const event = (seq, type, data = {}) => ({ seq, type, data });
const base = [
  event(0, 'turn/start', { turn: 1 }),
  event(1, 'user/message', { source: { kind: 'user', rpcId: 'request-one' }, content: [{ type: 'text', text: 'one' }] }),
  event(2, 'assistant/message', { content: [{ type: 'text', text: 'partial' }] }),
];
const closed = [...base, event(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } })];
const interrupted = [...base, event(3, 'turn/end', { turn: 1, reason: { kind: 'interrupted' } })];

test('raw interrupted tail is distinct from a closed interrupted turn', () => {
  const open = summarize(base, { inbox: { 'next-turn': [], 'next-step': [] } });
  assert.equal(open.unclosed, true); assert.equal(open.state, 'repair-available'); assert.equal(open.lastTurnStart, 0); assert.equal(open.lastTurnEnd, null);
  assert.equal(open.preview.request, 'one'); assert.equal(open.preview.assistant, 'partial'); assert.equal(open.preview.truncated, false);
  const emptyOpen = summarize([event(0, 'turn/start', { turn: 1 }), event(1, 'user/message', { source: { kind: 'runtime-context' }, content: [] })]);
  assert.equal(emptyOpen.preview.request, ''); assert.equal(emptyOpen.preview.assistant, '');
  const repaired = summarize(interrupted);
  assert.equal(repaired.unclosed, false); assert.equal(repaired.state, 'interrupted-closed'); assert.equal(repaired.interruptedTurns, 1);
  assert.equal(requireRepair({ ...open }).state, 'repair-available');
});

test('pending inbox blocks repair, and journal facts do not become completion evidence', () => {
  const pending = summarize(base, { inbox: { 'next-turn': [{ id: 'queued' }], 'next-step': [] } });
  assert.equal(pending.pendingInbox, 1); assert.equal(pending.state, 'pending-inbox');
  assert.throws(() => requireRepair(pending), { code: 'RECOVERY_PENDING' });
  const unknown = summarize(base, { journal: [{ requestId: 'request-one', status: 'unknown', accepted: false }] });
  assert.equal(unknown.pendingJournal[0].status, 'unknown'); assert.equal(unknown.state, 'repair-available');
  const abandoned = summarize(base, { journal: [{ requestId: 'request-one', status: 'abandoned', accepted: false }] });
  assert.equal(abandoned.pendingJournal.length, 0);
});

test('summary digest changes with the raw prefix and malformed logs fail closed', () => {
  const first = summarize(base), changed = summarize([...base, event(3, 'step/end', { turn: 1 })]);
  assert.notEqual(first.digest, changed.digest);
  for (const bad of [
    [event(1, 'turn/start', { turn: 1 })],
    [event(0, 'turn/start', { turn: 1 }), event(0, 'turn/end', { turn: 1, reason: { kind: 'completed' } })],
    [event(0, 'turn/end', { turn: 1, reason: { kind: 'completed' } })],
    [{ seq: 0, type: 'turn/start' }],
    [{ seq: 0, type: 'user/message', data: { source: { kind: 'user' } } }],
    [{ seq: 0, type: 'tool/result', data: {} }],
  ]) assert.throws(() => summarize(bad), { code: 'RECOVERY_CORRUPT' });
});

test('repair tail validator permits seed metadata at any position but rejects hidden business events', () => {
  const { validateRepairClosers } = require('../../src/main/agent/official-runtime.cjs');
  const seed = event(10, 'session/end-seed'), step = event(11, 'step/end', { turn: 1 }),
    end = event(12, 'turn/end', { turn: 1, reason: { kind: 'interrupted' } });
  for (const tail of [[seed, step, end], [step, seed, end, seed], [step, end, seed], [seed, seed, step, end, seed]]) {
    const result = validateRepairClosers(tail, 1);
    assert.deepEqual(result.businessTypes, ['step/end', 'turn/end']);
    assert.deepEqual(result.finalTypes, tail.map(item => item.type));
  }
  for (const bad of [
    [seed, event(13, 'turn/start', { turn: 2 }), step, end],
    [step, seed, end, seed, event(14, 'user/message', { source: { kind: 'user' }, content: [] })],
    [seed, step, end, seed, event(15, 'tool/result', { message: 'late' })],
    [step, end, event(16, 'turn/end', { turn: 1, reason: { kind: 'interrupted' } })],
    [step, event(17, 'turn/end', { turn: 2, reason: { kind: 'interrupted' } })],
    [step, event(18, 'turn/end', { turn: 1, reason: { kind: 'completed' } })],
  ]) assert.throws(() => validateRepairClosers(bad, 1), { code: 'RECOVERY_FAILED' });
  assert.throws(() => validateRepairClosers([step, end], 1, 'completed'), { code: 'RECOVERY_FAILED' });
});
