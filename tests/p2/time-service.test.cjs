const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { once } = require('node:events');
const { testDirectory } = require('./test-directory.cjs');
const { DatabaseSync } = require('node:sqlite');
const { createTimeWorkbench, sortedTodos } = require('../../src/main/time/workbench.cjs');
const { score, minute, date, timeRange, weekNumber, freeSlots } = require('../../src/main/time/rules.cjs');

const ok = result => { assert.equal(result.ok, true, JSON.stringify(result)); return result.data; };
const error = (result, code) => { assert.equal(result.ok, false, JSON.stringify(result)); assert.equal(result.error.code, code); return result; };
const create = (entityType, after, entityId = randomUUID()) => ({ entityType, entityId, op: 'create', after });
const update = (entityType, item, after) => ({ entityType, entityId: item.id, op: 'update', baseVersion: item.version, after });
const remove = (entityType, item) => ({ entityType, entityId: item.id, op: 'delete', baseVersion: item.version });
const todo = (title = 'Study', extra = {}) => ({ title, ...extra });
const schedule = (todoId, extra = {}) => ({ todoId, date: '2026-11-12', startPeriod: 1, endPeriod: 2, ...extra });
const course = (extra = {}) => ({ name: 'Math', day: 3, startPeriod: 1, endPeriod: 2, startWeek: 1, endWeek: 18, ...extra });
const binding = p => ({ id: p.id, revision: p.revision, contentHash: p.contentHash });
function fixture(t, { anchor = '2026-09-07' } = {}) {
  const dir = testDirectory('workdesktop-p2-03-');
  const filename = path.join(dir, 'business.sqlite');
  const app = createTimeWorkbench({ filename });
  t.after(() => app.close());
  const semester = ok(app.trusted.semesters.create({ name: 'Synthetic term', firstWeekMonday: anchor }));
  const semesterId = semester.id;
  const agent = app.createAgent({ sessionId: 'synthetic-session', semesterIds: [semesterId] });
  const read = () => ok(app.trusted.read({ semesterId }));
  const mutate = changes => ok(app.trusted.mutate({ semesterId, changes, expectedRevision: read().revision, idempotencyKey: randomUUID() }));
  return { dir, filename, app, api: app.trusted, semesterId, agent, read, mutate };
}

test('strict local dates, 24:00 and fixed period fallback', () => {
  assert.throws(() => date('2026-02-29'));
  assert.equal(date('2028-02-29'), '2028-02-29');
  assert.throws(() => minute('24:01'));
  assert.equal(minute('24:00'), 1440);
  assert.deepEqual(timeRange({ startPeriod: 1, endPeriod: 2 }), [470, 565]);
  assert.deepEqual(timeRange({ startPeriod: 1, endPeriod: 2, startTime: '07:00' }), [470, 565]);
  assert.equal(weekNumber('2026-09-06', { firstWeekMonday: '2026-09-07' }), 0);
});

test('legacy scoring keeps 14-day decay and overdue cap', () => {
  assert.equal(score(todo('x', { importance: 5, dueDate: '2026-11-11' }), '2026-11-11').priority, 100);
  assert.equal(score(todo('x', { importance: 1, dueDate: '2026-11-25' }), '2026-11-11').urgency, 0);
  assert.equal(score(todo('x', { dueDate: '2026-09-01' }), '2026-11-11').urgency, 130);
  assert.equal(score(todo('x', { todoType: 'routine', importance: 5 }), '2026-11-11').priority, 0);
  assert.equal(score(todo('x', { dueDate: '2026-11-18' }), '2026-11-11').urgency, 50);
});

test('semesters stay isolated; deleting the active semester cascades and preserves one', t => {
  const f = fixture(t);
  error(f.api.semesters.delete({ semesterId: f.semesterId, expectedVersion: 1 }), 'VALIDATION_ERROR');
  f.mutate([create('todo', todo())]);
  const second = ok(f.api.semesters.create({ name: 'Other' }));
  assert.equal(ok(f.api.semesters.list()).find(s => s.active).id, second.id);
  assert.equal(ok(f.api.read({ semesterId: second.id })).todos.length, 0);
  ok(f.api.semesters.delete({ semesterId: f.semesterId, expectedVersion: 1 }));
  error(f.api.read({ semesterId: f.semesterId }), 'NOT_FOUND');
  assert.equal(ok(f.api.semesters.list()).length, 1);
});

