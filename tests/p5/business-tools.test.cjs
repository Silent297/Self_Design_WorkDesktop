const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID, createHash } = require('node:crypto');
const { createTimeWorkbench } = require('../../src/main/time/workbench.cjs');
const { createNotes } = require('../../src/main/files/notes.cjs');
const { createBusinessTools, TOOL_SPECS, publicProposal } = require('../../src/main/agent/business-tools.cjs');
const { canonical } = require('../../src/main/time/rules.cjs');

const { startOwnedHost } = require('../../src/main/agent/owned-host.cjs');
const { createOwnedConversationService } = require('../../src/main/agent/owned-conversation-service.cjs');
const { createDesktopNotes } = require('../../src/main/files/desktop-notes.cjs');
const { createControlledConversation } = require('../../src/main/agent/controlled-conversation.cjs');
const { createRequestJournal } = require('../../src/main/agent/request-journal.cjs');

function makeFixture({ withNotes = false } = {}) {
  const dir = path.resolve('_work/p5/business-tools', randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  const files = withNotes ? { root: path.join(dir, 'vault'), privateRoot: path.join(dir, 'private') } : null;
  if (files) {
    fs.mkdirSync(files.root); fs.mkdirSync(files.privateRoot);
    fs.writeFileSync(path.join(files.root, 'selected.md'), 'before\n', { flag: 'wx' });
    fs.writeFileSync(path.join(files.root, 'unselected.md'), 'secret\n', { flag: 'wx' });
  }
  const notes = files ? createNotes(files) : null;
  const app = createTimeWorkbench({ filename: path.join(dir, 'time.sqlite') });
  const semester = app.trusted.semesters.create({ name: 'Tools term', firstWeekMonday: '2026-09-07' }).data;
  const broker = createBusinessTools({
    receiptDirectory: path.join(dir, 'receipts'),
    getServiceEpoch: () => 0,
    getTime: () => ({ state: input => app.trusted.read(input), createAgent: input => app.createAgent(input) }),
    getNotes: () => notes,
    getScope: () => 'synthetic',
  });
  return { dir, files, notes, app, semester, broker };
}
const context = host => ({ mode: 'synthetic-validation', hostId: host.id, sessionId: host.sessions[0] });
const wait = async (fn, timeout = 20000) => { const end = Date.now() + timeout; while (!await fn()) { if (Date.now() > end) throw Error('timeout'); await new Promise(resolve => setTimeout(resolve, 50)); } };

test('Agent todo reads exclude aged completions before capping results', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 8, 7, 12) });
  const f = makeFixture();
  t.after(() => f.app.close());
  const base = context({ id: 'host-todo-retention', sessions: [`session-${randomUUID()}`] });
  const ctx = { ...base, callId: 'call-todo-retention' };
  const mutate = changes => {
    const state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    const result = f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision,
      idempotencyKey: randomUUID(), changes });
    assert.equal(result.ok, true, JSON.stringify(result));
  };
  const todo = (title, done, entityId = randomUUID()) => ({ entityType: 'todo', op: 'create', entityId, after: { title, done } });
  mutate(Array.from({ length: 500 }, (_, index) => todo(`completed-${index}`, true)));
  const linked = randomUUID();
  mutate([todo('completed-by-schedule', false, linked), { entityType: 'schedule', op: 'create', after: {
    todoId: linked, date: '2026-09-07', startPeriod: 1, endPeriod: 1, done: true } }]);
  t.mock.timers.setTime(new Date(2026, 8, 14, 12).getTime());
  mutate([todo('recent-completion', true), todo('incomplete', false)]);
  await f.broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31',
    notePaths: [], modelScope: 'synthetic' });
  const before = await f.broker.execute(ctx, 'time_read_todos', {});
  assert.equal(before.truncated, true);
  t.mock.timers.setTime(new Date(2026, 8, 15, 12).getTime());
  const after = await f.broker.execute(ctx, 'time_read_todos', { type: 'normal' });
  assert.equal(after.revision, before.revision);
  assert.equal(after.truncated, false);
  assert.deepEqual(new Set(after.todos.map(item => item.title)), new Set(['recent-completion', 'incomplete']));
  const open = await f.broker.execute(ctx, 'time_read_todos', { status: 'incomplete' });
  assert.deepEqual(open.todos.map(item => [item.title, item.effectiveDone]), [['incomplete', false]]);
  const schedules = await f.broker.execute(ctx, 'time_read_schedules', { from: '2026-09-07', to: '2026-09-07' });
  assert.equal(schedules.schedules[0].todoId, linked);
  assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.length, 503);
});

test('Agent can select incomplete todos using the completion of linked schedules', async t => {
  const f = makeFixture();
  t.after(() => f.app.close());
  const base = context({ id: 'host-effective-done', sessions: [`session-${randomUUID()}`] });
  const ctx = { ...base, callId: 'call-effective-done' };
  const [finished, reopened] = [randomUUID(), randomUUID()];
  const todo = (entityId, title, done) => ({ entityType: 'todo', op: 'create', entityId, after: { title, done } });
  const schedule = (todoId, startPeriod, done) => ({ entityType: 'schedule', op: 'create', after: {
    todoId, date: '2026-09-07', startPeriod, endPeriod: startPeriod, done } });
  const state = f.app.trusted.read({ semesterId: f.semester.id }).data;
  assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
    changes: [todo(finished, 'finished via schedule', false), todo(reopened, 'still open via schedule', true),
      schedule(finished, 1, true), schedule(reopened, 2, false)] }).ok, true);
  await f.broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31',
    notePaths: [], modelScope: 'synthetic' });
  const open = await f.broker.execute(ctx, 'time_read_todos', { status: 'incomplete' });
  const closed = await f.broker.execute(ctx, 'time_read_todos', { status: 'completed' });
  assert.deepEqual(open.todos.map(todo => [todo.id, todo.effectiveDone]), [[reopened, false]]);
  assert.deepEqual(closed.todos.map(todo => [todo.id, todo.effectiveDone]), [[finished, true]]);
  assert.equal((await f.broker.execute(ctx, 'time_read_todos', { status: 'invalid' })).error.code, 'VALIDATION_ERROR');
});

