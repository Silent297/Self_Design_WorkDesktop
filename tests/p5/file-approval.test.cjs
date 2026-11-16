const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID, createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createTimeWorkbench } = require('../../src/main/time/workbench.cjs');
const { createNotes } = require('../../src/main/files/notes.cjs');
const { createBusinessTools } = require('../../src/main/agent/business-tools.cjs');
const { createApprovalController } = require('../../src/main/agent/approval-controller.cjs');
const { createDesktopNotes } = require('../../src/main/files/desktop-notes.cjs');
const { startOwnedHost } = require('../../src/main/agent/owned-host.cjs');
const { createControlledConversation } = require('../../src/main/agent/controlled-conversation.cjs');
const { createRequestJournal } = require('../../src/main/agent/request-journal.cjs');
const { spawnSync } = require('node:child_process');

const digest = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
function fixture({ fault = () => {}, desktop = false } = {}) {
  const dir = path.resolve('_work/p5/file-approval', randomUUID());
  const root = path.join(dir, 'vault'), privateRoot = path.join(dir, 'private');
  fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(privateRoot, { recursive: true });
  const initial = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('# 初始\r\nold\r\n')]);
  fs.writeFileSync(path.join(root, 'selected.md'), initial);
  const app = createTimeWorkbench({ filename: path.join(dir, 'time.sqlite'), files: { root, privateRoot }, fault });
  const semester = app.trusted.semesters.create({ name: 'File term', firstWeekMonday: '2026-09-07' }).data;
  const sessionId = 'session-' + randomUUID(), host = { id: 'host-file' };
  let notesAdapter = null, notesService = null;
  if (desktop) {
    const desktopNotes = createDesktopNotes({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [root] }) },
      parent: null, privateDirectory: path.join(dir, 'desktop-private'), fault });
    notesAdapter = desktopNotes.adapter;
  } else notesService = createNotes({ root, privateRoot });
  let scope = 'synthetic';
  const broker = createBusinessTools({ receiptDirectory: path.join(dir, 'receipts'), getServiceEpoch: () => 0,
    getTime: () => ({ state: input => app.trusted.read(input), createAgent: input => app.createAgent(input) }),
    getNotes: () => notesAdapter || notesService, getScope: () => scope });
  const ctx = { mode: 'synthetic-validation', hostId: host.id, sessionId, serviceEpoch: 0 };
  const controllerFor = ({ context = null, choice = 1, onDialog = null } = {}) => {
    const time = { approval: {
      review: input => app.trusted.reviewProposal(input), approve: input => app.trusted.approve(input),
      approveWithSource: input => app.trusted.approveWithSource(input), proposalSource: input => app.trusted.proposalSource(input),
      read: input => app.trusted.read(input), execute: input => app.trusted.execute(input),
      withdraw: input => app.trusted.withdraw(input), sessionProposals: input => app.trusted.sessionProposals(input),
      execution: input => app.trusted.execution(input), executionByKey: input => app.trusted.executionByKey(input),
      undoPreview: input => app.trusted.undoPreview(input), undo: input => app.trusted.undo(input),
      recoveryPreview: input => app.trusted.recoveryPreview(input), recover: input => app.trusted.recover(input),
    } };
    return createApprovalController({ getTime: () => time, getBroker: () => broker,
      getContext: () => context || ctx, getActiveSemester: () => semester.id,
      dialog: { showMessageBoxSync: (_parent, options) => { onDialog?.(options); return typeof choice === 'function' ? choice() : choice; } } });
  };
  return { dir, root, privateRoot, initial, app, semester, host, sessionId, ctx, broker, notes: notesAdapter || notesService,
    notesAdapter, desktopNotes: desktop ? notesAdapter : null, controllerFor, setScope: value => { scope = value; } };
}
async function authorize(f, notePaths = ['selected.md']) {
  const result = await f.broker.authorize({ ...f.ctx, semesterId: f.semester.id, serviceEpoch: 0,
    from: '2026-09-07', to: '2026-12-31', notePaths, modelScope: 'synthetic' });
  assert.equal(result.granted, true, JSON.stringify(result));
}
async function tool(f, name, input) {
  return f.broker.execute({ ...f.ctx, callId: 'call-' + randomUUID() }, name, input);
}
function readFile(f) { return f.notes.read('selected.md'); }