test('all business fields survive an update and stale versions reject', t => {
  const f = fixture(t);
  f.mutate([create('todo', todo('x', { important: true, importance: 3, pinned: true, estimatedMinutes: 90, splittable: true }))]);
  const item = f.read().todos[0];
  f.mutate([update('todo', item, { title: 'Changed' })]);
  const after = f.read().todos[0];
  assert.equal(after.version, 2);
  assert.equal(after.important, true);
  assert.equal(after.importance, 3);
  assert.equal(after.pinned, true);
  assert.equal(after.estimatedMinutes, 90);
  assert.equal(after.splittable, true);
  error(f.api.mutate({ semesterId: f.semesterId, expectedRevision: f.read().revision,
    changes: [update('todo', item, { title: 'Stale' })], idempotencyKey: randomUUID() }), 'STALE_VERSION');
});

test('strict unknown fields and todo consistency reject whole batches', t => {
  const f = fixture(t);
  const before = f.read();
  for (const patch of [
    { todoType: 'routine', dueDate: '2026-11-12' }, { todoType: 'routine', done: true },
    { importance: 6 }, { estimatedMinutes: -1 }, { estimatedMinutes: 1.5 }, { ai: true },
    { dueDate: '2026-11-31' }, { pinned: 1 }, { splittable: 'yes' },
  ]) {
    error(f.api.mutate({ semesterId: f.semesterId, expectedRevision: before.revision,
      changes: [create('todo', todo()), create('todo', todo('Bad', patch))], idempotencyKey: randomUUID() }), 'VALIDATION_ERROR');
    assert.deepEqual(f.read(), before);
  }
});

test('period, week and minute-level course conflicts; touching endpoints are allowed', t => {
  const f = fixture(t);
  f.mutate([create('course', course())]);
  const before = f.read();
  error(f.api.mutate({ semesterId: f.semesterId, expectedRevision: before.revision, idempotencyKey: randomUUID(),
    changes: [create('course', course({ name: 'Overlap', startTime: '09:00', endTime: '10:00' }))] }), 'CONFLICT');
  f.mutate([create('course', course({ name: 'Next', startTime: '09:25', endTime: '10:00' }))]);
  f.mutate([create('course', course({ name: 'Later week', startWeek: 19, endWeek: 20 }))]);
  assert.equal(f.read().courses.length, 3);
});

test('schedule conflicts include holidays, courses, other schedules and foreign-semester todos', t => {
  const f = fixture(t);
  const a = create('todo', todo());
  f.mutate([a, create('course', course())]);
  let state = f.read();
  const attempt = after => f.api.mutate({ semesterId: f.semesterId, expectedRevision: f.read().revision,
    changes: [create('schedule', after)], idempotencyKey: randomUUID() });
  error(attempt(schedule(a.entityId)), 'CONFLICT');
  ok(attempt(schedule(a.entityId, { startTime: '09:25', endTime: '10:00' })));
  error(attempt(schedule(a.entityId, { startTime: '09:50', endTime: '10:30' })), 'CONFLICT');
  const second = ok(f.api.semesters.create({ name: 'Other' }));
  const foreignTodo = create('todo', todo());
  ok(f.api.mutate({ semesterId: second.id, expectedRevision: 1, changes: [foreignTodo], idempotencyKey: randomUUID() }));
  error(attempt(schedule(foreignTodo.entityId, { date: '2026-11-13' })), 'VALIDATION_ERROR');
  state = f.read();
  ok(f.api.semesters.updateSettings({ semesterId: f.semesterId, expectedVersion: state.semester.version,
    patch: { holidays: [{ start: '2026-11-13', end: '2026-11-14' }] } }));
  error(attempt(schedule(a.entityId, { date: '2026-11-14' })), 'CONFLICT');
});