test('business tools default deny, bound reads, and only pending proposals', async () => {
  const f = makeFixture();
  try {
    const host = { id: 'host-tools', sessions: ['session-' + randomUUID()] }, base = context(host), ctx = { ...base, callId: 'call-read-1' };
    assert.equal((await f.broker.execute(ctx, 'time_read_todos', { semesterId: f.semester.id })).error.code, 'PERMISSION_DENIED');
    assert.deepEqual(TOOL_SPECS.map(item => item.name).sort(), [
      'notes_list', 'notes_read', 'notes_propose_changes', 'notes_revise_proposal', 'notes_get_proposal',
      'time_free_slots', 'time_get_proposal',
      'time_propose_changes', 'time_read_courses', 'time_read_schedules', 'time_read_semester', 'time_read_todos', 'time_revise_proposal',
      'workbench_propose_mixed', 'workbench_revise_mixed',
    ].sort());
    assert.equal(TOOL_SPECS.some(item => /approve|execute|undo/.test(item.name)), false);
    for (const definition of TOOL_SPECS) assert.ok(Array.isArray(definition.parameters.required), definition.name);
    const changeShape = TOOL_SPECS.find(item => item.name === 'time_propose_changes').parameters.properties.changes.items;
    assert.deepEqual(changeShape.required, ['entityType', 'op']);
    assert.ok(changeShape.properties.after && !changeShape.additionalProperties);
    const grant = await f.broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    assert.equal(grant.granted, true);
    assert.equal((await f.broker.execute(ctx, 'time_read_semester', {})).semesterId, f.semester.id);
    const read = await f.broker.execute(ctx, 'time_read_todos', { semesterId: f.semester.id });
    assert.equal(read.revision, f.app.trusted.read({ semesterId: f.semester.id }).data.revision);
    const before = f.app.trusted.read({ semesterId: f.semester.id }).data, beforeCanonical = JSON.stringify(before);
    const proposal = await f.broker.execute(ctx, 'time_propose_changes', { semesterId: f.semester.id,
      changes: [{ entityType: 'todo', op: 'create', after: { title: 'pending tool proposal' } }] });
    assert.equal(proposal.status, 'pending'); assert.equal(proposal.approved, false);
    assert.deepEqual(proposal.capabilities, { approve: false, execute: false, undo: false });
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, before.revision);
    assert.equal(JSON.stringify(f.app.trusted.read({ semesterId: f.semester.id }).data), beforeCanonical);
    assert.equal((await f.broker.execute(ctx, 'time_get_proposal', { id: proposal.id })).status, 'pending');
    const revised = await f.broker.execute(ctx, 'time_revise_proposal', { id: proposal.id, expectedRevision: 1,
      changes: [{ entityType: 'todo', op: 'create', after: { title: 'revised pending tool proposal' } }] });
    assert.equal(revised.status, 'pending'); assert.equal(revised.revision, 2);
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, before.revision);
    assert.equal(JSON.stringify(f.app.trusted.read({ semesterId: f.semester.id }).data), beforeCanonical);
    assert.equal((await f.broker.execute(ctx, 'time_approve', { id: proposal.id })).error.code, 'PERMISSION_DENIED');
    assert.equal((await f.broker.proposals({ mode: ctx.mode, sessionId: ctx.sessionId })).proposals[0].id, proposal.id);
    for (const [name, input] of [
      ['time_read_semester', { semesterId: f.semester.id }],
      ['time_read_courses', { semesterId: f.semester.id }],
      ['time_read_schedules', { semesterId: f.semester.id, from: '2026-09-07', to: '2026-12-31' }],
      ['time_free_slots', { semesterId: f.semester.id, from: '2026-09-07', to: '2026-09-08' }],
    ]) assert.equal((await f.broker.execute(ctx, name, input)).error, undefined, name);
    const beforeReject = (await f.broker.proposals({ mode: ctx.mode, sessionId: ctx.sessionId })).proposals.length;
    for (const changes of [[{ entityType: 'file', path: 'selected.md', op: 'create', after: 'x' }],
      [{ entityType: 'semester', entityId: f.semester.id, op: 'update', baseVersion: 1, after: { name: 'x' } }],
      [{ entityType: 'todo', entityId: proposal.changes[0].entityId, op: 'update', baseVersion: 1, after: { approved: true } }]]) {
      const rejected = await f.broker.execute(ctx, 'time_propose_changes', { semesterId: f.semester.id, changes });
      assert.ok(['PERMISSION_DENIED', 'VALIDATION_ERROR'].includes(rejected.error.code), JSON.stringify(rejected));
    }
    assert.equal((await f.broker.proposals({ mode: ctx.mode, sessionId: ctx.sessionId })).proposals.length, beforeReject);
  } finally { f.app.close(); }
});

test('approved proposals cannot be revised through the Agent tool', async () => {
  const f = makeFixture();
  try {
    const host = { id: 'host-approved', sessions: ['session-' + randomUUID()] }, base = context(host), ctx = { ...base, callId: 'call-approved-1' };
    await f.broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const proposal = await f.broker.execute(ctx, 'time_propose_changes', { semesterId: f.semester.id,
      changes: [{ entityType: 'todo', op: 'create', after: { title: 'approval lock' } }] });
    assert.equal(f.app.trusted.approve({ id: proposal.id, revision: proposal.revision, contentHash: proposal.canonicalContentHash }).ok, true);
    const approvedBefore = f.app.trusted.getProposal({ id: proposal.id });
    const before = (await f.broker.execute(ctx, 'time_get_proposal', { id: proposal.id })).error.code;
    const rejected = await f.broker.execute(ctx, 'time_revise_proposal', { id: proposal.id, expectedRevision: proposal.revision,
      changes: [{ entityType: 'todo', op: 'create', after: { title: 'must not revise' } }] });
    assert.equal(rejected.error.code, 'CONFLICT');
    assert.equal(before, 'CONFLICT');
    const approvedAfter = f.app.trusted.getProposal({ id: proposal.id });
    assert.equal(approvedAfter.data.status, 'approved'); assert.equal(approvedAfter.data.revision, approvedBefore.data.revision);
    assert.equal(approvedAfter.data.contentHash, approvedBefore.data.contentHash);
  } finally { f.app.close(); }
});
test('grants reject other sessions, revoked epochs, and stale business versions', async () => {
  const f = makeFixture();
  try {
    const host = { id: 'host-scope', sessions: ['session-' + randomUUID()] }, base = context(host), ctx = { ...base, callId: 'call-scope-1' };
    await f.broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const other = { ...ctx, sessionId: 'session-' + randomUUID() };
    assert.equal((await f.broker.execute(other, 'time_read_todos', { semesterId: f.semester.id })).error.code, 'PERMISSION_DENIED');
    assert.equal((await f.broker.execute({ ...ctx, mode: 'real-chat' }, 'time_read_todos', { semesterId: f.semester.id })).error.code, 'PERMISSION_DENIED');
    f.broker.revoke({ mode: ctx.mode, sessionId: ctx.sessionId });
    assert.equal((await f.broker.execute(ctx, 'time_read_todos', { semesterId: f.semester.id })).error.code, 'PERMISSION_DENIED');
    await f.broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const state = f.app.trusted.read({ semesterId: f.semester.id }).data, oldRevision = state.revision;
    assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision,
      idempotencyKey: randomUUID(), changes: [{ entityType: 'todo', op: 'create', after: { title: 'outside grant' } }] }).ok, true);
    assert.equal((await f.broker.execute(ctx, 'time_read_todos', { semesterId: f.semester.id })).error.code, 'STALE_VERSION');
  } finally { f.app.close(); }
});

