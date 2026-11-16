const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID, createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createTimeWorkbench } = require('../../src/main/time/workbench.cjs');
const { createBusinessTools, TOOL_SPECS } = require('../../src/main/agent/business-tools.cjs');
const { createApprovalController } = require('../../src/main/agent/approval-controller.cjs');
const { startOwnedHost } = require('../../src/main/agent/owned-host.cjs');
const { createOwnedConversationService } = require('../../src/main/agent/owned-conversation-service.cjs');
const { createControlledConversation } = require('../../src/main/agent/controlled-conversation.cjs');
const { createRequestJournal } = require('../../src/main/agent/request-journal.cjs');

const wait = async (fn, timeout = 30000) => { const end = Date.now() + timeout; while (!await fn()) { if (Date.now() > end) throw Error('timeout'); await new Promise(resolve => setTimeout(resolve, 50)); } };
function makeFixture() {
  const dir = path.resolve('_work/p5/approval', randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  const app = createTimeWorkbench({ filename: path.join(dir, 'time.sqlite') });
  const semester = app.trusted.semesters.create({ name: 'Approval term', firstWeekMonday: '2026-09-07' }).data;
  const sessionId = 'session-' + randomUUID();
  const host = { id: 'host-approval', sessions: [sessionId] };
  let toolScope = 'synthetic';
  const broker = createBusinessTools({ receiptDirectory: path.join(dir, 'receipts'), getServiceEpoch: () => 0,
    getTime: () => ({ state: input => app.trusted.read(input), createAgent: input => app.createAgent(input) }),
    getNotes: () => null, getScope: () => toolScope });
  const ctx = { mode: 'synthetic-validation', hostId: host.id, sessionId, serviceEpoch: 0 };
  return { dir, app, semester, sessionId, host, broker, ctx, setScope: value => { toolScope = value; } };
}
function makeController(f, { choice = 1, context = null, scope = null, getContext = null } = {}) {
  const dialogs = [];
  const contextFor = getContext ?? (mode => context ?? (mode === 'synthetic-validation' ? f.ctx : null));
  const time = { approval: {
    review: input => f.app.trusted.reviewProposal(input),
    approve: input => f.app.trusted.approve(input),
    approveWithSource: input => f.app.trusted.approveWithSource(input),
    proposalSource: input => f.app.trusted.proposalSource(input),
    read: input => f.app.trusted.read(input),
    execute: input => f.app.trusted.execute(input),
    withdraw: input => f.app.trusted.withdraw(input),
    sessionProposals: input => f.app.trusted.sessionProposals(input),
    execution: input => f.app.trusted.execution(input),
    executionByKey: input => f.app.trusted.executionByKey(input),
    undoPreview: input => f.app.trusted.undoPreview(input),
    undo: input => f.app.trusted.undo(input),
  } };
  let scopeValue = scope ?? 'synthetic';
  const controller = createApprovalController({ getTime: () => time, getBroker: () => f.broker,
    getContext: contextFor, getActiveSemester: () => f.app.trusted.semesters.list().data.find(item => item.active)?.id,
    dialog: { showMessageBoxSync: (_parent, options) => { dialogs.push(options); return typeof choice === 'function' ? choice(options) : choice; } },
    ttlMs: 60000 });
  return { controller, dialogs, setScope: value => { scopeValue = value; }, getScope: () => scopeValue };
}
async function authorize(f) {
  const result = await f.broker.authorize({ ...f.ctx, semesterId: f.semester.id, serviceEpoch: 0,
    from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
  assert.equal(result.granted, true, JSON.stringify(result));
}
async function propose(f, changes) {
  const result = await f.broker.execute({ ...f.ctx, callId: 'call-' + randomUUID() }, 'time_propose_changes',
    { semesterId: f.semester.id, changes });
  assert.equal(result.error, undefined, JSON.stringify(result));
  return result;
}
const todo = (title = 'Approval todo', extra = {}) => ({ entityType: 'todo', op: 'create', after: { title, ...extra } });
const schedule = (todoId, extra = {}) => ({ entityType: 'schedule', op: 'create',
  after: { todoId, date: '2026-09-07', startPeriod: 8, endPeriod: 9, ...extra } });
const binding = proposal => ({ id: proposal.id, revision: proposal.revision, contentHash: proposal.contentHash });
const audit = (f, action) => { const db = new DatabaseSync(path.join(f.dir, 'time.sqlite')); try { return db.prepare('SELECT * FROM audit_log WHERE action=? ORDER BY ts DESC').all(action); } finally { db.close(); } };

test('full canonical review exposes every change, baseline, conflict and unknown duration', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('未知耗时提案')]);
    const reviewed = f.app.trusted.reviewProposal({ id: proposal.id });
    assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
    const full = reviewed.data;
    assert.equal(full.hashScope, 'p2-full-canonical');
    assert.equal(full.contentHash.startsWith('sha256:'), true);
    assert.equal(full.changes.length, 1);
    assert.equal(typeof full.changes[0].entityId, 'string');
    assert.equal(full.changes[0].op, 'create');
    assert.equal(full.changes[0].before, null);
    assert.equal(full.changes[0].after.title, '未知耗时提案');
    assert.equal(full.changes[0].after.estimatedMinutes, null);
    assert.equal(full.changes[0].duration.known, false);
    assert.equal(full.unknownDurations.length, 1);
    assert.equal(full.unknownDurations[0].estimatedMinutes, null);
    assert.equal(full.dryRun.ok, true);
    assert.ok(Object.keys(full.baseVersions).length >= 1);
    assert.equal(full.baseVersions.omitted, undefined);
  } finally { f.app.close(); }
});
test('human review then approval/execution is idempotent, refreshes time events and can be undone', async () => {
  const f = makeFixture();
  try {
    const s = f.app.trusted.read({ semesterId: f.semester.id }).data;
    assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: s.revision, idempotencyKey: randomUUID(),
      changes: [{ entityType: 'course', op: 'create', after: { name: '已有课程', day: 0, startPeriod: 3, endPeriod: 4, startWeek: 1, endWeek: 18 } }] }).ok, true);
    let state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    const existingTodo = f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
      changes: [{ entityType: 'todo', op: 'create', after: { title: '已有安排' } }] }).data;
    state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
      changes: [{ entityType: 'schedule', op: 'create', after: { todoId: existingTodo.changes[0].entityId, date: '2026-09-07', startPeriod: 6, endPeriod: 6 } }] }).ok, true);
    state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    const template = f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
      changes: [{ entityType: 'todo', op: 'create', after: { title: '执行批次模板' } }] }).data;
    const todoId = template.changes[0].entityId;
    const templateVersion = f.app.trusted.read({ semesterId: f.semester.id }).data.todos.find(item => item.id === todoId).version;
    await authorize(f);
    const proposal = await propose(f, [
      { entityType: 'todo', entityId: todoId, op: 'update', baseVersion: templateVersion, after: { title: '执行批次' } },
      { entityType: 'schedule', op: 'create', after: { todoId, date: '2026-09-07', startPeriod: 8, endPeriod: 9 } },
    ]);
    const events = [];
    const unsubscribe = f.app.subscribe(event => events.push(event));
    const { controller, dialogs } = makeController(f);
    const reviewed = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
    assert.equal(reviewed.data.reviewable, true);
    assert.ok(reviewed.data.reviewId);
    assert.equal(reviewed.data.proposal.contentHash, proposal.canonicalContentHash);
    assert.equal(reviewed.data.proposal.unknownDurations.length, 1);
    assert.equal(dialogs.length, 0);
    const beforeRevision = f.app.trusted.read({ semesterId: f.semester.id }).data.revision;
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: reviewed.data.reviewId });
    assert.equal(executed.ok, true, JSON.stringify(executed));
    assert.equal(executed.data.alreadyExecuted, false);
    assert.equal(dialogs.length, 1);
    assert.ok(dialogs[0].detail.includes(proposal.canonicalContentHash));
    assert.ok(dialogs[0].detail.includes('未知耗时：1 项'));
    const after = f.app.trusted.read({ semesterId: f.semester.id }).data;
    assert.equal(after.revision, beforeRevision + 1);
    assert.ok(after.todos.some(item => item.id === todoId && item.title === '执行批次' && item.estimatedMinutes === null));
    assert.ok(after.schedules.some(item => item.todoId === todoId));
    assert.equal(events.some(event => event.type === 'time.changed' && event.changes.some(change => change.entityId === todoId)), true);
    const executionId = executed.data.execution.executionId;
    const repeat = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: reviewed.data.reviewId });
    assert.equal(repeat.ok, true);
    assert.equal(repeat.data.alreadyExecuted, true);
    assert.equal(repeat.data.execution.id, executionId);
    assert.equal(dialogs.length, 1);
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, beforeRevision + 1);
    // A fresh controller (simulated reconnect/result loss) reconciles the durable
    // execution before looking at any review nonce.
    const fresh = makeController(f).controller;
    const reconciled = fresh.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: reviewed.data.reviewId });
    assert.equal(reconciled.ok, true);
    assert.equal(reconciled.data.alreadyExecuted, true);
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, beforeRevision + 1);
    const counts = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try {
      assert.equal(counts.prepare('SELECT COUNT(*) AS n FROM executions WHERE proposal_id=?').get(proposal.id).n, 1);
      assert.equal(counts.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='execute' AND target_type='execution' AND target_id=?").get(executed.data.execution.executionId).n, 1);
    } finally { counts.close(); }
    const history = controller.history({ mode: f.ctx.mode });
    assert.equal(history.ok, true);
    assert.ok(history.data.proposals.some(item => item.id === proposal.id && item.execution?.id === executionId));
    const preview = controller.undoPreview({ mode: f.ctx.mode, executionId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.data.preview.undoable, true);
    assert.equal(preview.data.preview.changeCount, 2);
    assert.ok(preview.data.undoId);
    const undone = controller.undo({ mode: f.ctx.mode, executionId, undoId: preview.data.undoId });
    assert.equal(undone.ok, true, JSON.stringify(undone));
    const restored = f.app.trusted.read({ semesterId: f.semester.id }).data;
    assert.equal(restored.todos.find(item => item.id === todoId).title, '执行批次模板');
    assert.equal(restored.schedules.some(item => item.todoId === todoId), false);
    assert.ok(restored.todos.some(item => item.title === '已有安排'));
    assert.ok(restored.courses.some(item => item.name === '已有课程'));
    assert.ok(f.app.trusted.read({ semesterId: f.semester.id }).data.revision > after.revision);
    const repeatedUndo = controller.undo({ mode: f.ctx.mode, executionId, undoId: 'bogus-undo' });
    assert.equal(repeatedUndo.ok, true);
    assert.equal(repeatedUndo.data.alreadyUndone, true);
    unsubscribe();
  } finally { f.app.close(); }
});
test('r1 to r2 revision invalidates the prior human review and only r2 executes', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const first = await propose(f, [todo('r1 target')]);
    const { controller } = makeController(f);
    const review1 = controller.review({ mode: f.ctx.mode, proposalId: first.id });
    assert.equal(review1.data.reviewable, true);
    const revised = await f.broker.execute({ ...f.ctx, callId: 'call-' + randomUUID() }, 'time_revise_proposal',
      { id: first.id, expectedRevision: 1, changes: [todo('r2 target')] });
    assert.equal(revised.revision, 2);
    const stale = controller.execute({ mode: f.ctx.mode, proposalId: first.id, reviewId: review1.data.reviewId });
    assert.equal(stale.error.code, 'REVIEW_STALE');
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.length, 0);
    const review2 = controller.review({ mode: f.ctx.mode, proposalId: first.id });
    assert.equal(review2.data.proposal.revision, 2);
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: first.id, reviewId: review2.data.reviewId });
    assert.equal(executed.ok, true, JSON.stringify(executed));
    const todos = f.app.trusted.read({ semesterId: f.semester.id }).data.todos;
    assert.equal(todos.length, 1);
    assert.equal(todos[0].title, 'r2 target');
  } finally { f.app.close(); }
});
test('revocation, reauthorization and entity revision changes invalidate old approvals without writing', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('scope target')]);
    const { controller } = makeController(f);
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    assert.equal(review.data.reviewable, true);
    f.broker.revoke({ mode: f.ctx.mode, sessionId: f.ctx.sessionId });
    const revoked = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.ok(['PERMISSION_DENIED', 'AUTHORIZATION_STALE'].includes(revoked.error.code), JSON.stringify(revoked));
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.length, 0);
    await authorize(f);
    const reauthorized = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(reauthorized.error.code, 'REVIEW_STALE');
    const secondReview = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    const state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
      changes: [todo('external revision')] }).ok, true);
    const stale = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: secondReview.data.reviewId });
    assert.equal(stale.error.code, 'REVIEW_STALE');
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.length, 1);
  } finally { f.app.close(); }
});
test('active semester switch invalidates review and native cancel writes nothing', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('semester target')]);
    const cancel = makeController(f, { choice: 0 });
    const review = cancel.controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    assert.equal(review.data.reviewable, true);
    const canceled = cancel.controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(canceled.error.code, 'REVIEW_CANCELLED');
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.length, 0);
    const other = f.app.trusted.semesters.create({ name: 'Other term', firstWeekMonday: '2026-02-02' }).data;
    const switched = cancel.controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.ok(['REVIEW_STALE', 'SEMESTER_CHANGED'].includes(switched.error.code), JSON.stringify(switched));
    f.app.trusted.semesters.switch({ semesterId: f.semester.id });
    const retry = cancel.controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(retry.error.code, 'REVIEW_STALE');
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.length, 0);
    assert.ok(other.id);
  } finally { f.app.close(); }
});
test('revoked grant still reconciles a completed execution and human undo stays available', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('receipt after revoke')]);
    const { controller } = makeController(f);
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(executed.ok, true);
    const revision = f.app.trusted.read({ semesterId: f.semester.id }).data.revision;
    f.broker.revoke({ mode: f.ctx.mode, sessionId: f.ctx.sessionId });
    const reconciled = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(reconciled.ok, true);
    assert.equal(reconciled.data.alreadyExecuted, true);
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, revision);
    const preview = controller.undoPreview({ mode: f.ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    const undone = controller.undo({ mode: f.ctx.mode, executionId: executed.data.execution.executionId, undoId: preview.data.undoId });
    assert.equal(undone.ok, true, JSON.stringify(undone));
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.some(item => item.title === 'receipt after revoke'), false);
  } finally { f.app.close(); }
});
test('native confirmation callback switching semester invalidates approval without writing', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('switch during native')]);
    const other = f.app.trusted.semesters.create({ name: 'Native other term', firstWeekMonday: '2026-02-02' }).data;
    f.app.trusted.semesters.switch({ semesterId: f.semester.id });
    const { controller } = makeController(f, { choice: () => {
      f.app.trusted.semesters.switch({ semesterId: other.id });
      return 1;
    } });
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    assert.equal(review.data.reviewable, true);
    const result = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.ok(['REVIEW_STALE', 'SEMESTER_CHANGED'].includes(result.error.code), JSON.stringify(result));
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.length, 0);
  } finally { f.app.close(); }
});
test('proposal source from another mode cannot be approved or reviewed as the current mode', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const source = { mode: 'real-chat', hostId: f.ctx.hostId, generation: 1, serviceEpoch: 0 };
    const agent = f.app.createAgent({ sessionId: f.ctx.sessionId, semesterIds: [f.semester.id], source });
    const proposal = agent.propose({ semesterId: f.semester.id, changes: [todo('foreign mode proposal')] });
    assert.equal(proposal.ok, true, JSON.stringify(proposal));
    const { controller } = makeController(f);
    const reviewed = controller.review({ mode: f.ctx.mode, proposalId: proposal.data.id });
    assert.equal(reviewed.ok, false);
    assert.equal(reviewed.error.code, 'PERMISSION_DENIED');
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.length, 0);
  } finally { f.app.close(); }
});
test('a manual execution cannot occupy a proposal receipt key and swallow its review', async () => {
  const f = makeFixture();
  const db = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('receipt identity target')]);
    const { controller } = makeController(f);
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    assert.equal(review.data.reviewable, true);
    const key = `p5-ui:${review.data.proposal.id}:r${review.data.proposal.revision}:${review.data.proposal.contentHash}`;
    const before = f.app.trusted.read({ semesterId: f.semester.id }).data;
    const now = new Date().toISOString(), executionId = randomUUID();
    db.prepare(`INSERT INTO executions
      (id,proposal_id,semester_id,idempotency_key,request_hash,status,started_at,finished_at,result_json,changes_json)
      VALUES(?,?,?,?,?,'applied',?,?,?,?)`).run(executionId, null, f.semester.id, key, 'manual-claim', now, now, '{}', '[]');
    const attempt = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(attempt.ok, false);
    assert.equal(attempt.error.code, 'EXECUTION_CONFLICT');
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, before.revision);
    assert.equal(f.app.trusted.getProposal({ id: proposal.id }).data.status, 'pending');
    assert.equal(f.app.trusted.proposalSource({ id: proposal.id }).data.source.origin.mode, 'synthetic-validation');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM approvals').get().n, 0);
    // Removing the unrelated claim proves the failed attempt did not consume the
    // review nonce; the same reviewed proposal can now execute once.
    db.prepare('DELETE FROM executions WHERE id=?').run(executionId);
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(executed.ok, true, JSON.stringify(executed));
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, before.revision + 1);
  } finally { db.close(); f.app.close(); }
});
test('source-bearing agents cannot read or revise foreign mode/host proposals with the same Session string', async () => {
  const f = makeFixture();
  try {
    const sessionId = 'session-' + randomUUID();
    const source = { mode: 'synthetic-validation', hostId: 'host-source-a', generation: 1, serviceEpoch: 0 };
    const owner = f.app.createAgent({ sessionId, semesterIds: [f.semester.id], source });
    const proposal = owner.propose({ semesterId: f.semester.id, changes: [todo('source isolation target')] });
    assert.equal(proposal.ok, true, JSON.stringify(proposal));
    const beforeSource = f.app.trusted.proposalSource({ id: proposal.data.id }).data.source;
    assert.equal(owner.listProposals().data.length, 1);
    for (const foreign of [
      { mode: 'real-chat', hostId: 'host-source-a', generation: 1, serviceEpoch: 0 },
      { mode: 'synthetic-validation', hostId: 'host-source-b', generation: 1, serviceEpoch: 0 },
    ]) {
      const agent = f.app.createAgent({ sessionId, semesterIds: [f.semester.id], source: foreign });
      assert.equal(agent.getProposal({ id: proposal.data.id }).error.code, 'PERMISSION_DENIED');
      assert.equal(agent.revise({ id: proposal.data.id, expectedRevision: 1, changes: [todo('foreign revise')] }).error.code, 'PERMISSION_DENIED');
      assert.equal(agent.listProposals().data.length, 0);
    }
    const after = f.app.trusted.getProposal({ id: proposal.data.id }).data;
    assert.equal(after.revision, 1);
    assert.equal(after.contentHash, proposal.data.contentHash);
    assert.deepEqual(f.app.trusted.proposalSource({ id: proposal.data.id }).data.source, beforeSource);
    assert.equal(owner.getProposal({ id: proposal.data.id }).ok, true);
    assert.equal(owner.listProposals().data.length, 1);
  } finally { f.app.close(); }
});
test('revising a legacy source-less proposal never fabricates an origin', async () => {
  const f = makeFixture();
  try {
    const sessionId = 'session-' + randomUUID();
    const legacy = f.app.createAgent({ sessionId, semesterIds: [f.semester.id] });
    const proposal = legacy.propose({ semesterId: f.semester.id, changes: [todo('legacy source target')] });
    assert.equal(proposal.ok, true);
    assert.equal(f.app.trusted.proposalSource({ id: proposal.data.id }).data.source, null);
    assert.equal(f.app.trusted.approve(binding(proposal.data)).ok, true);
    const revised = legacy.revise({ id: proposal.data.id, expectedRevision: 1, changes: [todo('legacy source revised')] });
    assert.equal(revised.ok, true, JSON.stringify(revised));
    assert.equal(revised.data.revision, 2);
    assert.equal(f.app.trusted.proposalSource({ id: proposal.data.id }).data.source, null);
    const failed = f.app.trusted.approveWithSource({ id: proposal.data.id, revision: 2,
      contentHash: revised.data.contentHash, approval: { id: randomUUID(), reviewDigest: 'sha256:' + 'a'.repeat(64),
        reviewVersion: 1, approvalSource: 'test-native', mode: 'synthetic-validation', hostId: 'host-legacy',
        sessionId, semesterId: f.semester.id, grantGeneration: 1, serviceEpoch: 0 } });
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'PROPOSAL_SOURCE_UNKNOWN');
    const db = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM proposal_sources WHERE proposal_id=?').get(proposal.data.id).n, 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM approvals WHERE proposal_id=?').get(proposal.data.id).n, 0);
    } finally { db.close(); }
    assert.equal(f.app.trusted.getProposal({ id: proposal.data.id }).data.status, 'pending');
  } finally { f.app.close(); }
});
test('superseded approval ids never execute and a withdraw marks the old unused row', async () => {
  const f = makeFixture();
  const db = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('approval supersede target')]);
    const base = { id: proposal.id, revision: 1, contentHash: proposal.canonicalContentHash };
    const meta = id => ({ id, reviewDigest: 'sha256:' + 'b'.repeat(64), reviewVersion: 1,
      approvalSource: 'test-native', mode: 'synthetic-validation', hostId: f.ctx.hostId,
      sessionId: f.ctx.sessionId, semesterId: f.semester.id, grantGeneration: 1, serviceEpoch: 0 });
    const a1 = randomUUID(), a2 = randomUUID();
    assert.equal(f.app.trusted.approveWithSource({ ...base, approval: meta(a1) }).ok, true);
    assert.equal(f.app.trusted.approveWithSource({ ...base, approval: meta(a2) }).ok, true);
    const beforeRevision = f.app.trusted.read({ semesterId: f.semester.id }).data.revision;
    const old = f.app.trusted.execute({ ...base, idempotencyKey: 'superseded-a1', approvalId: a1 });
    assert.equal(old.ok, false);
    assert.equal(old.error.code, 'CONFLICT');
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, beforeRevision);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM executions').get().n, 0);
    assert.equal(db.prepare('SELECT execution_id FROM approvals WHERE id=?').get(a1).execution_id, 'superseded');
    const current = f.app.trusted.execute({ ...base, idempotencyKey: 'superseded-a2', approvalId: a2 });
    assert.equal(current.ok, true, JSON.stringify(current));
    const repeat = f.app.trusted.execute({ ...base, idempotencyKey: 'superseded-a2', approvalId: a2 });
    assert.equal(repeat.ok, true);
    assert.equal(repeat.data.executionId, current.data.executionId);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM executions WHERE proposal_id=?').get(proposal.id).n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='execute' AND target_type='execution' AND target_id=?").get(current.data.executionId).n, 1);
    await authorize(f);
    const second = await propose(f, [todo('approval withdraw target')]);
    const base2 = { id: second.id, revision: 1, contentHash: second.canonicalContentHash };
    const a3 = randomUUID();
    assert.equal(f.app.trusted.approveWithSource({ ...base2, approval: meta(a3) }).ok, true);
    assert.equal(f.app.trusted.withdraw(base2).ok, true);
    assert.equal(db.prepare('SELECT execution_id FROM approvals WHERE id=?').get(a3).execution_id, 'superseded');
    const withdrawn = f.app.trusted.execute({ ...base2, idempotencyKey: 'withdrawn-a3', approvalId: a3 });
    assert.equal(withdrawn.ok, false);
    assert.equal(withdrawn.error.code, 'PERMISSION_DENIED');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM executions WHERE proposal_id=?').get(second.id).n, 0);
  } finally { db.close(); f.app.close(); }
});
test('native callback Session change rejects without approval or execution rows', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('native session target')]);
    const context = { ...f.ctx };
    const { controller } = makeController(f, { context, choice: () => {
      context.sessionId = 'session-' + randomUUID();
      return 1;
    } });
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    assert.equal(review.data.reviewable, true);
    const before = f.app.trusted.read({ semesterId: f.semester.id }).data;
    const result = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.ok(['PERMISSION_DENIED', 'AUTHORIZATION_STALE'].includes(result.error.code), JSON.stringify(result));
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, before.revision);
    assert.equal(f.app.trusted.getProposal({ id: proposal.id }).data.status, 'pending');
    const db = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM approvals').get().n, 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM executions').get().n, 0);
    } finally { db.close(); }
  } finally { f.app.close(); }
});
test('native callback model scope change rejects without approval or execution rows', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('native scope target')]);
    const { controller } = makeController(f, { choice: () => { f.setScope('changed-model-scope'); return 1; } });
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    assert.equal(review.data.reviewable, true);
    const before = f.app.trusted.read({ semesterId: f.semester.id }).data;
    const result = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(result.error.code, 'MODEL_CONFIG_CHANGED');
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, before.revision);
    assert.equal(f.app.trusted.getProposal({ id: proposal.id }).data.status, 'pending');
    const db = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM approvals').get().n, 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM executions').get().n, 0);
    } finally { db.close(); }
  } finally { f.app.close(); }
});
test('same source reconnect with a new epoch and no grant only reads the durable receipt', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('offline receipt target')]);
    let context = { ...f.ctx };
    const { controller } = makeController(f, { getContext: () => context });
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(executed.ok, true);
    const db = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    let counts;
    try {
      counts = { executions: db.prepare('SELECT COUNT(*) AS n FROM executions').get().n,
        approvals: db.prepare('SELECT COUNT(*) AS n FROM approvals').get().n,
        audit: db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n,
        revision: f.app.trusted.read({ semesterId: f.semester.id }).data.revision };
    } finally { db.close(); }
    const historyCount = controller.history({ mode: f.ctx.mode }).data.proposals.length;
    context = null;
    const disconnected = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(disconnected.error.code, 'DISCONNECTED');
    const disconnectedDb = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try {
      assert.equal(disconnectedDb.prepare('SELECT COUNT(*) AS n FROM executions').get().n, counts.executions);
      assert.equal(disconnectedDb.prepare('SELECT COUNT(*) AS n FROM approvals').get().n, counts.approvals);
      assert.equal(disconnectedDb.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, counts.audit);
      assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, counts.revision);
    } finally { disconnectedDb.close(); }
    f.broker.revoke({ mode: f.ctx.mode, sessionId: f.ctx.sessionId });
    context = { ...f.ctx, serviceEpoch: 1 };
    const reconciled = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(reconciled.ok, true, JSON.stringify(reconciled));
    assert.equal(reconciled.data.alreadyExecuted, true);
    assert.equal(reconciled.data.execution.id, executed.data.execution.executionId);
    assert.equal(controller.history({ mode: f.ctx.mode }).data.proposals.length, historyCount);
    const after = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try {
      assert.equal(after.prepare('SELECT COUNT(*) AS n FROM executions').get().n, counts.executions);
      assert.equal(after.prepare('SELECT COUNT(*) AS n FROM approvals').get().n, counts.approvals);
      assert.equal(after.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, counts.audit);
      assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, counts.revision);
    } finally { after.close(); }
    const history = controller.history({ mode: f.ctx.mode });
    assert.equal(history.ok, true);
    assert.ok(history.data.proposals.some(item => item.id === proposal.id
      && item.execution?.id === executed.data.execution.executionId));
    const originalUndo = controller.undoPreview({ mode: f.ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(originalUndo.ok, true);
    context.hostId = 'host-replaced-owner';
    context.serviceEpoch = 2;
    const foreignReceipt = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(foreignReceipt.ok, false);
    assert.equal(foreignReceipt.error.code, 'PROPOSAL_SOURCE_STALE');
    assert.equal(foreignReceipt.data, undefined);
    const foreignHistory = controller.history({ mode: f.ctx.mode });
    assert.equal(foreignHistory.ok, true);
    assert.equal(foreignHistory.data.proposals.some(item => item.id === proposal.id), false);
    const foreignUndo = controller.undoPreview({ mode: f.ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(foreignUndo.error.code, 'PROPOSAL_SOURCE_STALE');
    const foreignOriginalUndo = controller.undo({ mode: f.ctx.mode, executionId: executed.data.execution.executionId,
      undoId: originalUndo.data.undoId });
    assert.equal(foreignOriginalUndo.error.code, 'PROPOSAL_SOURCE_STALE');
    const finalDb = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try {
      assert.equal(finalDb.prepare('SELECT COUNT(*) AS n FROM executions').get().n, counts.executions);
      assert.equal(finalDb.prepare('SELECT COUNT(*) AS n FROM approvals').get().n, counts.approvals);
      assert.equal(finalDb.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, counts.audit);
    } finally { finalDb.close(); }
    context.hostId = 'host-approval';
    const restoredReceipt = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(restoredReceipt.ok, true);
    assert.equal(restoredReceipt.data.alreadyExecuted, true);
    assert.equal(restoredReceipt.data.execution.id, executed.data.execution.executionId);
    const restoredHistory = controller.history({ mode: f.ctx.mode });
    assert.ok(restoredHistory.data.proposals.some(item => item.id === proposal.id));
    const restoredUndo = controller.undoPreview({ mode: f.ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(restoredUndo.ok, true);
    const restoreDb = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try {
      assert.equal(restoreDb.prepare('SELECT COUNT(*) AS n FROM executions').get().n, counts.executions);
      assert.equal(restoreDb.prepare('SELECT COUNT(*) AS n FROM approvals').get().n, counts.approvals);
      assert.equal(restoreDb.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, counts.audit);
    } finally { restoreDb.close(); }
  } finally { f.app.close(); }
});
test('undo preview reports exact conflicts and never overwrites later user edits', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('undo conflict target')]);
    const { controller } = makeController(f);
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(executed.ok, true);
    const state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    const item = state.todos.find(todo => todo.title === 'undo conflict target');
    const todoId = item.id;
    assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
      changes: [{ entityType: 'todo', entityId: todoId, op: 'update', baseVersion: item.version, after: { title: '用户后续修改' } }] }).ok, true);
    const preview = controller.undoPreview({ mode: f.ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(preview.ok, true);
    assert.equal(preview.data.preview.undoable, false);
    assert.equal(preview.data.undoId, null);
    assert.equal(preview.data.preview.conflicts.length, 1);
    assert.equal(preview.data.preview.conflicts[0].reason, 'CHANGED_AFTER_EXECUTION');
    const direct = f.app.trusted.undo({ executionId: executed.data.execution.executionId });
    assert.equal(direct.error.code, 'CONFLICT');
    const after = f.app.trusted.read({ semesterId: f.semester.id }).data;
    assert.equal(after.todos.find(todo => todo.id === todoId).title, '用户后续修改');
    assert.equal(f.app.trusted.getProposal({ id: proposal.id }).data.status, 'undo_conflict');
    assert.ok(audit(f, 'undo_conflict').length >= 1);
  } finally { f.app.close(); }
});
test('undo preview refuses a new relation that would be left dangling', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('new relation target')]);
    const { controller } = makeController(f);
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(executed.ok, true);
    const state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    const item = state.todos.find(todo => todo.title === 'new relation target');
    assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
      changes: [{ entityType: 'schedule', op: 'create', after: { todoId: item.id, date: '2026-09-07', startPeriod: 8, endPeriod: 9 } }] }).ok, true);
    const preview = controller.undoPreview({ mode: f.ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(preview.ok, true);
    assert.equal(preview.data.preview.undoable, false);
    assert.equal(preview.data.undoId, null);
    assert.ok(preview.data.preview.conflicts.length >= 1);
    const direct = f.app.trusted.undo({ executionId: executed.data.execution.executionId });
    assert.equal(direct.error.code, 'CONFLICT');
    assert.ok(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.some(todo => todo.id === item.id));
  } finally { f.app.close(); }
});
test('unrelated business revision does not block a trusted undo and user edits survive', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('undo target')]);
    const { controller } = makeController(f);
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(executed.ok, true);
    const state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
      changes: [todo('unrelated later edit')] }).ok, true);
    const preview = controller.undoPreview({ mode: f.ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(preview.ok, true);
    assert.equal(preview.data.preview.undoable, true);
    const undone = controller.undo({ mode: f.ctx.mode, executionId: executed.data.execution.executionId, undoId: preview.data.undoId });
    assert.equal(undone.ok, true, JSON.stringify(undone));
    const after = f.app.trusted.read({ semesterId: f.semester.id }).data;
    assert.equal(after.todos.some(item => item.title === 'undo target'), false);
    assert.ok(after.todos.some(item => item.title === 'unrelated later edit'));
    assert.ok(audit(f, 'undo').length >= 1);
  } finally { f.app.close(); }
});
test('history and undo are scoped to the current Session and authorized semester', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('own target')]);
    const { controller } = makeController(f);
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(executed.ok, true);
    const otherSession = 'session-' + randomUUID();
    const otherProposal = f.app.createAgent({ sessionId: otherSession, semesterIds: [f.semester.id] }).propose({
      semesterId: f.semester.id, changes: [todo('other session target')] });
    assert.equal(otherProposal.ok, true);
    const other = otherProposal.data;
    assert.equal(f.app.trusted.approve(binding(other)).ok, true);
    const otherExecution = f.app.trusted.execute({ ...binding(other), idempotencyKey: randomUUID() }).data;
    const history = controller.history({ mode: f.ctx.mode });
    assert.equal(history.ok, true);
    assert.equal(history.data.proposals.some(item => item.id === other.id), false);
    assert.equal(history.data.proposals.some(item => item.id === proposal.id), true);
    const denied = controller.undoPreview({ mode: f.ctx.mode, executionId: otherExecution.executionId });
    assert.ok(['PERMISSION_DENIED', 'PROPOSAL_SOURCE_UNKNOWN'].includes(denied.error.code), JSON.stringify(denied));
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.length, 2);
  } finally { f.app.close(); }
});
test('existing course and schedule occupancy is shown and respected by review', async () => {
  const f = makeFixture();
  try {
    let state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    assert.equal(f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
      changes: [{ entityType: 'course', op: 'create', after: { name: '占用课程', day: 0, startPeriod: 3, endPeriod: 4, startWeek: 1, endWeek: 18 } }] }).ok, true);
    state = f.app.trusted.read({ semesterId: f.semester.id }).data;
    const existingTodoId = randomUUID();
    const existing = f.app.trusted.mutate({ semesterId: f.semester.id, expectedRevision: state.revision, idempotencyKey: randomUUID(),
      changes: [{ entityType: 'todo', entityId: existingTodoId, op: 'create', after: { title: '占用待办' } },
        { entityType: 'schedule', op: 'create', after: { todoId: existingTodoId, date: '2026-09-07', startPeriod: 6, endPeriod: 6 } }] });
    assert.equal(existing.ok, true, JSON.stringify(existing));
    await authorize(f);
    const conflict = await f.broker.execute({ ...f.ctx, callId: 'call-' + randomUUID() }, 'time_propose_changes',
      { semesterId: f.semester.id, changes: [{ entityType: 'schedule', op: 'create',
        after: { todoId: existingTodoId, date: '2026-09-07', startPeriod: 3, endPeriod: 3 } }] });
    assert.equal(conflict.error.code, 'CONFLICT');
    const free = await propose(f, [{ entityType: 'schedule', op: 'create',
      after: { todoId: existingTodoId, date: '2026-09-07', startPeriod: 8, endPeriod: 9 } }]);
    const { controller } = makeController(f);
    const reviewed = controller.review({ mode: f.ctx.mode, proposalId: free.id });
    assert.equal(reviewed.data.reviewable, true);
    assert.equal(reviewed.data.proposal.dryRun.ok, true);
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: free.id, reviewId: reviewed.data.reviewId });
    assert.equal(executed.ok, true);
    const after = f.app.trusted.read({ semesterId: f.semester.id }).data;
    assert.ok(after.courses.some(course => course.name === '占用课程'));
    assert.ok(after.schedules.some(item => item.todoId === existingTodoId && item.startPeriod === 8));
  } finally { f.app.close(); }
});
test('actual official synthetic tool call reaches human review and execution', { timeout: 90000 }, async () => {
  const f = makeFixture();
  let host, conversation;
  try {
    host = await startOwnedHost({ root: path.join(f.dir, 'host'), mode: 'synthetic-validation', tools: f.broker.definitions,
      toolExecutor: ctx => f.broker.execute(ctx, ctx.name, ctx.input) });
    conversation = createControlledConversation({ host, journal: createRequestJournal(path.join(f.dir, 'host', 'requests')) });
    assert.equal((await conversation.open(host.sessions[0])).ok, true);
    const toolContext = { mode: 'synthetic-validation', hostId: host.id, sessionId: host.sessions[0], serviceEpoch: 0 };
    const authorized = await f.broker.authorize({ ...toolContext, semesterId: f.semester.id, serviceEpoch: 0,
      from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    assert.equal(authorized.granted, true, JSON.stringify(authorized));
    const args = JSON.stringify({ semesterId: f.semester.id,
      changes: [{ entityType: 'todo', op: 'create', after: { title: 'official tool approval' } }] });
    assert.equal((await conversation.send({ requestId: randomUUID(), text: `[tool:time_propose_changes]${args}` })).ok, true);
    await wait(() => ['completed', 'failed', 'aborted', 'unknown'].includes(conversation.snapshot().run) && conversation.snapshot().canSend);
    assert.equal(conversation.snapshot().run, 'completed');
    assert.equal((await host.diagnostics()).toolBodies, 1);
    assert.equal(TOOL_SPECS.some(item => /approve|execute|undo/.test(item.name)), false);
    const listed = await f.broker.proposals({ mode: toolContext.mode, sessionId: toolContext.sessionId });
    assert.equal(listed.proposals.length, 1);
    const proposal = listed.proposals[0];
    const controller = createApprovalController({ getTime: () => ({ approval: {
      review: input => f.app.trusted.reviewProposal(input), approve: input => f.app.trusted.approve(input),
      approveWithSource: input => f.app.trusted.approveWithSource(input),
      proposalSource: input => f.app.trusted.proposalSource(input), read: input => f.app.trusted.read(input),
      execute: input => f.app.trusted.execute(input), withdraw: input => f.app.trusted.withdraw(input),
      sessionProposals: input => f.app.trusted.sessionProposals(input), execution: input => f.app.trusted.execution(input),
      executionByKey: input => f.app.trusted.executionByKey(input), undoPreview: input => f.app.trusted.undoPreview(input),
      undo: input => f.app.trusted.undo(input) } }),
      getBroker: () => f.broker, getContext: () => ({ mode: 'synthetic-validation', hostId: host.id,
        sessionId: host.sessions[0], serviceEpoch: 0 }),
      getActiveSemester: () => f.semester.id,
      dialog: { showMessageBoxSync: () => 1 } });
    const reviewed = controller.review({ mode: 'synthetic-validation', proposalId: proposal.id });
    assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
    assert.equal(reviewed.data.proposal.changes[0].after.title, 'official tool approval');
    const executed = controller.execute({ mode: 'synthetic-validation', proposalId: proposal.id, reviewId: reviewed.data.reviewId });
    assert.equal(executed.ok, true, JSON.stringify(executed));
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.some(item => item.title === 'official tool approval'), true);
  } finally {
    await conversation?.dispose?.();
    await host?.close({ force: true }).catch(() => {});
    f.app.close();
  }
});
test('approved proposal can be withdrawn only through the trusted human action and then revised', async () => {
  const f = makeFixture();
  try {
    await authorize(f);
    const proposal = await propose(f, [todo('approved then withdrawn')]);
    const { controller } = makeController(f);
    const review = controller.review({ mode: f.ctx.mode, proposalId: proposal.id });
    assert.equal(f.app.trusted.approve({ ...binding(proposal), contentHash: proposal.canonicalContentHash }).ok, true);
    const before = f.app.trusted.read({ semesterId: f.semester.id }).data;
    const withdrawn = controller.withdraw({ mode: f.ctx.mode, proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
    assert.equal(f.app.trusted.getProposal({ id: proposal.id }).data.status, 'pending');
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.revision, before.revision);
    const revised = await f.broker.execute({ ...f.ctx, callId: 'call-' + randomUUID() }, 'time_revise_proposal',
      { id: proposal.id, expectedRevision: 1, changes: [todo('revised after withdrawal')] });
    assert.equal(revised.revision, 2);
    assert.ok(audit(f, 'withdraw_approval').length >= 1);
  } finally { f.app.close(); }
});
test('official service close revokes approval scope and stale review cannot execute', { timeout: 30000 }, async () => {
  const f = makeFixture();
  let service, host;
  try {
    service = createOwnedConversationService({ root: path.join(f.dir, 'service'), startHost: async options => {
      host = await startOwnedHost(options); return host;
    }, toolBroker: f.broker });
    assert.equal((await service.connect({ mode: 'synthetic-validation' })).ok, true);
    const snapshot = service.snapshot();
    const ctx = { mode: 'synthetic-validation', hostId: snapshot.hostId, sessionId: snapshot.sessions[0] };
    assert.equal((await f.broker.authorize({ ...ctx, semesterId: f.semester.id, serviceEpoch: snapshot.recoveryEpoch,
      from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' })).granted, true);
    const proposal = await f.broker.execute({ ...ctx, callId: 'call-' + randomUUID() }, 'time_propose_changes',
      { semesterId: f.semester.id, changes: [todo('service close target')] });
    const controller = createApprovalController({ getTime: () => ({ approval: {
      review: input => f.app.trusted.reviewProposal(input), approve: input => f.app.trusted.approve(input),
      approveWithSource: input => f.app.trusted.approveWithSource(input),
      proposalSource: input => f.app.trusted.proposalSource(input), read: input => f.app.trusted.read(input),
      execute: input => f.app.trusted.execute(input), sessionProposals: input => f.app.trusted.sessionProposals(input),
      execution: input => f.app.trusted.execution(input), executionByKey: input => f.app.trusted.executionByKey(input),
      undoPreview: input => f.app.trusted.undoPreview(input), undo: input => f.app.trusted.undo(input) } }),
      getBroker: () => f.broker, getContext: () => ({ mode: 'synthetic-validation', hostId: snapshot.hostId,
        sessionId: snapshot.sessions[0], serviceEpoch: snapshot.recoveryEpoch }),
      getActiveSemester: () => f.semester.id, dialog: { showMessageBoxSync: () => 1 } });
    const review = controller.review({ mode: 'synthetic-validation', proposalId: proposal.id });
    assert.equal(review.data.reviewable, true);
    await service.close();
    await wait(() => service.snapshot().phase === 'disconnected');
    const denied = controller.execute({ mode: 'synthetic-validation', proposalId: proposal.id, reviewId: review.data.reviewId });
    assert.equal(denied.ok, false);
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.length, 0);
  } finally { await service?.close().catch(() => {}); f.app.close(); }
});