test('course/settings edits cannot introduce conflicts with existing schedules', t => {
  const f = fixture(t);
  const a = create('todo', todo());
  f.mutate([a, create('schedule', schedule(a.entityId))]);
  const before = f.read();
  error(f.api.mutate({ semesterId: f.semesterId, expectedRevision: before.revision,
    changes: [create('course', course())], idempotencyKey: randomUUID() }), 'CONFLICT');
  error(f.api.semesters.updateSettings({ semesterId: f.semesterId, expectedVersion: before.semester.version,
    patch: { holidays: [{ start: '2026-11-12', end: '2026-11-12' }] } }), 'CONFLICT');
  assert.deepEqual(f.read(), before);
});

test('availability respects exact minutes, occupancy, completion and holidays', t => {
  const f = fixture(t);
  const a = create('todo', todo());
  f.mutate([a, create('course', course()), create('schedule', schedule(a.entityId, { done: true, startTime: '09:25', endTime: '10:00' }))]);
  const result = ok(f.agent.freeSlots({ semesterId: f.semesterId, from: '2026-11-12', to: '2026-11-12',
    extraOccupied: [{ date: '2026-11-12', start: '12:00', end: '13:00' }] }));
  assert.deepEqual(result.slots, [
    { date: '2026-11-12', start: '07:00', end: '07:30' },
    { date: '2026-11-12', start: '10:00', end: '12:00' },
    { date: '2026-11-12', start: '13:00', end: '24:00' },
  ]);
  assert.equal(result.revision, f.read().revision);
  error(f.agent.freeSlots({ semesterId: f.semesterId, from: '2026-11-13', to: '2026-11-12' }), 'VALIDATION_ERROR');
});

test('unset first-week anchor fails closed when courses exist', t => {
  const f = fixture(t, { anchor: null });
  const a = create('todo', todo());
  f.mutate([a, create('course', course())]);
  error(f.agent.freeSlots({ semesterId: f.semesterId, from: '2026-11-12', to: '2026-11-12' }), 'VALIDATION_ERROR');
  error(f.api.mutate({ semesterId: f.semesterId, expectedRevision: f.read().revision,
    changes: [create('schedule', schedule(a.entityId))], idempotencyKey: randomUUID() }), 'VALIDATION_ERROR');
});

test('done/failed uses failed precedence and inherited important flag', t => {
  const f = fixture(t);
  const a = create('todo', todo('x', { important: true }));
  f.mutate([a, create('schedule', schedule(a.entityId, { done: true, failed: true }))]);
  let s = f.read().schedules[0];
  assert.equal(s.failed, true);
  assert.equal(s.done, false);
  assert.equal(s.important, true);
  f.mutate([update('schedule', s, { done: true })]);
  s = f.read().schedules[0];
  assert.equal(s.failed, false);
  assert.equal(s.done, true);
  f.mutate([update('schedule', s, { failed: true })]);
  assert.equal(f.read().schedules[0].done, false);
});

test('effective completion and pinned-first sorting preserve old semantics', t => {
  const f = fixture(t);
  const a = create('todo', todo('Pinned completed', { pinned: true, done: true, importance: 1 }));
  const b = create('todo', todo('Unfinished', { importance: 5 }));
  const c = create('todo', todo('Manual completed with failed child', { done: true, importance: 4 }));
  f.mutate([a, b, c, create('schedule', schedule(c.entityId, { failed: true }))]);
  const sorted = sortedTodos(f.read(), '2026-11-11');
  assert.equal(sorted[0].id, a.entityId);
  assert.equal(sorted.find(t => t.id === c.entityId).effectiveDone, false);
  assert.equal(sorted.find(t => t.id === c.entityId).failedSchedules, 1);
  const raw = f.read().todos[0];
  assert.equal('priority' in raw, false);
});