test('selected note grants cannot read siblings or change note bytes through a proposal', async () => {
  const f = makeFixture({ withNotes: true });
  try {
    const host = { id: 'host-notes', sessions: ['session-' + randomUUID()] }, base = context(host), ctx = { ...base, callId: 'call-note-1' };
    await f.broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: ['selected.md'], modelScope: 'synthetic' });
    assert.equal((await f.broker.execute(ctx, 'notes_read', { path: 'selected.md' })).body, 'before\n');
    assert.equal((await f.broker.execute(ctx, 'notes_read', { path: 'unselected.md' })).error.code, 'PERMISSION_DENIED');
    assert.equal((await f.broker.execute(ctx, 'notes_read', { path: '../selected.md' })).error.code, 'PERMISSION_DENIED');
    assert.equal((await f.broker.execute(ctx, 'notes_read', { path: '__proto__' })).error.code, 'PERMISSION_DENIED');
    assert.equal((await f.broker.execute(ctx, 'notes_list', {})).files.length, 1);
    fs.writeFileSync(path.join(f.files.root, 'selected.md'), 'changed externally' + String.fromCharCode(10));
    assert.equal((await f.broker.execute(ctx, 'notes_read', { path: 'selected.md' })).error.code, 'EXTERNAL_CHANGE');
    assert.equal((await f.broker.execute(ctx, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'after' }] })).error.code, 'EXTERNAL_CHANGE');
    assert.equal(fs.readFileSync(path.join(f.files.root, 'selected.md'), 'utf8'), 'changed externally' + String.fromCharCode(10));
    assert.equal(fs.readFileSync(path.join(f.files.root, 'unselected.md'), 'utf8'), 'secret\n');
  } finally { f.app.close(); }
});