test('file tools reject foreign targets, traversal and approval-shaped fields', async () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.root, 'unselected.md'), 'secret\n');
    await authorize(f);
    assert.equal((await tool(f, 'notes_propose_changes', { files: [{ path: 'unselected.md', after: 'x' }] })).error.code, 'PERMISSION_DENIED');
    assert.ok(['PERMISSION_DENIED', 'PATH_OUTSIDE_ROOT'].includes((await tool(f, 'notes_propose_changes', { files: [{ path: '../selected.md', after: 'x' }] })).error.code));
    assert.equal((await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'x', baseHash: 'forged' }] })).error.code, 'VALIDATION_ERROR');
    assert.equal((await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'x' }], approved: true })).error.code, 'VALIDATION_ERROR');
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), f.initial);
    assert.equal(fs.readFileSync(path.join(f.root, 'unselected.md'), 'utf8'), 'secret\n');
  } finally { f.app.close(); }
});
test('large existing before plus small after is rejected before blob preparation', async () => {
  const f = fixture();
  try {
    const large = String.fromCharCode(34, 92, 13, 10).repeat(400000);
    fs.writeFileSync(path.join(f.root, 'selected.md'), large);
    await authorize(f);
    const result = await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'small\n' }] });
    assert.equal(result.error?.code, 'REVIEW_TOO_LARGE', JSON.stringify(result).slice(0,300));
    assert.equal(fs.readFileSync(path.join(f.root, 'selected.md'), 'utf8'), large);
    const db = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try { assert.equal(db.prepare('SELECT COUNT(*) AS n FROM proposals').get().n, 0);
      assert.equal(fs.readdirSync(path.join(f.privateRoot)).filter(name => name.endsWith('.blob')).length, 0); } finally { db.close(); }
  } finally { f.app.close(); }
});
test('notes proposal review executes exact bytes and undo restores BOM/CRLF', async () => {
  const f = fixture();
  try {
    await authorize(f);
    const p = await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: '# 新内容\nline\n' }] });
    assert.equal(p.error, undefined, JSON.stringify(p));
    assert.equal(p.files.length, 1);
    assert.equal(p.files[0].baseHash, digest(f.initial));
    assert.equal(p.files[0].encoding, 'utf8-bom');
    assert.equal(p.files[0].newline, 'crlf');
    assert.equal(readFile(f).sha256, digest(f.initial));
    const dialogs = [];
    const controller = f.controllerFor({ onDialog: options => dialogs.push(options) });
    const review = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    assert.equal(review.ok, true, JSON.stringify(review));
    assert.equal(review.ok,true,JSON.stringify(review)); assert.equal(review.data.reviewable, true);
    assert.equal(review.data.proposal.files.length, 1);
    assert.equal(review.data.proposal.files[0].preview.before, '# 初始\r\nold\r\n');
    assert.equal(review.data.proposal.files[0].preview.after, '# 新内容\r\nline\r\n');
    assert.equal(review.data.proposal.files[0].afterBytes, Buffer.byteLength('# 新内容\r\nline\r\n') + 3);
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(executed.ok, true, JSON.stringify(executed));
    const executeDialog = dialogs[dialogs.length - 1];
    assert.ok(executeDialog.detail.includes(p.files[0].baseHash) && executeDialog.detail.includes(p.files[0].afterHash), executeDialog.detail);
    assert.ok(executeDialog.detail.includes('笔记根 identity：') && executeDialog.detail.includes('privateRoot identity：') && executeDialog.detail.includes('noteScopeDigest：'));
    assert.equal(executeDialog.detail.includes('笔记根 identity：无'), false);
    assert.ok(executeDialog.detail.includes(`笔记根 identity：${review.data.proposal.fileScope.root}`));
    assert.ok(executeDialog.detail.includes(`privateRoot identity：${review.data.proposal.fileScope.privateRoot}`));
    assert.ok(executeDialog.detail.includes(`noteScopeDigest：${review.data.scope.noteScopeDigest}`));
    assert.ok(executeDialog.detail.includes(`${p.files[0].path} ${p.files[0].baseHash}→${p.files[0].afterHash}`));
    const after = readFile(f);
    assert.equal(after.encoding, 'utf8-bom'); assert.equal(after.newline, 'crlf');
    assert.equal(after.body, '# 新内容\r\nline\r\n');
    assert.equal(fs.readFileSync(path.join(f.root, 'selected.md')).subarray(0, 3).toString('hex'), 'efbbbf');
    const preview = controller.undoPreview({ mode: f.ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.data.preview.undoable, true);
    assert.equal(preview.data.preview.files.length, 1);
    const undone = controller.undo({ mode: f.ctx.mode, executionId: executed.data.execution.executionId, undoId: preview.data.undoId });
    assert.equal(undone.ok, true, JSON.stringify(undone));
    const undoDialog = dialogs[dialogs.length - 1];
    assert.ok(undoDialog.detail.includes('selected.md') && undoDialog.detail.includes('current') && undoDialog.detail.includes('before') && undoDialog.detail.includes('sha256:'), undoDialog.detail);
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), f.initial);
  } finally { f.app.close(); }
});
test('mixed time and two-file proposal executes, refreshes and undoes precisely', async () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.root, 'second.md'), 'second before\n');
    await authorize(f, ['selected.md', 'second.md']);
    const p = await tool(f, 'workbench_propose_mixed', { semesterId: f.semester.id,
      timeChanges: [{ entityType: 'todo', op: 'create', after: { title: 'mixed target' } }],
      files: [{ path: 'selected.md', after: 'selected after\n' }, { path: 'second.md', after: 'second after\n' }] });
    assert.equal(p.error, undefined, JSON.stringify(p));
    assert.equal(p.fileCount, 2); assert.equal(p.timeChangeCount, 1);
    const controller = f.controllerFor();
    const review = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    assert.equal(review.ok, true, JSON.stringify(review));
    assert.equal(review.ok,true,JSON.stringify(review)); assert.equal(review.data.reviewable, true);
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(executed.ok, true, JSON.stringify(executed));
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.some(todo => todo.title === 'mixed target'), true);
    assert.equal(fs.readFileSync(path.join(f.root, 'selected.md'), 'utf8').includes('selected after'), true);
    assert.equal(fs.readFileSync(path.join(f.root, 'second.md'), 'utf8'), 'second after\n');
    const preview = controller.undoPreview({ mode: f.ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.data.preview.files.length, 2);
    const undone = controller.undo({ mode: f.ctx.mode, executionId: executed.data.execution.executionId, undoId: preview.data.undoId });
    assert.equal(undone.ok, true, JSON.stringify(undone));
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.some(todo => todo.title === 'mixed target'), false);
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), f.initial);
    assert.equal(fs.readFileSync(path.join(f.root, 'second.md'), 'utf8'), 'second before\n');
  } finally { f.app.close(); }
});
test('external file edit after review is rejected before write and can be revised', async () => {
  const f = fixture();
  try {
    await authorize(f);
    const p = await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'proposed\n' }] });
    const controller = f.controllerFor();
    const review = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    assert.equal(review.ok,true,JSON.stringify(review)); assert.equal(review.data.reviewable, true);
    const external = Buffer.from('external edit\n');
    fs.writeFileSync(path.join(f.root, 'selected.md'), external);
    const before = fs.readFileSync(path.join(f.root, 'selected.md'));
    const denied = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(denied.ok, false, JSON.stringify(denied));
    assert.ok(['REVIEW_STALE', 'EXTERNAL_CHANGE'].includes(denied.error.code), JSON.stringify(denied));
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), before);
    const reread = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    assert.equal(reread.ok, true);
    assert.equal(reread.data.reviewable, false);
    assert.ok(reread.data.issues.some(issue => issue.code === 'EXTERNAL_CHANGE'));
  } finally { f.app.close(); }
});
test('official synthetic tool call creates a notes proposal without writing bytes', { timeout: 90000 }, async () => {
  const f = fixture();
  let host, conversation;
  try {
    host = await startOwnedHost({ root: path.join(f.dir, 'host'), mode: 'synthetic-validation', tools: f.broker.definitions,
      toolExecutor: ctx => f.broker.execute(ctx, ctx.name, ctx.input) });
    conversation = createControlledConversation({ host, journal: createRequestJournal(path.join(f.dir, 'host', 'requests')) });
    assert.equal((await conversation.open(host.sessions[0])).ok, true);
    const ctx = { mode: 'synthetic-validation', hostId: host.id, sessionId: host.sessions[0], serviceEpoch: 0 };
    assert.equal((await f.broker.authorize({ ...ctx, semesterId: f.semester.id, serviceEpoch: 0,
      from: '2026-09-07', to: '2026-12-31', notePaths: ['selected.md'], modelScope: 'synthetic' })).granted, true);
    const args = JSON.stringify({ files: [{ path: 'selected.md', after: 'official notes after\n' }] });
    assert.equal((await conversation.send({ requestId: randomUUID(), text: `[tool:notes_propose_changes]${args}` })).ok, true);
    const deadline = Date.now() + 20000;
    while (!(conversation.snapshot().run === 'completed' && conversation.snapshot().canSend)) {
      if (Date.now() > deadline) throw Error('official notes tool deadline');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal((await host.diagnostics()).toolBodies, 1);
    const listed = await f.broker.proposals({ mode: ctx.mode, sessionId: ctx.sessionId });
    assert.equal(listed.proposals.length, 1);
    assert.equal(listed.proposals[0].files[0].path, 'selected.md');
    assert.equal(listed.proposals[0].files[0].afterHash.startsWith('sha256:'), true);
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), f.initial);
  } finally {
    await conversation?.dispose?.();
    await host?.close({ force: true }).catch(() => {});
    f.app.close();
  }
});
test('hard-kill after first file is recognized on reopen and human recovery compensates', async () => {
  const dir = path.resolve('_work/p5/file-approval', randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  const child = spawnSync(process.execPath, [path.join(__dirname, 'file-kill-child.cjs'), dir],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ok(child.signal === 'SIGKILL' || child.status === 1, JSON.stringify({ status: child.status, signal: child.signal, stderr: child.stderr }));
  assert.equal(fs.existsSync(path.join(dir, 'killed.marker')), true);
  const app = createTimeWorkbench({ filename: path.join(dir, 'time.sqlite'), files: {
    root: path.join(dir, 'vault'), privateRoot: path.join(dir, 'private') } });
  try {
    assert.equal(fs.readFileSync(path.join(dir, 'vault', 'a.md'), 'utf8'), 'a after\n');
    assert.equal(fs.readFileSync(path.join(dir, 'vault', 'b.md'), 'utf8'), 'b before\n');
    const pending = app.trusted.recovery();
    assert.equal(pending.ok, true); assert.equal(pending.data.length, 1);
    const executionId = pending.data[0].executionId;
    const execution = app.trusted.execution({ executionId }).data;
    assert.notEqual(execution.status, 'applied');
    assert.ok(execution.approvalId);
    assert.equal(execution.approval.id, execution.approvalId);
    assert.equal(execution.approval.executionId, execution.id);
    assert.equal(execution.proposal.source.origin.mode, 'synthetic-validation');
    const stageDb = new DatabaseSync(path.join(dir, 'time.sqlite'));
    try {
      assert.equal(stageDb.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='file_intent' AND target_id=?").get(executionId).n, 1);
      const journal = stageDb.prepare("SELECT status,direction FROM file_operations WHERE execution_id=?").get(executionId);
      assert.ok(journal); assert.equal(journal.status, 'active');
      assert.equal(stageDb.prepare("SELECT COUNT(*) AS n FROM file_operations WHERE execution_id=?").get(executionId).n, 1);
    } finally { stageDb.close(); }
    const dialogs = [];
    const controller = createApprovalController({ getTime: () => ({ approval: {
      review: input => app.trusted.reviewProposal(input), approve: input => app.trusted.approve(input),
      approveWithSource: input => app.trusted.approveWithSource(input), proposalSource: input => app.trusted.proposalSource(input),
      read: input => app.trusted.read(input), execute: input => app.trusted.execute(input),
      withdraw: input => app.trusted.withdraw(input), sessionProposals: input => app.trusted.sessionProposals(input),
      execution: input => app.trusted.execution(input), executionByKey: input => app.trusted.executionByKey(input),
      undoPreview: input => app.trusted.undoPreview(input), undo: input => app.trusted.undo(input),
      recoveryPreview: input => app.trusted.recoveryPreview(input), recover: input => app.trusted.recover(input) } }),
      getBroker: () => null, getContext: () => ({ mode: 'synthetic-validation', hostId: 'host-kill',
        sessionId: execution.proposal.sessionId, serviceEpoch: 0 }),
      getActiveSemester: () => app.trusted.semesters.list().data[0].id,
      dialog: { showMessageBoxSync: (_parent, options) => { dialogs.push(options); return 1; } } });
    const preview = controller.recoveryPreview({ mode: 'synthetic-validation', executionId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.data.preview.files.length, 2);
    const recovered = controller.recover({ mode: 'synthetic-validation', executionId, recoveryId: preview.data.recoveryId });
    assert.equal(recovered.ok, true, JSON.stringify(recovered));
    const recoveryDialog = dialogs[dialogs.length - 1];
    for (const file of preview.data.preview.files) {
      assert.ok(recoveryDialog.detail.includes(`${file.path} ${file.state} before ${file.beforeHash.slice(0, 16)} / after ${file.afterHash.slice(0, 16)}`), recoveryDialog.detail);
    }
    assert.ok(recoveryDialog.detail.includes(`根 identity：${preview.data.preview.roots.root}`));
    assert.ok(recoveryDialog.detail.includes(`privateRoot identity：${preview.data.preview.roots.privateRoot}`));
    assert.ok(recoveryDialog.detail.includes('a.md') && recoveryDialog.detail.includes('before') && recoveryDialog.detail.includes('根 identity') && recoveryDialog.detail.includes('privateRoot identity'));
    const recoveredDb = new DatabaseSync(path.join(dir, 'time.sqlite'));
    try {
      assert.equal(recoveredDb.prepare('SELECT status,direction FROM file_operations WHERE execution_id=?').get(executionId).status, 'recovered');
      assert.equal(recoveredDb.prepare('SELECT status FROM executions WHERE id=?').get(executionId).status, 'failed');
      assert.equal(recoveredDb.prepare('SELECT status FROM proposals WHERE id=?').get(execution.proposalId).status, 'failed');
      assert.equal(recoveredDb.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='recover_files' AND target_id=?").get(executionId).n, 1);
      assert.equal(recoveredDb.prepare('SELECT COUNT(*) AS n FROM executions WHERE id=?').get(executionId).n, 1);
      assert.equal(recoveredDb.prepare('SELECT COUNT(*) AS n FROM file_operations WHERE execution_id=?').get(executionId).n, 1);
    } finally { recoveredDb.close(); }
    assert.equal(fs.readFileSync(path.join(dir, 'vault', 'a.md'), 'utf8'), 'a before\n');
    assert.equal(fs.readFileSync(path.join(dir, 'vault', 'b.md'), 'utf8'), 'b before\n');
    assert.equal(app.trusted.read({ semesterId: execution.semesterId }).data.todos.some(todo => todo.title === 'kill time target'), false);
    assert.equal(app.trusted.recovery().data.length, 0);
    assert.notEqual(app.trusted.getProposal({ id: execution.proposalId }).data.status, 'applied');
  } finally { app.close(); }
});
test('file revise/get metadata and approved-conflict withdraw stay safe', async () => {
  const f = fixture();
  try {
    await authorize(f);
    const p = await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'r1\n' }] });
    const meta = await tool(f, 'notes_get_proposal', { id: p.id });
    assert.equal(meta.files.length, 1);
    assert.equal(JSON.stringify(meta).includes('body'), false);
    assert.equal(JSON.stringify(meta).includes('blob'), false);
    assert.equal(JSON.stringify(meta).includes('token'), false);
    assert.equal(JSON.stringify(meta).includes('root'), false);
    const controller = f.controllerFor();
    const oldReview = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    const revised = await tool(f, 'notes_revise_proposal', { id: p.id, expectedRevision: 1,
      files: [{ path: 'selected.md', after: 'r2\n' }] });
    assert.equal(revised.revision, 2);
    const stale = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: oldReview.data.reviewId });
    assert.equal(stale.error.code, 'REVIEW_STALE');
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), f.initial);
    const approvalId = randomUUID();
    assert.equal(f.app.trusted.approveWithSource({ id: p.id, revision: 2, contentHash: revised.canonicalContentHash,
      approval: { id: approvalId, reviewDigest: 'sha256:' + 'b'.repeat(64), reviewVersion: 1,
        approvalSource: 'test-native', mode: 'synthetic-validation', hostId: f.ctx.hostId,
        sessionId: f.ctx.sessionId, semesterId: f.semester.id, grantGeneration: 1, serviceEpoch: 0 } }).ok, true);
    const external = Buffer.from('user external\n');
    fs.writeFileSync(path.join(f.root, 'selected.md'), external);
    const conflict = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    assert.equal(conflict.ok, true, JSON.stringify(conflict));
    assert.equal(conflict.data.reviewable, false);
    assert.ok(conflict.data.reviewId);
    const withdrawn = controller.withdraw({ mode: f.ctx.mode, proposalId: p.id, reviewId: conflict.data.reviewId });
    assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), external);
    assert.equal(f.app.trusted.getProposal({ id: p.id }).data.status, 'pending');
    await authorize(f);
    const r3 = await tool(f, 'notes_revise_proposal', { id: p.id, expectedRevision: 2,
      files: [{ path: 'selected.md', after: 'r3\n' }] });
    assert.equal(r3.error, undefined, JSON.stringify(r3)); assert.equal(r3.revision, 3);
    assert.equal(r3.files[0].baseHash, digest(external));
  } finally { f.app.close(); }
});
test('external edit after apply blocks undo and native-window edits block execute without writes', async () => {
  const f = fixture();
  try {
    await authorize(f);
    const p = await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'applied\n' }] });
    const controller = f.controllerFor();
    const review = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(executed.ok, true);
    const external = Buffer.from('user edit after apply\n');
    fs.writeFileSync(path.join(f.root, 'selected.md'), external);
    const preview = controller.undoPreview({ mode: f.ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(preview.ok, true);
    assert.equal(preview.data.preview.undoable, false);
    assert.equal(preview.data.undoId, null);
    const direct = f.app.trusted.undo({ executionId: executed.data.execution.executionId });
    assert.ok(['CONFLICT', 'EXTERNAL_CHANGE'].includes(direct.error.code));
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), external);
    await authorize(f);
    const p2 = await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'callback target\n' }] });
    const changed = f.controllerFor( { choice: () => {
      fs.writeFileSync(path.join(f.root, 'selected.md'), 'callback external\n');
      return 1;
    } });
    const review2 = changed.review({ mode: f.ctx.mode, proposalId: p2.id });
    assert.equal(review2.ok, true, JSON.stringify(review2)); assert.equal(review2.data.reviewable, true, JSON.stringify(review2.data.issues));
    const denied = changed.execute({ mode: f.ctx.mode, proposalId: p2.id, reviewId: review2.data.reviewId });
    assert.equal(denied.ok, false, JSON.stringify(denied));
    assert.ok(['REVIEW_STALE', 'EXTERNAL_CHANGE'].includes(denied.error.code), JSON.stringify(denied));
    assert.equal(fs.readFileSync(path.join(f.root, 'selected.md'), 'utf8'), 'callback external\n');
    const db = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try { assert.equal(db.prepare('SELECT COUNT(*) AS n FROM executions').get().n, 1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM approvals').get().n, 1); } finally { db.close(); }
  } finally { f.app.close(); }
});
test('mixed revise replaces time and file scope with a fresh pending revision', async () => {
  const f = fixture();
  try {
    await authorize(f);
    const p = await tool(f, 'workbench_propose_mixed', { semesterId: f.semester.id,
      timeChanges: [{ entityType: 'todo', op: 'create', after: { title: 'mixed r1' } }],
      files: [{ path: 'selected.md', after: 'mixed file r1\n' }] });
    const controller = f.controllerFor();
    const old = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    const r2 = await tool(f, 'workbench_revise_mixed', { id: p.id, expectedRevision: 1,
      timeChanges: [{ entityType: 'todo', op: 'create', after: { title: 'mixed r2' } }],
      files: [{ path: 'selected.md', after: 'mixed file r2\n' }] });
    assert.equal(r2.revision, 2);
    const stale = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: old.data.reviewId });
    assert.equal(stale.error.code, 'REVIEW_STALE');
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), f.initial);
    const fresh = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    assert.equal(fresh.data.reviewable, true);
    assert.equal(fresh.data.proposal.revision, 2);
    assert.equal(fresh.data.proposal.timeChangeCount, 1);
    assert.equal(fresh.data.proposal.files[0].path, 'selected.md');
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: fresh.data.reviewId });
    assert.equal(executed.ok, true, JSON.stringify(executed));
    assert.ok(fs.readFileSync(path.join(f.root, 'selected.md'), 'utf8').includes('mixed file r2'));
  } finally { f.app.close(); }
});
test('removing note grant blocks file review/model list/get and fresh grant restores review', async () => {
  const f = fixture();
  try {
    await authorize(f);
    const p = await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'scope target\n' }] });
    const controller = f.controllerFor();
    const first = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    assert.equal(first.data.reviewable, true);
    f.broker.revoke({ mode: f.ctx.mode, sessionId: f.ctx.sessionId });
    const noNotes = await f.broker.authorize({ ...f.ctx, semesterId: f.semester.id, serviceEpoch: 0,
      from: '2026-09-07', to: '2026-12-31', notePaths: [], modelScope: 'synthetic' });
    assert.equal(noNotes.granted, true);
    const blocked = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    assert.equal(blocked.ok, true);
    assert.equal(blocked.data.reviewable, false);
    assert.ok(blocked.data.issues.some(issue => issue.code === 'PERMISSION_DENIED'));
    const denied = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: first.data.reviewId });
    assert.equal(denied.ok, false);
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), f.initial);
    assert.equal((await f.broker.proposals({ mode: f.ctx.mode, sessionId: f.ctx.sessionId })).proposals.length, 0);
    assert.equal((await tool(f, 'notes_get_proposal', { id: p.id })).error.code, 'PERMISSION_DENIED');
    await authorize(f);
    const restored = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    assert.equal(restored.data.reviewable, true);
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: restored.data.reviewId });
    assert.equal(executed.ok, true, JSON.stringify(executed));
    const bytes = fs.readFileSync(path.join(f.root, 'selected.md'));
    assert.equal(bytes.subarray(0, 3).toString('hex'), 'efbbbf');
    assert.ok(bytes.toString('utf8').includes('scope target'));
  } finally { f.app.close(); }
});
test('ticketless receipt lookup works only for an existing durable execution', async () => {
  const f = fixture();
  try {
    await authorize(f);
    const p = await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'ticketless\n' }] });
    const controller = f.controllerFor();
    const noReceipt = controller.execute({ mode: f.ctx.mode, proposalId: p.id });
    assert.equal(noReceipt.error.code, 'REVIEW_REQUIRED');
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), f.initial);
    const review = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    const executed = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(executed.ok, true);
    const counts = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    let before;
    try { before = { e: counts.prepare('SELECT COUNT(*) AS n FROM executions').get().n,
      a: counts.prepare('SELECT COUNT(*) AS n FROM approvals').get().n,
      d: counts.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n }; } finally { counts.close(); }
    const freshController = f.controllerFor();
    const replay = freshController.execute({ mode: f.ctx.mode, proposalId: p.id });
    assert.equal(replay.ok, true);
    assert.equal(replay.data.alreadyExecuted, true);
    assert.equal(replay.data.execution.id, executed.data.execution.executionId);
    const after = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try { assert.equal(after.prepare('SELECT COUNT(*) AS n FROM executions').get().n, before.e);
      assert.equal(after.prepare('SELECT COUNT(*) AS n FROM approvals').get().n, before.a);
      assert.equal(after.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, before.d); } finally { after.close(); }
  } finally { f.app.close(); }
});
test('same receipt is not written twice and file execution count stays one', async () => {
  const f = fixture();
  try {
    await authorize(f);
    const p = await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'once\n' }] });
    const controller = f.controllerFor();
    const review = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    const first = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(first.ok, true);
    const bytes = fs.readFileSync(path.join(f.root, 'selected.md'));
    const second = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(second.ok, true);
    assert.equal(second.data.alreadyExecuted, true);
    assert.equal(second.data.execution.id, first.data.execution.executionId);
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), bytes);
    const db = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM executions WHERE proposal_id=?').get(p.id).n, 1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM file_operations WHERE execution_id=?').get(first.data.execution.executionId).n, 1);
    } finally { db.close(); }
  } finally { f.app.close(); }
});
test('partial journal after an external edit rejects recovery and preserves both sides', async () => {
  let failAt = null;
  const f = fixture({ fault: stage => { if (failAt === stage) { failAt = null; throw new Error('partial'); } } });
  try {
    fs.writeFileSync(path.join(f.root, 'a.md'), 'a before\n');
    fs.writeFileSync(path.join(f.root, 'b.md'), 'b before\n');
    await authorize(f, ['a.md', 'b.md']);
    const p = await tool(f, 'notes_propose_changes', { files: [
      { path: 'a.md', after: 'a partial\n' }, { path: 'b.md', after: 'b partial\n' }] });
    const controller = f.controllerFor();
    const review = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    failAt = 'after-file';
    const failed = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(failed.error.code, 'NEEDS_RECOVERY');
    const executionId = failed.error.details.executionId;
    const userBytes = Buffer.from('user replaced b\n');
    fs.writeFileSync(path.join(f.root, 'b.md'), userBytes);
    const preview = controller.recoveryPreview({ mode: f.ctx.mode, executionId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    const bFile = preview.data.preview.files.find(file => file.path === 'b.md');
    assert.equal(bFile.state, 'conflict');
    assert.equal(bFile.currentHash, digest(userBytes));
    const aFile = preview.data.preview.files.find(file => file.path === 'a.md');
    assert.equal(aFile.state, 'after');
    const recover = controller.recover({ mode: f.ctx.mode, executionId, recoveryId: preview.data.recoveryId });
    assert.equal(recover.ok, false);
    assert.ok(['EXTERNAL_CHANGE', 'CONFLICT'].includes(recover.error.code), JSON.stringify(recover));
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'b.md')), userBytes);
    assert.equal(fs.readFileSync(path.join(f.root, 'a.md'), 'utf8'), 'a partial\n');
    const db = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try {
      assert.ok(['active', 'needs_recovery'].includes(db.prepare('SELECT status FROM file_operations WHERE execution_id=?').get(executionId).status));
      assert.ok(['executing', 'needs_recovery'].includes(db.prepare('SELECT status FROM executions WHERE id=?').get(executionId).status));
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM file_operations WHERE execution_id=?').get(executionId).n, 1);
    } finally { db.close(); }
  } finally { f.app.close(); }
});
test('mixed failure enters needs_recovery and native recovery compensates both files and time', async () => {
  let failAt = null;
  const f = fixture({ fault: (stage) => { if (failAt && stage === failAt) { failAt = null; throw new Error('injected file fault'); } } });
  try {
    fs.writeFileSync(path.join(f.root, 'second.md'), 'second before\n');
    await authorize(f, ['selected.md', 'second.md']);
    const p = await tool(f, 'workbench_propose_mixed', { semesterId: f.semester.id,
      timeChanges: [{ entityType: 'todo', op: 'create', after: { title: 'recover target' } }],
      files: [{ path: 'selected.md', after: 'recovered selected\n' }, { path: 'second.md', after: 'recovered second\n' }] });
    const controller = f.controllerFor();
    const review = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    failAt = 'after-file';
    const failed = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'NEEDS_RECOVERY');
    const executionId = failed.error.details.executionId;
    assert.ok(executionId);
    const preview = controller.recoveryPreview({ mode: f.ctx.mode, executionId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.data.preview.files.length, 2);
    const recovered = controller.recover({ mode: f.ctx.mode, executionId, recoveryId: preview.data.recoveryId });
    assert.equal(recovered.ok, true, JSON.stringify(recovered));
    const recoveredDb = new DatabaseSync(path.join(f.dir, 'time.sqlite'));
    try {
      assert.equal(recoveredDb.prepare('SELECT status FROM file_operations WHERE execution_id=?').get(executionId).status, 'recovered');
      assert.equal(recoveredDb.prepare('SELECT status FROM executions WHERE id=?').get(executionId).status, 'failed');
      assert.equal(recoveredDb.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='recover_files' AND target_id=?").get(executionId).n, 1);
      assert.equal(recoveredDb.prepare('SELECT COUNT(*) AS n FROM file_operations WHERE execution_id=?').get(executionId).n, 1);
    } finally { recoveredDb.close(); }
    // P2 recovery compensates an interrupted mixed intent to the exact before
    // state; it must not claim a partial or completed success.
    assert.equal(fs.readFileSync(path.join(f.root, 'second.md'), 'utf8'), 'second before\n');
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'selected.md')), f.initial);
    assert.equal(f.app.trusted.read({ semesterId: f.semester.id }).data.todos.some(todo => todo.title === 'recover target'), false);
    const replay = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(replay.ok, false);
    assert.ok(['EXECUTION_FAILED', 'CONFLICT', 'PERMISSION_DENIED'].includes(replay.error.code), JSON.stringify(replay));
  } finally { f.app.close(); }
});
test('same-path root replacement is detected before recovery list/preview materializes', async () => {
  let failAt = null;
  const f = fixture({ fault: stage => { if (failAt === stage) { failAt = null; throw new Error('interrupt'); } } });
  try {
    await authorize(f);
    const p = await tool(f, 'notes_propose_changes', { files: [{ path: 'selected.md', after: 'root replace target\n' }] });
    const controller = f.controllerFor();
    const review = controller.review({ mode: f.ctx.mode, proposalId: p.id });
    failAt = 'after-file';
    const failed = controller.execute({ mode: f.ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(failed.error.code, 'NEEDS_RECOVERY');
    const executionId = failed.error.details.executionId;
    const backup = path.join(f.dir, 'vault-old');
    fs.renameSync(f.root, backup);
    fs.mkdirSync(f.root);
    fs.writeFileSync(path.join(f.root, 'selected.md'), 'new root same path\n');
    const listed = f.app.trusted.recovery();
    assert.equal(listed.ok, true);
    assert.equal(listed.data.length, 1);
    assert.equal(listed.data[0].authorizationRequired || listed.data[0].rootRequired, true);
    assert.equal(listed.data[0].files.length, 0);
    const preview = controller.recoveryPreview({ mode: f.ctx.mode, executionId });
    assert.equal(preview.ok, false);
    assert.ok(['PERMISSION_DENIED', 'PATH_OUTSIDE_ROOT'].includes(preview.error.code), JSON.stringify(preview));
    const directRecover = f.app.trusted.recover({ executionId });
    assert.ok(['PERMISSION_DENIED', 'PATH_OUTSIDE_ROOT'].includes(directRecover.error.code));
    assert.equal(fs.readFileSync(path.join(f.root, 'selected.md'), 'utf8'), 'new root same path\n');
  } finally { f.app.close(); }
});
test('root B cannot preview/recover A actual journal; A fresh token can compensate', async () => {
  const dir = path.resolve('_work/p5/file-approval', randomUUID());
  const rootA = path.join(dir, 'vault-a'), rootB = path.join(dir, 'vault-b'), privateA = path.join(dir, 'private-a');
  fs.mkdirSync(rootA, { recursive: true }); fs.mkdirSync(rootB, { recursive: true }); fs.mkdirSync(privateA, { recursive: true });
  fs.writeFileSync(path.join(rootA, 'a.md'), 'a before\n'); fs.writeFileSync(path.join(rootA, 'b.md'), 'b before\n');
  fs.writeFileSync(path.join(rootB, 'a.md'), 'B sentinel a\n'); fs.writeFileSync(path.join(rootB, 'b.md'), 'B sentinel b\n');
  let pickRoot = rootA, failAt = null;
  const desktop = createDesktopNotes({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [pickRoot] }) },
    parent: null, privateDirectory: privateA, fault: stage => { if (failAt === stage) { failAt = null; throw new Error('partial'); } } });
  assert.equal((await desktop.call('pick', {})).ok, true);
  const app = createTimeWorkbench({ filename: path.join(dir, 'time.sqlite'), notesProvider: () => desktop.adapter,
    fault: stage => { if (failAt === stage) { failAt = null; throw new Error('partial'); } } });
  const semester = app.trusted.semesters.create({ name: 'Root recovery', firstWeekMonday: '2026-09-07' }).data;
  const ctx = { mode: 'synthetic-validation', hostId: 'host-rootB', sessionId: 'session-' + randomUUID(), serviceEpoch: 0 };
  const broker = createBusinessTools({ receiptDirectory: path.join(dir, 'receipts'), getServiceEpoch: () => 0,
    getTime: () => ({ state: input => app.trusted.read(input), createAgent: input => app.createAgent(input) }),
    getNotes: () => desktop.adapter, getScope: () => 'synthetic' });
  const controller = createApprovalController({ getTime: () => ({ approval: {
    review: input => app.trusted.reviewProposal(input), approve: input => app.trusted.approve(input),
    approveWithSource: input => app.trusted.approveWithSource(input), proposalSource: input => app.trusted.proposalSource(input),
    read: input => app.trusted.read(input), execute: input => app.trusted.execute(input),
    withdraw: input => app.trusted.withdraw(input), sessionProposals: input => app.trusted.sessionProposals(input),
    execution: input => app.trusted.execution(input), executionByKey: input => app.trusted.executionByKey(input),
    undoPreview: input => app.trusted.undoPreview(input), undo: input => app.trusted.undo(input),
    recoveryPreview: input => app.trusted.recoveryPreview(input), recover: input => app.trusted.recover(input) } }),
    getBroker: () => broker, getContext: () => ctx, getActiveSemester: () => semester.id,
    dialog: { showMessageBoxSync: () => 1 } });
  try {
    const grant = await broker.authorize({ ...ctx, semesterId: semester.id, serviceEpoch: 0,
      from: '2026-09-07', to: '2026-12-31', notePaths: ['a.md', 'b.md'], modelScope: 'synthetic' });
    assert.equal(grant.granted, true, JSON.stringify(grant));
    const p = await broker.execute({ ...ctx, callId: 'call-' + randomUUID() }, 'notes_propose_changes',
      { files: [{ path: 'a.md', after: 'a after\n' }, { path: 'b.md', after: 'b after\n' }] });
    assert.equal(p.error, undefined, JSON.stringify(p));
    const review = controller.review({ mode: ctx.mode, proposalId: p.id });
    assert.equal(review.data.reviewable, true, JSON.stringify(review));
    failAt = 'after-file';
    const failed = controller.execute({ mode: ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(failed.error.code, 'NEEDS_RECOVERY', JSON.stringify(failed));
    const executionId = failed.error.details.executionId;
    const oldPreview = controller.recoveryPreview({ mode: ctx.mode, executionId });
    assert.equal(oldPreview.ok, true, JSON.stringify(oldPreview));
    assert.equal(fs.readFileSync(path.join(rootA, 'a.md'), 'utf8'), 'a after\n');
    assert.equal(fs.readFileSync(path.join(rootA, 'b.md'), 'utf8'), 'b before\n');
    pickRoot = rootB; await desktop.call('pick', {});
    const listB = app.trusted.recovery();
    assert.equal(listB.ok, true);
    assert.equal(listB.data.length, 1);
    assert.equal(listB.data[0].files.length, 0);
    assert.equal(listB.data[0].rootRequired, true);
    const previewB = controller.recoveryPreview({ mode: ctx.mode, executionId });
    assert.equal(previewB.ok, false);
    assert.ok(['PERMISSION_DENIED', 'PATH_OUTSIDE_ROOT'].includes(previewB.error.code), JSON.stringify(previewB));
    const oldRecover = controller.recover({ mode: ctx.mode, executionId, recoveryId: oldPreview.data.recoveryId });
    assert.equal(oldRecover.ok, false);
    const directB = app.trusted.recover({ executionId });
    assert.equal(directB.error.code, 'PERMISSION_DENIED');
    assert.equal(fs.readFileSync(path.join(rootB, 'a.md'), 'utf8'), 'B sentinel a\n');
    assert.equal(fs.readFileSync(path.join(rootB, 'b.md'), 'utf8'), 'B sentinel b\n');
    assert.equal(fs.readFileSync(path.join(rootA, 'a.md'), 'utf8'), 'a after\n');
    assert.equal(fs.readFileSync(path.join(rootA, 'b.md'), 'utf8'), 'b before\n');
    pickRoot = rootA; await desktop.call('pick', {});
    const fresh = controller.recoveryPreview({ mode: ctx.mode, executionId });
    assert.equal(fresh.ok, true, JSON.stringify(fresh));
    const recovered = controller.recover({ mode: ctx.mode, executionId, recoveryId: fresh.data.recoveryId });
    assert.equal(recovered.ok, true, JSON.stringify(recovered));
    assert.equal(fs.readFileSync(path.join(rootA, 'a.md'), 'utf8'), 'a before\n');
    assert.equal(fs.readFileSync(path.join(rootA, 'b.md'), 'utf8'), 'b before\n');
  } finally { desktop.dispose?.(); app.close(); }
});
test('privateRoot snapshot identity replacement blocks recovery and preserves journal', async () => {
  const dir = path.resolve('_work/p5/file-approval', randomUUID());
  const root = path.join(dir, 'vault'), privateDir = path.join(dir, 'desktop-private');
  fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(privateDir, { recursive: true });
  fs.writeFileSync(path.join(root, 'a.md'), 'a before\n');
  let failAt = null;
  const desktop = createDesktopNotes({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [root] }) },
    parent: null, privateDirectory: privateDir, fault: stage => { if (failAt === stage) { failAt = null; throw new Error('partial'); } } });
  assert.equal((await desktop.call('pick', {})).ok, true);
  const app = createTimeWorkbench({ filename: path.join(dir, 'time.sqlite'), notesProvider: () => desktop.adapter,
    fault: stage => { if (failAt === stage) { failAt = null; throw new Error('partial'); } } });
  const semester = app.trusted.semesters.create({ name: 'Private identity', firstWeekMonday: '2026-09-07' }).data;
  const ctx = { mode: 'synthetic-validation', hostId: 'host-private', sessionId: 'session-' + randomUUID(), serviceEpoch: 0 };
  const broker = createBusinessTools({ receiptDirectory: path.join(dir, 'receipts'), getServiceEpoch: () => 0,
    getTime: () => ({ state: input => app.trusted.read(input), createAgent: input => app.createAgent(input) }),
    getNotes: () => desktop.adapter, getScope: () => 'synthetic' });
  const controller = createApprovalController({ getTime: () => ({ approval: {
    review: input => app.trusted.reviewProposal(input), approve: input => app.trusted.approve(input),
    approveWithSource: input => app.trusted.approveWithSource(input), proposalSource: input => app.trusted.proposalSource(input),
    read: input => app.trusted.read(input), execute: input => app.trusted.execute(input),
    withdraw: input => app.trusted.withdraw(input), sessionProposals: input => app.trusted.sessionProposals(input),
    execution: input => app.trusted.execution(input), executionByKey: input => app.trusted.executionByKey(input),
    undoPreview: input => app.trusted.undoPreview(input), undo: input => app.trusted.undo(input),
    recoveryPreview: input => app.trusted.recoveryPreview(input), recover: input => app.trusted.recover(input) } }),
    getBroker: () => broker, getContext: () => ctx, getActiveSemester: () => semester.id,
    dialog: { showMessageBoxSync: () => 1 } });
  try {
    const grant = await broker.authorize({ ...ctx, semesterId: semester.id, serviceEpoch: 0,
      from: '2026-09-07', to: '2026-12-31', notePaths: ['a.md'], modelScope: 'synthetic' });
    assert.equal(grant.granted, true, JSON.stringify(grant));
    const p = await broker.execute({ ...ctx, callId: 'call-' + randomUUID() }, 'notes_propose_changes',
      { files: [{ path: 'a.md', after: 'a after\n' }] });
    const review = controller.review({ mode: ctx.mode, proposalId: p.id });
    failAt = 'after-file';
    const failed = controller.execute({ mode: ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.equal(failed.error.code, 'NEEDS_RECOVERY', JSON.stringify(failed));
    const executionId = failed.error.details.executionId;
    const preview = controller.recoveryPreview({ mode: ctx.mode, executionId });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    const snapshots = path.join(privateDir, 'notes-snapshots', createHash('sha256').update(root.toLowerCase()).digest('hex'));
    assert.ok(fs.existsSync(snapshots), snapshots);
    fs.renameSync(snapshots, snapshots + '-old');
    fs.mkdirSync(snapshots);
    const list = app.trusted.recovery();
    assert.equal(list.data[0].authorizationRequired || list.data[0].rootRequired, true);
    assert.equal(list.data[0].files.length, 0);
    const blocked = controller.recoveryPreview({ mode: ctx.mode, executionId });
    assert.equal(blocked.ok, false);
    assert.ok(['PERMISSION_DENIED', 'PATH_OUTSIDE_ROOT'].includes(blocked.error.code), JSON.stringify(blocked));
    const blockedRecover = app.trusted.recover({ executionId });
    assert.ok(['PERMISSION_DENIED', 'PATH_OUTSIDE_ROOT'].includes(blockedRecover.error.code), JSON.stringify(blockedRecover));
    assert.equal(fs.readFileSync(path.join(root, 'a.md'), 'utf8'), 'a after\n');
    assert.equal(app.trusted.recovery().data.length, 1);
  } finally { desktop.dispose?.(); app.close(); }
});
test('P4 token change invalidates review, same root fresh lease can still human undo, root B rejects old journal', async () => {
  const dir = path.resolve('_work/p5/file-approval', randomUUID());
  const rootA = path.join(dir, 'root-a'), rootB = path.join(dir, 'root-b');
  fs.mkdirSync(rootA, { recursive: true }); fs.mkdirSync(rootB, { recursive: true });
  fs.writeFileSync(path.join(rootA, 'selected.md'), 'root A before\n');
  fs.writeFileSync(path.join(rootB, 'selected.md'), 'root B before\n');
  let pickRoot = rootA;
  const desktop = createDesktopNotes({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [pickRoot] }) },
    parent: null, privateDirectory: path.join(dir, 'desktop-private') });
  const picked = await desktop.call('pick', {});
  assert.equal(picked.ok, true);
  const app = createTimeWorkbench({ filename: path.join(dir, 'time.sqlite'), notesProvider: () => desktop.adapter });
  const semester = app.trusted.semesters.create({ name: 'Desktop file term', firstWeekMonday: '2026-09-07' }).data;
  const sessionId = 'session-' + randomUUID(), host = { id: 'host-desktop-file' };
  const broker = createBusinessTools({ receiptDirectory: path.join(dir, 'receipts'), getServiceEpoch: () => 0,
    getTime: () => ({ state: input => app.trusted.read(input), createAgent: input => app.createAgent(input) }),
    getNotes: () => desktop.adapter, getScope: () => 'synthetic' });
  const ctx = { mode: 'synthetic-validation', hostId: host.id, sessionId, serviceEpoch: 0 };
  const controller = createApprovalController({ getTime: () => ({ approval: {
    review: input => app.trusted.reviewProposal(input), approve: input => app.trusted.approve(input),
    approveWithSource: input => app.trusted.approveWithSource(input), proposalSource: input => app.trusted.proposalSource(input),
    read: input => app.trusted.read(input), execute: input => app.trusted.execute(input),
    withdraw: input => app.trusted.withdraw(input), sessionProposals: input => app.trusted.sessionProposals(input),
    execution: input => app.trusted.execution(input), executionByKey: input => app.trusted.executionByKey(input),
    undoPreview: input => app.trusted.undoPreview(input), undo: input => app.trusted.undo(input),
    recoveryPreview: input => app.trusted.recoveryPreview(input), recover: input => app.trusted.recover(input) } }),
    getBroker: () => broker, getContext: () => ctx, getActiveSemester: () => semester.id,
    dialog: { showMessageBoxSync: () => 1 } });
  const authorize = () => broker.authorize({ ...ctx, semesterId: semester.id, serviceEpoch: 0,
    from: '2026-09-07', to: '2026-12-31', notePaths: ['selected.md'], modelScope: 'synthetic' });
  try {
    assert.equal((await authorize()).granted, true);
    const p = await broker.execute({ ...ctx, callId: 'call-' + randomUUID() }, 'notes_propose_changes',
      { files: [{ path: 'selected.md', after: 'root A after\n' }] });
    assert.equal(p.error, undefined, JSON.stringify(p));
    const directReview = app.trusted.reviewProposal({ id: p.id }); assert.equal(directReview.ok, true, JSON.stringify(directReview));
    const review = controller.review({ mode: ctx.mode, proposalId: p.id });
    assert.equal(review.ok,true,JSON.stringify(review)); assert.equal(review.data.reviewable, true);
    await desktop.call('pick', {});
    const refused = controller.execute({ mode: ctx.mode, proposalId: p.id, reviewId: review.data.reviewId });
    assert.ok(['PERMISSION_DENIED', 'REVIEW_STALE', 'AUTHORIZATION_STALE'].includes(refused.error.code), JSON.stringify(refused));
    assert.equal(fs.readFileSync(path.join(rootA, 'selected.md'), 'utf8'), 'root A before\n');
    assert.equal((await authorize()).granted, true);
    const fresh = controller.review({ mode: ctx.mode, proposalId: p.id }); assert.equal(fresh.ok,true,JSON.stringify(fresh));
    const executed = controller.execute({ mode: ctx.mode, proposalId: p.id, reviewId: fresh.data.reviewId });
    assert.equal(executed.ok, true, JSON.stringify(executed));
    assert.equal(fs.readFileSync(path.join(rootA, 'selected.md'), 'utf8'), 'root A after\n');
    await desktop.call('pick', {});
    const undoPreview = controller.undoPreview({ mode: ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(undoPreview.ok, true, JSON.stringify(undoPreview));
    pickRoot = rootB; await desktop.call('pick', {});
    const metadataB = await broker.execute({ ...ctx, callId: 'call-' + randomUUID() }, 'notes_get_proposal', { id: p.id });
    assert.equal(metadataB.error.code, 'PERMISSION_DENIED');
    const wrongRoot = controller.undoPreview({ mode: ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(wrongRoot.ok, true, JSON.stringify(wrongRoot));
    assert.equal(wrongRoot.data.preview.undoable, false);
    assert.equal(wrongRoot.data.undoId, null);
    assert.ok(wrongRoot.data.preview.conflicts.some(conflict => conflict.reason === 'PERMISSION_DENIED'));
    assert.equal(fs.readFileSync(path.join(rootA, 'selected.md'), 'utf8'), 'root A after\n');
    pickRoot = rootA; await desktop.call('pick', {});
    const restored = controller.undoPreview({ mode: ctx.mode, executionId: executed.data.execution.executionId });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    const undone = controller.undo({ mode: ctx.mode, executionId: executed.data.execution.executionId, undoId: restored.data.undoId });
    assert.equal(undone.ok, true, JSON.stringify(undone));
    assert.equal(fs.readFileSync(path.join(rootA, 'selected.md'), 'utf8'), 'root A before\n');
  } finally { desktop.dispose(); app.close(); }
});