test('proposal preview, rejection and revision do not write business data', t => {
  const f = fixture(t);
  const before = f.read();
  const p = ok(f.agent.propose({ semesterId: f.semesterId, changes: [create('todo', todo())] }));
  assert.deepEqual(f.read(), before);
  assert.equal(p.preview.changes[0].before, null);
  ok(f.api.reject(binding(p)));
  const revised = ok(f.agent.revise({ id: p.id, expectedRevision: 1, changes: [create('todo', todo('Revised'))] }));
  assert.equal(revised.status, 'pending');
  assert.equal(revised.revision, 2);
  assert.deepEqual(f.read(), before);
});

test('Agent API cannot approve, execute, spoof source Session or cross semester scope', t => {
  const f = fixture(t);
  assert.equal(f.agent.approve, undefined);
  assert.equal(f.agent.execute, undefined);
  assert.equal(f.agent.mutate, undefined);
  assert.equal(f.agent.db, undefined);
  assert.equal(Object.isFrozen(f.agent), true);
  const another = ok(f.api.semesters.create());
  error(f.agent.read({ semesterId: another.id }), 'PERMISSION_DENIED');
  for (const patch of [{ approved: true }, { execute: true }, { sessionId: 'spoof' }, { force: true }]) {
    error(f.agent.propose({ semesterId: f.semesterId, changes: [create('todo', todo())], ...patch }), 'VALIDATION_ERROR');
  }
  const p = ok(f.agent.propose({ semesterId: f.semesterId, changes: [create('todo', todo())] }));
  error(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() }), 'PERMISSION_DENIED');
  const otherAgent = f.app.createAgent({ sessionId: 'different', semesterIds: [f.semesterId] });
  error(otherAgent.getProposal({ id: p.id }), 'PERMISSION_DENIED');
});

test('proposal revision invalidates approval and binds exact reviewed hash', t => {
  const f = fixture(t);
  const p = ok(f.agent.propose({ semesterId: f.semesterId, changes: [create('todo', todo())] }));
  ok(f.api.approve(binding(p)));
  const p2 = ok(f.agent.revise({ id: p.id, expectedRevision: 1, changes: [create('todo', todo('New'))] }));
  error(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() }), 'STALE_VERSION');
  error(f.api.execute({ ...binding(p2), idempotencyKey: randomUUID() }), 'PERMISSION_DENIED');
  error(f.api.approve({ ...binding(p2), contentHash: 'sha256:forged' }), 'STALE_VERSION');
  assert.equal(f.read().todos.length, 0);
});

test('new unrelated occupancy invalidates old approval before execution', t => {
  const f = fixture(t);
  const a = create('todo', todo());
  f.mutate([a]);
  const p = ok(f.agent.propose({ semesterId: f.semesterId, changes: [create('schedule', schedule(a.entityId))] }));
  ok(f.api.approve(binding(p)));
  f.mutate([create('schedule', schedule(a.entityId, { startTime: '12:00', endTime: '13:00' }))]);
  error(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() }), 'STALE_VERSION');
  assert.equal(ok(f.agent.getProposal({ id: p.id })).status, 'invalidated');
  assert.equal(f.read().schedules.length, 1);
});

test('switching active semester cannot redirect an explicitly scoped approved proposal', t => {
  const f = fixture(t);
  const p = ok(f.agent.propose({ semesterId: f.semesterId, changes: [create('todo', todo('Original term'))] }));
  ok(f.api.approve(binding(p)));
  const other = ok(f.api.semesters.create());
  ok(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() }));
  assert.equal(f.read().todos.length, 1);
  assert.equal(ok(f.api.read({ semesterId: other.id })).todos.length, 0);
});

test('approved transaction is idempotent; another key cannot reapply', t => {
  const f = fixture(t);
  const p = ok(f.agent.propose({ semesterId: f.semesterId, changes: [create('todo', todo())] }));
  ok(f.api.approve(binding(p)));
  const request = { ...binding(p), idempotencyKey: randomUUID() };
  const receipt = ok(f.api.execute(request));
  assert.deepEqual(ok(f.api.execute(request)), receipt);
  error(f.api.execute({ ...request, contentHash: 'different' }), 'VALIDATION_ERROR');
  error(f.api.execute({ ...request, idempotencyKey: randomUUID() }), 'PERMISSION_DENIED');
  assert.equal(f.read().todos.length, 1);
});