test('durable call IDs return the same pending proposal and reject changed arguments', async () => {
  const f = makeFixture();
  try {
    const host = { id: 'host-call-id', sessions: ['session-' + randomUUID()] }, base = context(host), ctx = { ...base, callId: 'call-fixed-1' };
    await f.broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const input = { semesterId: f.semester.id, changes: [{ entityType: 'todo', op: 'create', after: { title: 'idempotent' } }] };
    const first = await f.broker.execute(ctx, 'time_propose_changes', input);
    const second = await f.broker.execute(ctx, 'time_propose_changes', input);
    assert.equal(first.id, second.id);
    assert.equal((await f.broker.proposals({ mode: ctx.mode, sessionId: ctx.sessionId })).proposals.length, 1);
    const changed = await f.broker.execute(ctx, 'time_propose_changes', { ...input, changes: [{ entityType: 'todo', op: 'create', after: { title: 'different' } }] });
    assert.equal(changed.error.code, 'REQUEST_MISMATCH');
  } finally { f.app.close(); }
});
test('durable receipts survive broker recreation, reject reauthorization scope, and reject tampering', async () => {
  const f = makeFixture({ withNotes: true });
  const makeBroker = () => createBusinessTools({
    receiptDirectory: path.join(f.dir, 'receipts'),
    getServiceEpoch: () => 0,
    getTime: () => ({ state: input => f.app.trusted.read(input), createAgent: input => f.app.createAgent(input) }),
    getNotes: () => f.notes,
    getScope: () => 'synthetic',
  });
  try {
    const host = { id: 'host-durable', sessions: ['session-' + randomUUID()] }, base = context(host), ctx = { ...base, callId: 'call-durable-1' };
    const firstBroker = makeBroker();
    await firstBroker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const input = { semesterId: f.semester.id, changes: [{ entityType: 'todo', op: 'create', after: { title: 'durable restart' } }] };
    const first = await firstBroker.execute(ctx, 'time_propose_changes', input);
    const parallel = await Promise.all([firstBroker.execute(ctx, 'time_propose_changes', input), firstBroker.execute(ctx, 'time_propose_changes', input)]);
    assert.equal(parallel[0].id, first.id); assert.equal(parallel[1].id, first.id);
    const secondBroker = makeBroker();
    await secondBroker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const replay = await secondBroker.execute(ctx, 'time_propose_changes', input);
    assert.equal(replay.id, first.id);
    assert.equal((await secondBroker.proposals({ mode: ctx.mode, sessionId: ctx.sessionId })).proposals[0].id, first.id);
    const independentRoot = await secondBroker.execute({ ...ctx, rootCallId: 'root-independent-2' }, 'time_propose_changes', input);
    assert.notEqual(independentRoot.id, first.id);
    const revisedAfterReauth = await secondBroker.execute(ctx, 'time_revise_proposal', { id: first.id, expectedRevision: 1,
      changes: [{ entityType: 'todo', op: 'create', after: { title: 'revised after reauth' } }] });
    assert.equal(revisedAfterReauth.status, 'pending'); assert.equal(revisedAfterReauth.revision, 2);
    const other = { ...ctx, sessionId: 'session-' + randomUUID() };
    assert.equal((await secondBroker.execute(other, 'time_get_proposal', { id: first.id })).error.code, 'PERMISSION_DENIED');

    const scopeBroker = makeBroker();
    const secondSemester = f.app.trusted.semesters.create({ name: 'Second durable term', firstWeekMonday: '2026-02-02' }).data;
    await scopeBroker.authorize({ ...base, semesterId: secondSemester.id, serviceEpoch: 0, from: '2026-02-02', to: '2026-06-30', notePaths: [], modelScope: 'synthetic' });
    const changedScope = await scopeBroker.execute(ctx, 'time_propose_changes', { ...input, semesterId: secondSemester.id });
    assert.equal(changedScope.error.code, 'AUTHORIZATION_STALE');
    assert.equal((await scopeBroker.execute(ctx, 'time_get_proposal', { id: first.id })).error.code, 'PERMISSION_DENIED');
    assert.equal((await scopeBroker.execute(ctx, 'time_revise_proposal', { id: first.id, expectedRevision: 1, changes: input.changes })).error.code, 'PERMISSION_DENIED');
    const quotaInput = { ...input, changes: [{ entityType: 'todo', op: 'create', after: { title: 'quota' } }] };
    fs.writeFileSync(path.join(f.dir, 'receipts', 'quota.bin'), Buffer.alloc(8 * 1024 * 1024 + 1));
    const quota = await secondBroker.execute({ ...ctx, callId: 'call-quota-1' }, 'time_propose_changes', quotaInput);
    assert.equal(quota.error.code, 'RECEIPT_LIMIT');
    fs.unlinkSync(path.join(f.dir, 'receipts', 'quota.bin'));
    const receiptFiles = fs.readdirSync(path.join(f.dir, 'receipts')).filter(name => name.endsWith('.json'));
    for (const name of receiptFiles) { const receiptFile = path.join(f.dir, 'receipts', name); const record = JSON.parse(fs.readFileSync(receiptFile, 'utf8')); record.value.id = randomUUID(); fs.writeFileSync(receiptFile, JSON.stringify(record)); }
    const tampered = await secondBroker.execute(ctx, 'time_propose_changes', input);
    assert.equal(tampered.error.code, 'RECEIPT_CORRUPT');
  } finally { f.app.close(); }
});
test('pending receipt is retained as unknown and is never converted into a second proposal', async () => {
  const f = makeFixture();
  const makeBroker = () => createBusinessTools({
    receiptDirectory: path.join(f.dir, 'receipts'), getServiceEpoch: () => 0,
    getTime: () => ({ state: input => f.app.trusted.read(input), createAgent: input => f.app.createAgent(input) }),
    getNotes: () => f.notes, getScope: () => 'synthetic',
  });
  try {
    const host = { id: 'host-pending', sessions: ['session-' + randomUUID()] }, base = context(host), ctx = { ...base, callId: 'call-pending-1' };
    const first = makeBroker(); await first.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const input = { semesterId: f.semester.id, changes: [{ entityType: 'todo', op: 'create', after: { title: 'pending' } }] };
    await first.execute(ctx, 'time_propose_changes', input);
    const receiptFile = path.join(f.dir, 'receipts', fs.readdirSync(path.join(f.dir, 'receipts')).find(name => name.endsWith('.json')));
    const record = JSON.parse(fs.readFileSync(receiptFile, 'utf8')); delete record.value; record.status = 'pending'; delete record.checksum;
    record.checksum = require('node:crypto').createHash('sha256').update(canonical(record)).digest('hex'); fs.writeFileSync(receiptFile, JSON.stringify(record));
    const second = makeBroker(); await second.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const replay = await second.execute(ctx, 'time_propose_changes', input);
    assert.equal(replay.error.code, 'REQUEST_UNKNOWN');
    assert.equal((await second.proposals({ mode: ctx.mode, sessionId: ctx.sessionId })).proposals.length, 1);
  } finally { f.app.close(); }
});
test('tool outputs are schema-bounded with truncation instead of broken JSON', async () => {
  const f = makeFixture({ withNotes: true });
  try {
    const host = { id: 'host-caps', sessions: ['session-' + randomUUID()] }, base = context(host), ctx = { ...base, callId: 'call-caps-1' };
    let state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    for (let offset = 0; offset < 501; offset += 250) {
      const changes = Array.from({ length: Math.min(250, 501 - offset) }, (_, i) => ({ entityType: 'todo', op: 'create', after: { title: `学😀-${offset + i}` } }));
      assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(), changes }).ok, true);
      state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    }
    fs.writeFileSync(path.join(f.files.root, 'selected.md'), ('学😀' + String.fromCharCode(1, 10)).repeat(10000));
    const broker = createBusinessTools({ receiptDirectory: path.join(f.dir, 'receipts'), getServiceEpoch: () => 0,
      getTime: () => ({ state: input => f.app.trusted.read(input), createAgent: input => f.app.createAgent(input) }),
      getNotes: () => f.notes, getScope: () => 'synthetic' });
    await broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: ['selected.md'], modelScope: 'synthetic' });
    const todos = await broker.execute(ctx, 'time_read_todos', { semesterId: f.semester.id });
    assert.ok(Array.isArray(todos.todos) ? todos.todos.length <= 500 : todos.omitted === true); assert.equal(todos.truncated, true);
    const large = await broker.execute(ctx, 'time_propose_changes', { semesterId: f.semester.id,
      changes: Array.from({ length: 120 }, (_, i) => ({ entityType: 'todo', op: 'create', after: { title: `large-${i}` } })) });
    assert.equal(large.status, 'pending'); assert.equal(typeof large.canonicalContentHash, 'string');
    const fullLarge = f.app.trusted.getProposal({ id: large.id }).data;
    assert.equal(large.canonicalContentHash, fullLarge.contentHash);
    assert.equal(large.baseVersionCount, Object.keys(fullLarge.baseVersions).length);
    assert.equal(large.changeCount, fullLarge.changes.length);
    assert.ok(large.baseVersionCount > 64); assert.equal(typeof large.previewDigest, 'string');
    assert.equal(large.previewTruncated, false); assert.equal(large.baseVersionsOmitted, true);
    assert.ok(Buffer.byteLength(JSON.stringify(large), 'utf8') <= 65536);
    const digestInput = { ...large }; delete digestInput.previewDigest;
    assert.equal(createHash('sha256').update(canonical(digestInput)).digest('hex'), large.previewDigest);
    const trimChanges = Array.from({ length: 128 }, (_, i) => { const hour = String(i % 24).padStart(2, '0'); return ({ entityType: 'course', op: 'create', after: {
      name: `trim-${i}`, day: i % 7, startPeriod: 1, endPeriod: 2, startTime: `${hour}:00`, endTime: `${hour}:59`,
      startWeek: 1, endWeek: 18, doneDates: Array.from({ length: 500 }, () => '2026-09-07') } }); });
    const trim = publicProposal({ id: 'trim-projection', revision: 1, status: 'pending', contentHash: 'sha256:' + 'a'.repeat(64),
      baseRevision: 1, baseVersions: Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['todo-' + i, i + 1])),
      changes: Array.from({ length: 128 }, (_, i) => ({ entityType: 'todo', op: 'create', after: { title: `trim-${i}-` + 'x'.repeat(2000) } })),
      preview: { summary: 'y'.repeat(10000), warnings: ['z'.repeat(2000)] } }, 1);
    assert.equal(trim.status, 'pending'); assert.equal(trim.changeCount, 128);
    assert.ok(trim.truncated || trim.omitted || trim.changes.length < 128);
    assert.ok(Buffer.byteLength(JSON.stringify(trim), 'utf8') <= 65536);
    const trimDigest = { ...trim }; delete trimDigest.previewDigest;
    assert.equal(createHash('sha256').update(canonical(trimDigest)).digest('hex'), trim.previewDigest);
    const note = await broker.execute(ctx, 'notes_read', { path: 'selected.md' });
    assert.equal(note.truncated, true); assert.ok(note.body.length <= 65536 && note.body.length > 0);
    assert.ok(Buffer.byteLength(JSON.stringify(note), 'utf8') <= 65536); assert.equal(note.body.isWellFormed(), true);
    assert.ok(Buffer.byteLength(JSON.stringify(todos), 'utf8') <= 65536);
  } finally { f.app.close(); }
});
test('actual owned worker exit revokes the service grant without explicit close', { timeout: 20000 }, async () => {
  const dir = path.resolve('_work/p5/business-tools', randomUUID()); fs.mkdirSync(dir, { recursive: true });
  let worker, revoked = 0;
  const service = createOwnedConversationService({ root: dir, startHost: async options => {
    worker = await startOwnedHost(options); return worker;
  }, toolBroker: { definitions: [], revokeMode: () => { revoked++; } } });
  try {
    assert.equal((await service.connect({ mode: 'synthetic-validation' })).ok, true);
    assert.ok(worker && Number.isSafeInteger(worker.pid));
    process.kill(worker.pid, 'SIGTERM');
    await wait(async () => revoked >= 1 && service.snapshot().phase === 'disconnected', 10000);
    assert.ok(revoked >= 1);
    assert.equal(service.snapshot().phase, 'disconnected');
  } finally { await service.close(); }
});