test('manual batches have persistent idempotency and no duplicate events', t => {
  const f = fixture(t);
  const events = [];
  f.app.subscribe(e => events.push(e));
  f.app.subscribe(() => { throw new Error('Broken view'); });
  const request = { semesterId: f.semesterId, changes: [create('todo', todo())], expectedRevision: f.read().revision, idempotencyKey: randomUUID() };
  const first = ok(f.api.mutate(request));
  assert.deepEqual(ok(f.api.mutate(request)), first);
  assert.equal(events.filter(e => e.type === 'time.changed').length, 1);
  error(f.api.mutate({ ...request, changes: [create('todo', todo('Other'))] }), 'VALIDATION_ERROR');
});

test('cascade delete undo restores todo and children without reverting unrelated data', t => {
  const f = fixture(t);
  const a = create('todo', todo('Parent'));
  f.mutate([a, create('schedule', schedule(a.entityId)), create('schedule', schedule(a.entityId, { date: '2026-11-13' }))]);
  const old = f.read();
  const deletion = f.mutate([remove('todo', old.todos[0])]);
  assert.equal(f.read().schedules.length, 0);
  f.mutate([create('todo', todo('Unrelated later task'))]);
  const undo = ok(f.api.undo({ executionId: deletion.executionId }));
  assert.equal(f.read().todos.length, 2);
  assert.equal(f.read().schedules.length, 2);
  assert.equal(f.read().todos.find(t => t.id === a.entityId).version, 3);
  assert.deepEqual(ok(f.api.undo({ executionId: deletion.executionId })), undo);
});

test('undo rejects later edits, new children, conflicting occupancy and ABA restoration', t => {
  const f = fixture(t);
  const a = create('todo', todo());
  const creation = f.mutate([a]);
  f.mutate([create('schedule', schedule(a.entityId))]);
  error(f.api.undo({ executionId: creation.executionId }), 'CONFLICT');
  const first = f.read().todos[0];
  const edit = f.mutate([update('todo', first, { title: 'Edited' })]);
  const afterEdit = f.read().todos[0];
  const later = f.mutate([update('todo', afterEdit, { title: 'Later' })]);
  error(f.api.undo({ executionId: edit.executionId }), 'CONFLICT');
  ok(f.api.undo({ executionId: later.executionId }));
  assert.equal(f.read().todos[0].title, 'Edited');
  error(f.api.undo({ executionId: edit.executionId }), 'CONFLICT');
  const deletion = f.mutate([remove('schedule', f.read().schedules[0])]);
  f.mutate([create('schedule', schedule(a.entityId))]);
  error(f.api.undo({ executionId: deletion.executionId }), 'CONFLICT');
});

test('rollback after a late SQL failure includes business, versions, receipt and audit', t => {
  const f = fixture(t);
  const db = new DatabaseSync(f.filename);
  t.after(() => db.close());
  db.exec("CREATE TRIGGER fixture_fail BEFORE INSERT ON schedules BEGIN SELECT RAISE(ABORT,'injected SQL failure'); END");
  const events = [];
  f.app.subscribe(e => events.push(e));
  const before = f.read();
  const counts = () => Object.fromEntries(['todos', 'schedules', 'entity_versions', 'executions', 'audit_log'].map(table => [table, db.prepare(`SELECT count(*) n FROM ${table}`).get().n]));
  const oldCounts = counts();
  const a = create('todo', todo());
  error(f.api.mutate({ semesterId: f.semesterId, expectedRevision: before.revision,
    changes: [a, create('schedule', schedule(a.entityId))], idempotencyKey: randomUUID() }), 'INTERNAL');
  assert.deepEqual(f.read(), before);
  assert.deepEqual(counts(), oldCounts);
  assert.deepEqual(events, []);
});

test('database foreign keys prevent dangling and cross-semester references', t => {
  const f = fixture(t);
  const a = create('todo', todo());
  f.mutate([a, create('schedule', schedule(a.entityId))]);
  const db = new DatabaseSync(f.filename);
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.throws(() => db.prepare('UPDATE schedules SET todo_id=?').run(randomUUID()), /FOREIGN KEY/);
  const other = ok(f.api.semesters.create());
  assert.throws(() => db.prepare('UPDATE schedules SET semester_id=?').run(other.id), /FOREIGN KEY/);
  assert.throws(() => db.exec('UPDATE schedules SET done=1,failed=1'), /CHECK/);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
});

test('two live connections see versions and serialize approved execution', t => {
  const f = fixture(t);
  const second = createTimeWorkbench({ filename: f.filename });
  t.after(() => second.close());
  const p = ok(f.agent.propose({ semesterId: f.semesterId, changes: [create('todo', todo())] }));
  ok(f.api.approve(binding(p)));
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const receipt = ok(second.trusted.execute(input));
  assert.deepEqual(ok(f.api.execute(input)), receipt);
  assert.equal(f.read().todos.length, 1);
  const lock = new DatabaseSync(f.filename);
  lock.exec('BEGIN IMMEDIATE');
  try {
    const busy = error(f.api.semesters.create({ name: 'Locked' }), 'CONFLICT');
    assert.equal(busy.error.retryable, true);
  } finally {
    lock.exec('ROLLBACK');
    lock.close();
  }
});

test('backup API produces a consistent independently readable SQLite database', async t => {
  const f = fixture(t);
  f.mutate([create('todo', todo('Backed up'))]);
  const target = path.join(f.dir, 'backup.sqlite');
  ok(await f.app.backupTo(target));
  const restored = createTimeWorkbench({ filename: target });
  try {
    assert.deepEqual(ok(restored.trusted.read({ semesterId: f.semesterId })), f.read());
  } finally { restored.close(); }
});

test('restart retains approval, execution receipt, undo and immutable revision history', t => {
  const f = fixture(t);
  const p = ok(f.agent.propose({ semesterId: f.semesterId, changes: [create('todo', todo())] }));
  ok(f.api.approve(binding(p)));
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const peer = createTimeWorkbench({ filename: f.filename });
  const receipt = ok(peer.trusted.execute(input));
  peer.close();
  const reopened = createTimeWorkbench({ filename: f.filename });
  try {
    assert.deepEqual(ok(reopened.trusted.execute(input)), receipt);
    ok(reopened.trusted.undo({ executionId: receipt.executionId }));
  } finally { reopened.close(); }
  assert.equal(f.read().todos.length, 0);
  const db = new DatabaseSync(f.filename);
  try {
    assert.equal(db.prepare('SELECT count(*) n FROM proposal_revisions').get().n, 1);
    assert.ok(db.prepare("SELECT count(*) n FROM audit_log WHERE action='undo'").get().n >= 1);
  } finally { db.close(); }
});

test('unrecognized or newer databases fail closed instead of creating defaults', t => {
  const f = fixture(t);
  const unknownPath = path.join(f.dir, 'unknown.sqlite');
  const db = new DatabaseSync(unknownPath);
  db.exec('CREATE TABLE personal_notes(id TEXT PRIMARY KEY)');
  db.close();
  assert.throws(() => createTimeWorkbench({ filename: unknownPath }), /unrecognized/);
  const futurePath = path.join(f.dir, 'future.sqlite');
  const future = createTimeWorkbench({ filename: futurePath });
  future.close();
  const futureDb = new DatabaseSync(futurePath);
  futureDb.exec('PRAGMA user_version=99');
  futureDb.close();
  assert.throws(() => createTimeWorkbench({ filename: futurePath }), /Unsupported/);
});