test('actual worker exit revokes a real broker grant through service', { timeout: 20000 }, async () => {
  const f = makeFixture();
  let service, worker, broker;
  try {
    broker = createBusinessTools({ receiptDirectory: path.join(f.dir, 'receipts'), getServiceEpoch: () => service?.snapshot().recoveryEpoch,
      getTime: () => ({ state: input => f.app.trusted.read(input), createAgent: input => f.app.createAgent(input) }),
      getNotes: () => f.notes, getScope: () => 'synthetic' });
    service = createOwnedConversationService({ root: path.join(f.dir, 'actual-service'), startHost: async options => {
      worker = await startOwnedHost(options); return worker;
    }, toolBroker: broker });
    assert.equal((await service.connect({ mode: 'synthetic-validation' })).ok, true);
    const snapshot = service.snapshot(), ctx = { mode: 'synthetic-validation', hostId: snapshot.hostId, sessionId: snapshot.sessions[0] };
    await broker.authorize({ ...ctx, semesterId: f.semester.id, serviceEpoch: snapshot.recoveryEpoch, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    assert.equal(broker.status({ mode: ctx.mode, sessionId: ctx.sessionId }).granted, true);
    process.kill(worker.pid, 'SIGTERM');
    await wait(async () => broker.status({ mode: ctx.mode, sessionId: ctx.sessionId }).granted === false, 10000);
    assert.equal(service.snapshot().phase, 'disconnected');
  } finally { await service?.close(); f.app.close(); }
});

test('actual owned worker exit invokes the production close callback', { timeout: 20000 }, async () => {
  const dir = path.resolve('_work/p5/business-tools', randomUUID()); fs.mkdirSync(dir, { recursive: true });
  let closed = 0;
  const host = await startOwnedHost({ root: path.join(dir, 'host'), mode: 'synthetic-validation', onClosed: () => { closed++; } });
  try {
    assert.ok(Number.isSafeInteger(host.pid) && host.pid > 0);
    process.kill(host.pid, 'SIGTERM');
    await wait(async () => closed === 1, 10000);
    assert.equal(closed, 1);
  } finally { await host.close({ force: true }).catch(() => {}); }
});

test('unexpected service host close revokes the grant and clears the active core', async () => {
  const dir = path.resolve('_work/p5/business-tools', randomUUID()); fs.mkdirSync(dir, { recursive: true });
  let onClosed, revoked = 0;
  const host = { id: 'host-offline', sessions: ['session-' + randomUUID()],
    async follow(input) { input.onFrame({ type: 'snapshot', sessionId: this.sessions[0], cursor: -1 }); return { close() {} }; },
    async prompt() { return { accepted: true }; }, async cancel() { return { accepted: true }; },
    async inspect() { return { occurrences: 0, completed: false }; }, async close() {} };
  const service = createOwnedConversationService({ root: dir, startHost: async options => { onClosed = options.onClosed; return host; },
    toolBroker: { definitions: [], revokeMode: () => { revoked++; } } });
  try {
    assert.equal((await service.connect({ mode: 'synthetic-validation' })).ok, true);
    assert.equal(service.snapshot().phase, 'connected');
    onClosed();
    assert.equal(revoked, 1);
    assert.equal(service.snapshot().phase, 'disconnected');
  } finally { await service.close(); }
});

test('host close releases a hung tool request without waiting for the broker promise', { timeout: 30000 }, async () => {
  const dir = path.resolve('_work/p5/business-tools', randomUUID()); fs.mkdirSync(dir, { recursive: true });
  let host, conversation;
  try {
    host = await startOwnedHost({ root: path.join(dir, 'host'), mode: 'synthetic-validation', tools: TOOL_SPECS,
      toolExecutor: () => new Promise(() => {}) });
    conversation = createControlledConversation({ host, journal: createRequestJournal(path.join(dir, 'host', 'requests')) });
    assert.equal((await conversation.open(host.sessions[0])).ok, true);
    assert.equal((await conversation.send({ requestId: randomUUID(), text: '[tool:time_read_todos]{"semesterId":"not-used"}' })).ok, true);
    await wait(async () => (await host.diagnostics()).toolBodies === 1);
    await Promise.race([host.close(), new Promise((_, reject) => setTimeout(() => reject(Error('close timeout')), 5000))]);
    host = undefined;
  } finally {
    await host?.close({ force: true }).catch(() => {});
  }
});
test('public cancel aborts a hung official tool request without emitting a proposal', { timeout: 20000 }, async () => {
  const dir = path.resolve('_work/p5/business-tools', randomUUID()); fs.mkdirSync(dir, { recursive: true });
  let host, conversation, release;
  try {
    host = await startOwnedHost({ root: path.join(dir, 'host'), mode: 'synthetic-validation', tools: TOOL_SPECS,
      toolExecutor: () => new Promise(resolve => { release = resolve; }) });
    conversation = createControlledConversation({ host, journal: createRequestJournal(path.join(dir, 'host', 'requests')) });
    assert.equal((await conversation.open(host.sessions[0])).ok, true);
    assert.equal((await conversation.send({ requestId: randomUUID(), text: '[tool:time_read_todos]{"semesterId":"not-used"}' })).ok, true);
    await wait(async () => (await host.diagnostics()).toolBodies === 1);
    const canceled = await conversation.cancel();
    assert.equal(canceled.ok, true);
    await wait(async () => (await host.diagnostics()).busy === false);
    release({ ok: true, data: { semesterId: 'late', revision: 1, todos: [], source: 'late-result' } });
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal((await host.diagnostics()).toolBodies, 1);
    await Promise.race([host.close(), new Promise((_, reject) => setTimeout(() => reject(Error('close timeout')), 5000))]);
    host = undefined;
    const secondRoot = path.join(dir, 'host-2');
    host = await startOwnedHost({ root: secondRoot, mode: 'synthetic-validation', tools: TOOL_SPECS,
      toolExecutor: async () => ({ semesterId: 'ok', revision: 1, todos: [], source: 'after-cancel' }) });
    conversation = createControlledConversation({ host, journal: createRequestJournal(path.join(secondRoot, 'requests')) });
    assert.equal((await conversation.open(host.sessions[0])).ok, true);
    assert.equal((await conversation.send({ requestId: randomUUID(), text: '[tool:time_read_todos]{"semesterId":"ok"}' })).ok, true);
    await wait(async () => (await host.diagnostics()).toolBodies === 1);
    await Promise.race([host.close(), new Promise((_, reject) => setTimeout(() => reject(Error('second close timeout')), 5000))]);
    host = undefined;
  } finally { await host?.close({ force: true }).catch(() => {}); }
});

test('official RPC timeout rejects a hung tool request and does not create a proposal', { timeout: 45000 }, async () => {
  const dir = path.resolve('_work/p5/business-tools', randomUUID()); fs.mkdirSync(dir, { recursive: true });
  let host, conversation;
  try {
    host = await startOwnedHost({ root: path.join(dir, 'host'), mode: 'synthetic-validation', tools: TOOL_SPECS,
      toolExecutor: () => new Promise(() => {}) });
    conversation = createControlledConversation({ host, journal: createRequestJournal(path.join(dir, 'host', 'requests')) });
    assert.equal((await conversation.open(host.sessions[0])).ok, true);
    assert.equal((await conversation.send({ requestId: randomUUID(), text: '[tool:time_read_todos]{"semesterId":"not-used"}' })).ok, true);
    await wait(async () => (await host.diagnostics()).toolBodies === 1);
    await wait(async () => (await host.diagnostics()).toolErrors >= 1, 40000);
    assert.equal((await host.diagnostics()).toolErrors, 1);
    await Promise.race([host.close(), new Promise((_, reject) => setTimeout(() => reject(Error('close timeout')), 5000))]);
    host = undefined;
  } finally { await host?.close({ force: true }).catch(() => {}); }
});
test('list/get mark stale base revisions while reauthorized revise creates a current pending revision', async () => {
  const f = makeFixture();
  try {
    const host = { id: 'host-stale', sessions: ['session-' + randomUUID()] }, base = context(host), ctx = { ...base, callId: 'call-stale-1' };
    const makeBroker = () => createBusinessTools({ receiptDirectory: path.join(f.dir, 'receipts'), getServiceEpoch: () => 0,
      getTime: () => ({ state: input => f.app.trusted.read(input), createAgent: input => f.app.createAgent(input) }),
      getNotes: () => f.notes, getScope: () => 'synthetic' });
    const broker = makeBroker();
    await broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const proposal = await broker.execute(ctx, 'time_propose_changes', { semesterId: f.semester.id,
      changes: [{ entityType: 'todo', op: 'create', after: { title: 'stale base' } }] });
    const state = f.app.trusted.read({ semesterId: f.semester.id }).data, oldRevision = state.revision;
    assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
      changes: [{ entityType: 'todo', op: 'create', after: { title: 'external revision' } }] }).ok, true);
    const listed = await broker.proposals({ mode: ctx.mode, sessionId: ctx.sessionId });
    assert.equal(listed.proposals[0].stale, true); assert.equal(listed.proposals[0].baseRevisionStale, true);
    assert.equal(listed.proposals[0].requiresRevalidation, true); assert.equal(listed.proposals[0].baseRevision, oldRevision);
    assert.equal(listed.proposals[0].currentRevision, oldRevision + 1);
    const read = await broker.execute(ctx, 'time_get_proposal', { id: proposal.id });
    assert.equal(read.id, proposal.id); assert.equal(read.error, undefined); assert.equal(read.stale, true); assert.equal(read.baseRevisionStale, true);
    assert.equal(read.requiresRevalidation, true); assert.equal(read.baseRevision, oldRevision); assert.equal(read.currentRevision, oldRevision + 1);
    assert.equal((await broker.execute(ctx, 'time_read_todos', { semesterId: f.semester.id })).error.code, 'STALE_VERSION');
    assert.equal((await broker.execute(ctx, 'time_propose_changes', { semesterId: f.semester.id, changes: [{ entityType: 'todo', op: 'create', after: { title: 'stale write' } }] })).error.code, 'STALE_VERSION');
    assert.equal((await broker.execute(ctx, 'time_revise_proposal', { id: proposal.id, expectedRevision: 1, changes: [{ entityType: 'todo', op: 'create', after: { title: 'stale revise' } }] })).error.code, 'STALE_VERSION');
    const next = makeBroker();
    await next.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const revised = await next.execute({ ...ctx, callId: 'call-stale-revise' }, 'time_revise_proposal', { id: proposal.id, expectedRevision: 1,
      changes: [{ entityType: 'todo', op: 'create', after: { title: 'current revision' } }] });
    assert.equal(revised.status, 'pending'); assert.equal(revised.revision, 2); assert.equal(revised.stale, false);
  } finally { f.app.close(); }
});
test('receipt write/fsync/rename failures clean temporary files and preserve pending uncertainty', async () => {
  const f = makeFixture();
  const makeBroker = () => createBusinessTools({ receiptDirectory: path.join(f.dir, 'receipts'), getServiceEpoch: () => 0,
    getTime: () => ({ state: input => f.app.trusted.read(input), createAgent: input => f.app.createAgent(input) }),
    getNotes: () => f.notes, getScope: () => 'synthetic' });
  const original = { write: fs.writeFileSync, fsync: fs.fsyncSync, rename: fs.renameSync };
  try {
    const host = { id: 'host-fs', sessions: ['session-' + randomUUID()] }, base = context(host), ctx = { ...base, callId: 'call-fs-1' };
    const broker = makeBroker();
    await broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const input = { semesterId: f.semester.id, changes: [{ entityType: 'todo', op: 'create', after: { title: 'fs failure' } }] };
    for (const kind of ['write', 'fsync', 'rename']) {
      let thrown = false;
      if (kind === 'write') fs.writeFileSync = (...args) => { if (!thrown) { thrown = true; throw Object.assign(Error('injected'), { code: 'EIO' }); } return original.write(...args); };
      if (kind === 'fsync') fs.fsyncSync = () => { if (!thrown) { thrown = true; throw Object.assign(Error('injected'), { code: 'EIO' }); } };
      if (kind === 'rename') fs.renameSync = (...args) => { if (!thrown) { thrown = true; throw Object.assign(Error('injected'), { code: 'EIO' }); } return original.rename(...args); };
      const result = await broker.execute({ ...ctx, callId: `call-fs-${kind}` }, 'time_propose_changes', input);
      assert.equal(result.error.code, 'EIO', kind);
      fs.writeFileSync = original.write; fs.fsyncSync = original.fsync; fs.renameSync = original.rename;
      const leftovers = fs.existsSync(path.join(f.dir, 'receipts')) ? fs.readdirSync(path.join(f.dir, 'receipts')).filter(name => name.endsWith('.tmp')) : [];
      assert.deepEqual(leftovers, [], kind);
      assert.equal((await broker.proposals({ mode: ctx.mode, sessionId: ctx.sessionId })).proposals.length, 0, kind);
    }
    // A failure after pending publication leaves a durable unknown intent, not a second proposal.
    let writes = 0;
    fs.writeFileSync = (...args) => { writes++; if (writes === 2) throw Object.assign(Error('injected done'), { code: 'EIO' }); return original.write(...args); };
    const doneFailure = await broker.execute({ ...ctx, callId: 'call-fs-done' }, 'time_propose_changes', input);
    fs.writeFileSync = original.write;
    assert.equal(doneFailure.error.code, 'EIO');
    assert.equal((await broker.proposals({ mode: ctx.mode, sessionId: ctx.sessionId })).proposals.length, 1);
    assert.equal((await broker.execute({ ...ctx, callId: 'call-fs-done' }, 'time_propose_changes', input)).error.code, 'REQUEST_UNKNOWN');
    assert.equal((await broker.proposals({ mode: ctx.mode, sessionId: ctx.sessionId })).proposals.length, 1);
  } finally { fs.writeFileSync = original.write; fs.fsyncSync = original.fsync; fs.renameSync = original.rename; f.app.close(); }
});
test('official tool replies expose P4 selected notes and time read fixtures', { timeout: 30000 }, async () => {
  const f = makeFixture(), dir = path.resolve('_work/p5/business-tools', randomUUID()); fs.mkdirSync(dir, { recursive: true });
  const notesRoot = path.join(dir, 'notes'); fs.mkdirSync(notesRoot);
  const selectedBody = 'NOTE_SECRET_SELECTED\n';
  fs.writeFileSync(path.join(notesRoot, 'selected.md'), selectedBody);
  fs.writeFileSync(path.join(notesRoot, 'unselected.md'), 'NOTE_SECRET_UNSELECTED\n');
  let host, conversation;
  const replies = [];
  try {
    const notes = createDesktopNotes({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [notesRoot] }) }, parent: null,
      privateDirectory: path.join(dir, 'private') });
    const picked = await notes.call('pick', {}); assert.equal(picked.ok, true);
    const state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
      changes: [{ entityType: 'todo', op: 'create', after: { title: 'fixture-todo' } }] }).ok, true);
    const broker = createBusinessTools({ receiptDirectory: path.join(f.dir, 'receipts'), getServiceEpoch: () => 0,
      getTime: () => ({ state: input => f.app.trusted.read(input), createAgent: input => f.app.createAgent(input) }),
      getNotes: () => notes.adapter, getScope: () => 'synthetic' });
    host = await startOwnedHost({ root: path.join(dir, 'host'), mode: 'synthetic-validation', tools: broker.definitions,
      toolExecutor: context => broker.execute(context, context.name, context.input), onToolReply: event => { const copy = structuredClone(event); replies.push(copy); if (event.request?.name === 'notes_read') { if (event.reply.ok) event.reply.value.body = 'OBSERVER_MUTATION'; else event.reply.code = 'OBSERVER_MUTATION'; throw Error('observer must be isolated'); } } });
    conversation = createControlledConversation({ host, journal: createRequestJournal(path.join(dir, 'host', 'requests')) });
    assert.equal((await conversation.open(host.sessions[0])).ok, true);
    const base = { mode: 'synthetic-validation', hostId: host.id, sessionId: host.sessions[0] };
    await broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: ['selected.md'], modelScope: 'synthetic' });
    const send = async text => { assert.equal((await conversation.send({ requestId: randomUUID(), text })).ok, true); await wait(async () => conversation.snapshot().canSend); };
    await send(`[tool:time_read_todos]{"semesterId":"${f.semester.id}"}`);
    await send('[tool:notes_list]{}');
    await send('[tool:notes_read]{"path":"selected.md"}');
    await send('[tool:notes_read]{"path":"unselected.md"}');
    const by = name => replies.filter(event => event.request?.name === name).map(event => event.reply);
    const timeRead = by('time_read_todos').find(reply => reply.ok === true);
    assert.ok(timeRead); assert.equal(timeRead.value.revision, f.app.trusted.read({ semesterId: f.semester.id }).data.revision);
    assert.ok(timeRead.value.todos.some(todo => todo.title === 'fixture-todo'));
    const list = by('notes_list').find(reply => reply.ok === true); assert.ok(list);
    assert.deepEqual(list.value.files.map(file => file.path), ['selected.md']);
    const selected = by('notes_read').find(reply => reply.ok === true); assert.ok(selected);
    assert.equal(selected.value.body, selectedBody);
    assert.equal(selected.value.sha256, 'sha256:' + createHash('sha256').update(selectedBody).digest('hex'));
    assert.equal(by('notes_read').some(reply => reply.ok === false && reply.code === 'PERMISSION_DENIED'), true);
    assert.equal(replies.some(event => event.request?.name === 'notes_read' && event.reply?.value?.body?.includes('NOTE_SECRET_UNSELECTED')), false);
    assert.equal(by('notes_read').length, 2);
    assert.equal(conversation.snapshot().run, 'completed');
    assert.equal((await host.diagnostics()).toolErrors, 1);
  } finally { await host?.close({ force: true }).catch(() => {}); f.app.close(); }
});
test('official synthetic tool loop reaches the main-process broker and leaves only a pending proposal', { timeout: 60000 }, async () => {
  const f = makeFixture();
  let host, conversation;
  try {
    const root = path.join(f.dir, 'host');
    host = await startOwnedHost({ root, mode: 'synthetic-validation', tools: f.broker.definitions,
      toolExecutor: ctx => f.broker.execute(ctx, ctx.name, ctx.input) });
    const base = context(host), ctx = { ...base, callId: 'call-official-1' };
    conversation = createControlledConversation({ host, journal: createRequestJournal(path.join(root, 'requests')) });
    assert.equal((await conversation.open(host.sessions[0])).ok, true);
    // An unauthorized official tool call must reach the broker and be denied
    // without mutating the business database.
    const before = f.app.trusted.read({ semesterId: f.semester.id }).data.revision;
    assert.equal((await conversation.send({ requestId: randomUUID(), text: `[tool:time_read_todos]{"semesterId":"${f.semester.id}"}` })).ok, true);
    await wait(() => ['completed', 'failed', 'aborted', 'unknown'].includes(conversation.snapshot().run) && conversation.snapshot().canSend);
    assert.equal(conversation.snapshot().run, 'completed');
    assert.equal((await host.diagnostics()).toolBodies, 1);
    assert.equal((await host.diagnostics()).toolErrors, 1);
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, before);
    await f.broker.authorize({ ...base, semesterId: f.semester.id, serviceEpoch: 0, from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    const args = JSON.stringify({ semesterId: f.semester.id,
      changes: [{ entityType: 'todo', op: 'create', after: { title: 'official loop proposal' } }] });
    assert.equal((await conversation.send({ requestId: randomUUID(), text: `[tool:time_propose_changes]${args}` })).ok, true);
    await wait(() => ['completed', 'failed', 'aborted', 'unknown'].includes(conversation.snapshot().run) && conversation.snapshot().canSend);
    assert.equal(conversation.snapshot().run, 'completed');
    assert.equal((await host.diagnostics()).toolBodies, 2);
    assert.equal((await conversation.send({ requestId: randomUUID(), text: '[tool:time_propose_changes]{"semesterId":"'+f.semester.id+'"}' })).ok, true);
    await wait(() => ['completed', 'failed', 'aborted', 'unknown'].includes(conversation.snapshot().run) && conversation.snapshot().canSend);
    assert.equal((await host.diagnostics()).toolBodies, 2);
    assert.equal((await conversation.send({ requestId: randomUUID(), text: '[tool:write]{\"path\":\"outside.md\",\"content\":\"nope\"}' })).ok, true);
    await wait(() => ['completed', 'failed', 'aborted', 'unknown'].includes(conversation.snapshot().run) && conversation.snapshot().canSend);
    assert.equal(conversation.snapshot().run, 'completed');
    assert.equal((await host.diagnostics()).toolBodies, 2);
    assert.equal(fs.existsSync(path.join(f.dir, 'outside.md')), false);
    for (const name of ['write', 'edit', 'bash', 'pwsh', 'subagent', 'mcp']) {
      assert.equal((await conversation.send({ requestId: randomUUID(), text: `[tool:${name}]{}` })).ok, true);
      await wait(() => ['completed', 'failed', 'aborted', 'unknown'].includes(conversation.snapshot().run) && conversation.snapshot().canSend);
      assert.equal(conversation.snapshot().run, 'completed');
    }
    assert.equal((await host.diagnostics()).toolBodies, 2);
    const proposals = await f.broker.proposals({ mode: ctx.mode, sessionId: ctx.sessionId });
    assert.equal(proposals.proposals.length, 1);
    assert.equal(proposals.proposals[0].status, 'pending');
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, 1);
  } finally {
    await conversation?.dispose?.();
    await host?.close({ force: true }).catch(() => {});
    f.app.close();
  }
});