test('bulk status, routine ordering and per-date completion use shared transactions', t => {
  const f = fixture(t);
  const a = create('todo', todo('A', { todoType: 'routine' }));
  const b = create('todo', todo('B', { todoType: 'routine' }));
  const c = create('todo', todo('Normal'));
  f.mutate([a, b, c, create('course', course()),
    create('schedule', schedule(a.entityId, { date: '2026-11-13' })),
    create('schedule', schedule(a.entityId, { date: '2026-11-14' }))]);
  let state = f.read();
  const reorder = { semesterId: f.semesterId, todoType: 'routine', orderedIds: [b.entityId],
    expectedRevision: state.revision, idempotencyKey: randomUUID() };
  const receipt = ok(f.api.reorderTodos(reorder));
  assert.deepEqual(ok(f.api.reorderTodos(reorder)), receipt);
  assert.deepEqual(sortedTodos(f.read(), '2026-11-11', 'priority', 'routine').map(t => t.id), [b.entityId, a.entityId]);
  ok(f.api.updateSchedulesByTodo({ semesterId: f.semesterId, todoId: a.entityId,
    expectedRevision: f.read().revision, idempotencyKey: randomUUID(), patch: { done: true, failed: true } }));
  assert.equal(f.read().schedules.every(s => s.failed && !s.done), true);
  state = f.read();
  const marked = ok(f.api.markCourseDone({ semesterId: f.semesterId, courseId: state.courses[0].id,
    date: '2026-11-12', done: true, expectedVersion: state.courses[0].version,
    expectedRevision: state.revision, idempotencyKey: randomUUID() }));
  assert.deepEqual(f.read().courses[0].doneDates, ['2026-11-12']);
  ok(f.api.undo({ executionId: marked.executionId }));
  assert.deepEqual(f.read().courses[0].doneDates, []);
  error(f.api.reorderTodos({ ...reorder, idempotencyKey: randomUUID(), orderedIds: [c.entityId],
    expectedRevision: f.read().revision }), 'VALIDATION_ERROR');
});

test('integrity verification refuses modified proposal content after approval', t => {
  const f = fixture(t);
  const p = ok(f.agent.propose({ semesterId: f.semesterId, changes: [create('todo', todo())] }));
  ok(f.api.approve(binding(p)));
  const db = new DatabaseSync(f.filename);
  try {
    const altered = p.changes.map(c => ({ ...c, after: { ...c.after, title: 'Not reviewed' } }));
    db.prepare('UPDATE proposals SET changes_json=? WHERE id=?').run(JSON.stringify(altered), p.id);
  } finally { db.close(); }
  error(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() }), 'CONFLICT');
  assert.equal(f.read().todos.length, 0);
});

test('approved SQL failure rolls back then records a sanitized failed execution', t => {
  const f = fixture(t);
  const a = create('todo', todo());
  const p = ok(f.agent.propose({ semesterId: f.semesterId,
    changes: [a, create('schedule', schedule(a.entityId))] }));
  ok(f.api.approve(binding(p)));
  const db = new DatabaseSync(f.filename);
  t.after(() => db.close());
  db.exec("CREATE TRIGGER fixture_fail BEFORE INSERT ON schedules BEGIN SELECT RAISE(ABORT,'private diagnostics'); END");
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  error(f.api.execute(input), 'INTERNAL');
  assert.equal(f.read().todos.length, 0);
  assert.equal(f.read().schedules.length, 0);
  const row = db.prepare("SELECT * FROM executions WHERE status='failed'").get();
  assert.ok(row);
  assert.equal(row.error_json.includes('private diagnostics'), false);
  assert.equal(ok(f.agent.getProposal({ id: p.id })).status, 'failed');
  error(f.api.execute(input), 'CONFLICT');
  const revised = ok(f.agent.revise({ id: p.id, expectedRevision: 1, changes: [create('todo', todo('Retry reviewed'))] }));
  assert.equal(revised.status, 'pending');
});

test('simultaneous workers execute the same approved key exactly once in SQLite', async t => {
  const f = fixture(t);
  const p = ok(f.agent.propose({ semesterId: f.semesterId, changes: [create('todo', todo())] }));
  ok(f.api.approve(binding(p)));
  const gate = new SharedArrayBuffer(4);
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const workers = [1, 2].map(() => new Worker(path.join(__dirname, 'execution-worker.cjs'),
    { workerData: { filename: f.filename, input, gate } }));
  t.after(async () => { await Promise.all(workers.map(w => w.terminate())); });
  await Promise.all(workers.map(w => once(w, 'message').then(([msg]) => assert.equal(msg, 'ready'))));
  const results = workers.map(w => once(w, 'message'));
  Atomics.store(new Int32Array(gate), 0, 1);
  Atomics.notify(new Int32Array(gate), 0, 2);
  const receipts = (await Promise.all(results)).map(([result]) => ok(result));
  assert.deepEqual(receipts[0], receipts[1]);
  assert.equal(f.read().todos.length, 1);
});

test('terminating a writer before commit leaves no partial business write', async t => {
  const f = fixture(t);
  const a = create('todo', todo('Committed'));
  f.mutate([a]);
  const before = f.read();
  const worker = new Worker(path.join(__dirname, 'execution-worker.cjs'),
    { workerData: { mode: 'crash', filename: f.filename, todoId: a.entityId } });
  t.after(() => worker.terminate());
  const [message] = await once(worker, 'message');
  assert.equal(message, 'uncommitted');
  await worker.terminate();
  assert.deepEqual(f.read(), before);
});

test('lost acknowledgement after commit replays the persisted receipt, not the changes', async t => {
  const f = fixture(t);
  const p = ok(f.agent.propose({ semesterId: f.semesterId, changes: [create('todo', todo())] }));
  ok(f.api.approve(binding(p)));
  const gate = new SharedArrayBuffer(4);
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const worker = new Worker(path.join(__dirname, 'execution-worker.cjs'),
    { workerData: { mode: 'lost-ack', filename: f.filename, input, gate } });
  t.after(() => worker.terminate());
  await once(worker, 'message');
  const committed = once(worker, 'message');
  Atomics.store(new Int32Array(gate), 0, 1);
  Atomics.notify(new Int32Array(gate), 0);
  assert.equal((await committed)[0], 'committed-without-receipt');
  await worker.terminate();
  const receipt = ok(f.api.execute(input));
  assert.equal(f.read().todos.length, 1);
  assert.equal(ok(f.api.execution({ executionId: receipt.executionId })).status, 'applied');
});

test('closing all connections and reopening retains approval, apply and undo history', t => {
  const filename = path.join(testDirectory('workdesktop-reopen-'), 'isolated.sqlite');
  let app = createTimeWorkbench({ filename });
  t.after(() => app?.close());
  const semesterId = ok(app.trusted.semesters.create()).id;
  let agent = app.createAgent({ sessionId: 'reopen', semesterIds: [semesterId] });
  const p = ok(agent.propose({ semesterId, changes: [create('todo', todo())] }));
  ok(app.trusted.approve(binding(p)));
  app.close();
  app = createTimeWorkbench({ filename });
  const request = { ...binding(p), idempotencyKey: randomUUID() };
  const receipt = ok(app.trusted.execute(request));
  app.close();
  app = createTimeWorkbench({ filename });
  assert.deepEqual(ok(app.trusted.execute(request)), receipt);
  ok(app.trusted.undo({ executionId: receipt.executionId }));
  app.close();
  app = createTimeWorkbench({ filename });
  assert.equal(ok(app.trusted.execution({ executionId: receipt.executionId })).status, 'undone');
  assert.equal(ok(app.trusted.read({ semesterId })).todos.length, 0);
});

test('holiday availability, read-only conflict checks and backup overwrite protection', async t => {
  const f = fixture(t);
  const a = create('todo', todo());
  f.mutate([a]);
  ok(f.api.semesters.updateSettings({ semesterId: f.semesterId, expectedVersion: 1,
    patch: { holidays: [{ start: '2026-11-12', end: '2026-11-12' }] } }));
  assert.deepEqual(ok(f.api.freeSlots({ semesterId: f.semesterId, from: '2026-11-12', to: '2026-11-12' })).slots, []);
  const before = f.read();
  error(f.api.conflicts({ semesterId: f.semesterId, candidate: create('schedule', schedule(a.entityId)) }), 'CONFLICT');
  assert.deepEqual(f.read(), before);
  const backup = path.join(f.dir, 'once.sqlite');
  ok(await f.app.backupTo(backup));
  const bytes = fs.readFileSync(backup);
  error(await f.app.backupTo(backup), 'VALIDATION_ERROR');
  assert.deepEqual(fs.readFileSync(backup), bytes);
});
