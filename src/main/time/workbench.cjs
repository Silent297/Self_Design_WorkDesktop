const { randomUUID } = require('node:crypto');
const { Storage } = require('../storage/database.cjs');
const { createNotes, relative, encode, decode } = require('../files/notes.cjs');
const { createMigration } = require('../migration/service.cjs');
const { repeatPlan } = require('./repeat.cjs');
const { localDate } = require('../../shared/calendar-clock.cjs');
const { emptyScheduleCounts, scheduleCounts, todoArchive, todoIsDone } = require('./todo-retention.cjs');
const { ServiceError, fail, check, object, text, integer, uuid, date, FIELDS, normalize,
  validateState, freeSlots, score, canonical, hash, pick, timeRange, clock } = require('./rules.cjs');

const clone = value => JSON.parse(JSON.stringify(value));
const entityList = (state, type) => state[`${type}s`];
const baseProposalView = row => ({
  id: row.id, sessionId: row.session_id, semesterId: row.semester_id,
  revision: row.revision, contentHash: row.content_hash, status: row.status,
  baseRevision: row.base_revision, baseVersions: JSON.parse(row.base_versions_json),
  changes: JSON.parse(row.changes_json), preview: JSON.parse(row.preview_json),
  executionId: row.execution_id, version: row.version,
});
function errorResult(error) {
  const known = error instanceof ServiceError;
  const busy = /database is locked|database is busy/i.test(error.message);
  return { ok: false, error: {
    code: known ? error.code : busy ? 'CONFLICT' : 'INTERNAL',
    message: known ? error.message : busy ? 'Database is busy; retry after refreshing' : 'Internal service error',
    details: known ? error.details : {}, retryable: busy,
  } };
}
// v6 history has no execution-tracking fields. Supply the same defaults as
// the v7 migration when comparing or restoring a recorded before/after image.
function executionDiffs(row) {
  const hydrate = (type, value) => {
    if (!value) return value;
    if (type === 'todo') return { progressPercent:null, steps:[], dependsOn:[], chunkMinutes:null, projectId:null, milestoneId:null, ...value };
    if (type === 'schedule') return { actualSeconds:0, timerStartedAt:null, locked:false, retryOf:null, ...value };
    return value;
  };
  return JSON.parse(row.changes_json).map(d => ({
    ...d, before:hydrate(d.type,d.before), after:hydrate(d.type,d.after),
  }));
}
function durationInfo(type, item) {
  if (!item) return null;
  if (type === 'todo') {
    const estimated = item.estimatedMinutes ?? null;
    return { kind: 'estimated', estimatedMinutes: estimated, known: estimated !== null };
  }
  if (type === 'schedule' || type === 'course') {
    const [start, end] = timeRange(item);
    return { kind: 'scheduled', start: clock(start), end: clock(end), minutes: end - start, known: true };
  }
  return null;
}

function createTimeWorkbench({ filename, files = null, notesProvider = null, fault = () => {} }) {
  check(typeof filename === 'string' && filename.length > 0, 'An explicit database filename is required');
  check(!(files && notesProvider), 'Use either explicit files or a notes provider, not both');
  const store = new Storage(filename);
  let notes;
  try {
    notes = files ? createNotes(files) : null;
    if (notes) store.transaction(() => {
      const value = canonical(notes.roots);
      const prior = store.db.prepare("SELECT value FROM app_settings WHERE key='notes_storage'").get();
      if (prior && prior.value !== value) fail('PERMISSION_DENIED', 'Notes and private storage do not match the persisted authorization');
      if (!prior) store.db.prepare("INSERT INTO app_settings VALUES('notes_storage',?)").run(value);
    });
  } catch (error) { store.close(); throw error; }
  const listeners = new Set();
  let queued = [];
  const notify = event => queued.push(Object.freeze(event));
  const exposed = (fn, onError = null, writing = true) => (...args) => {
    queued = [];
    try {
      const result = store.transaction(() => {
        if (writing) store.assertWritable();
        return fn(...args);
      });
      if (result instanceof ServiceError) throw result;
      const events = queued;
      queued = [];
      for (const event of events) {
        for (const listener of listeners) {
          try { listener(event); } catch { /* A view failure must not turn a committed write into a retry. */ }
        }
      }
      return { ok: true, data: result };
    } catch (error) {
      queued = [];
      if (onError) {
        try { store.transaction(() => onError(error, ...args)); }
        catch { /* Failure to record diagnostics must never disguise the original failure. */ }
      }
      return errorResult(error);
    }
  };
  const reading = fn => exposed(fn, null, false);
  function noteService() {
    if (notes) return notes;
    if (typeof notesProvider === 'function') {
      let current;
      try { current = notesProvider(); } catch { fail('PERMISSION_DENIED', 'No note directory has been explicitly authorized'); }
      if (!current) fail('PERMISSION_DENIED', 'No note directory has been explicitly authorized');
      return current;
    }
    fail('PERMISSION_DENIED', 'No note directory has been explicitly authorized');
  }
  const fileChanges = row => JSON.parse(row.changes_json).filter(c => c.entityType === 'file');
  function operation(id) {
    return store.db.prepare('SELECT * FROM file_operations WHERE execution_id=?').get(id);
  }
  function proposalView(row) {
    const view = baseProposalView(row);
    const changes = fileChanges(row);
    if (changes.length) view.filePreviews = changes.map(c => noteService().preview(c));
    const journal = row.execution_id ? operation(row.execution_id) : null;
    if (journal && ['active', 'needs_recovery'].includes(journal.status)) view.status = 'needs_recovery';
    if (journal?.status === 'recovered') view.status = 'failed';
    return view;
  }
  function rowFor(id) {
    uuid(id);
    const row = store.db.prepare('SELECT * FROM proposals WHERE id=?').get(id);
    if (!row) fail('NOT_FOUND', 'Proposal not found');
    return row;
  }
  function sourceView(id) {
    const row = store.db.prepare('SELECT * FROM proposal_sources WHERE proposal_id=?').get(id);
    if (!row) return null;
    return { origin: { mode: row.origin_mode, hostId: row.origin_host_id, generation: row.origin_generation,
      serviceEpoch: row.origin_service_epoch, sessionId: row.origin_session_id },
    last: { mode: row.last_mode, hostId: row.last_host_id, generation: row.last_generation,
      serviceEpoch: row.last_service_epoch } };
  }
  function approvalRecord(input, row) {
    if (input.approvalId === undefined) return null;
    uuid(input.approvalId);
    const approval = store.db.prepare('SELECT * FROM approvals WHERE id=?').get(input.approvalId);
    if (!approval) fail('PERMISSION_DENIED', 'Durable approval record not found');
    if (approval.proposal_id !== row.id || approval.revision !== row.revision
      || approval.content_hash !== row.content_hash) fail('PERMISSION_DENIED', 'Approval binding does not match the proposal revision');
    if (approval.execution_id) fail('CONFLICT', 'Approval was already used by an execution');
    const source = sourceView(row.id);
    if (!source || source.last.mode !== approval.source_mode || source.last.hostId !== approval.source_host_id
      || row.session_id !== approval.source_session_id || row.semester_id !== approval.source_semester_id) {
      fail('PROPOSAL_SOURCE_STALE', 'Proposal source no longer matches its durable approval');
    }
    return approval;
  }
  function linkApproval(approval, executionId) {
    if (!approval) return;
    store.db.prepare('UPDATE approvals SET execution_id=? WHERE id=?').run(executionId, approval.id);
  }
  function executionView(row) {
    const journal = operation(row.id);
    const proposal = row.proposal_id ? store.db.prepare(
      'SELECT id,session_id,semester_id,revision,content_hash,status,execution_id FROM proposals WHERE id=?'
    ).get(row.proposal_id) : null;
    const approval = row.approval_id ? store.db.prepare(
      'SELECT id,proposal_id,revision,content_hash,review_digest,review_version,source_mode,source_host_id,source_session_id,source_semester_id,grant_generation,service_epoch,approval_source,approved_at,execution_id FROM approvals WHERE id=?'
    ).get(row.approval_id) : null;
    return {
      id: row.id, proposalId: row.proposal_id, semesterId: row.semester_id,
      idempotencyKey: row.idempotency_key,
      status: journal && ['active', 'needs_recovery'].includes(journal.status) ? 'needs_recovery' : row.status,
      recoveryStatus: journal?.status ?? null,
      result: JSON.parse(row.result_json), undoResult: JSON.parse(row.undo_result_json),
      changes: JSON.parse(row.changes_json), error: JSON.parse(journal?.error_json ?? row.error_json),
      startedAt: row.started_at, finishedAt: row.finished_at, approvalId: row.approval_id ?? null,
      approval: approval ? { id: approval.id, proposalId: approval.proposal_id,
        revision: approval.revision, contentHash: approval.content_hash,
        reviewDigest: approval.review_digest, reviewVersion: approval.review_version,
        mode: approval.source_mode, hostId: approval.source_host_id,
        sessionId: approval.source_session_id, semesterId: approval.source_semester_id,
        grantGeneration: approval.grant_generation, serviceEpoch: approval.service_epoch,
        approvalSource: approval.approval_source, approvedAt: approval.approved_at,
        executionId: approval.execution_id } : null,
      proposal: proposal ? { id: proposal.id, sessionId: proposal.session_id, semesterId: proposal.semester_id,
        revision: proposal.revision, contentHash: proposal.content_hash, status: proposal.status,
        executionId: proposal.execution_id, source: sourceView(proposal.id) } : null,
    };
  }
  // Full canonical review for the trusted human UI. This deliberately does not
  // reuse the model-facing bounded projection: reviewers need every before/after,
  // the recorded baseline, current versions, conflicts, and unknown durations.
  function proposalReview(input) {
    object(input, ['id']);
    const row = rowFor(input.id);
    binding({ id: row.id, revision: row.revision, contentHash: row.content_hash });
    const state = load(row.semester_id);
    const previewData = JSON.parse(row.preview_json);
    const executable = JSON.parse(row.changes_json).filter(change => change.entityType !== 'file');
    const rawFiles = fileChanges(row);
    const baseVersions = JSON.parse(row.base_versions_json);
    const revisionPayload = store.db.prepare('SELECT payload_json FROM proposal_revisions WHERE proposal_id=? AND revision=?')
      .get(row.id, row.revision);
    const fileScope = revisionPayload ? (JSON.parse(revisionPayload.payload_json).fileScope ?? null) : null;
    const previewChanges = previewData.changes || [];
    const timeDiffs = previewChanges.filter(change => change.entityType !== 'file');
    const fileDiffs = previewChanges.filter(change => change.entityType === 'file');
    let filePreviews = null, fileConflict = null, fileChecks = [];
    if (rawFiles.length) {
      try {
        if (!fileScope) fail('PROPOSAL_SOURCE_UNKNOWN', 'File proposal has no durable root/target scope');
        noteService().validateRoots();
        const roots = noteService().roots;
        if (fileScope.root !== roots.root.identity || fileScope.privateRoot !== roots.privateRoot.identity) {
          fail('PERMISSION_DENIED', 'Current note roots do not match the proposal scope');
        }
        if (fileScope.targets.length !== rawFiles.length
          || !fileScope.targets.every(target => rawFiles.some(change => relative(change.path).toLowerCase() === target))) {
          fail('CONFLICT', 'File proposal target set does not match its durable scope');
        }
        filePreviews = rawFiles.map(change => noteService().preview(change));
        fileChecks = noteService().inspect(rawFiles);
        const changed = fileChecks.filter(check => check.state !== 'before');
        if (changed.length) fileConflict = { code: 'EXTERNAL_CHANGE',
          message: 'A target note no longer matches the reviewed baseline', details: { files: changed } };
      } catch (error) {
        if (!(error instanceof ServiceError)) throw error;
        fileConflict = { code: error.code, message: error.message, details: error.details ?? {} };
      }
    }
    const changes = timeDiffs.map((change, seq) => {
      const list = entityList(state, change.entityType);
      const current = change.entityId ? list.find(item => item.id === change.entityId) ?? null : null;
      const currentVersion = change.entityId ? store.clock(change.entityId)?.version ?? null : null;
      const duration = durationInfo(change.entityType, change.after || change.before);
      return { seq, entityType: change.entityType, entityId: change.entityId, op: change.op,
        baseVersion: change.baseVersion ?? null, before: change.before ?? null, after: change.after ?? null,
        current, currentVersion, baseVersionRecorded: change.entityId ? baseVersions[change.entityId] ?? null : null,
        matchesBase: change.op === 'create' ? current === null
          : current !== null && current.version === change.baseVersion,
        duration };
    });
    const files = rawFiles.map((change, seq) => {
      const preview = filePreviews?.[seq] ?? null;
      const check = fileChecks.find(item => item.path === change.path) ?? null;
      return { seq, entityType: 'file', entityId: change.path, path: change.path, op: change.op,
        baseHash: change.baseHash, afterHash: change.afterHash, encoding: change.encoding,
        newline: change.newline, beforeBytes: preview?.beforeBytes ?? null,
        afterBytes: preview?.afterBytes ?? null, preview,
        currentHash: check?.currentHash ?? null, state: check?.state ?? 'unknown',
        matchesBase: check?.state === 'before' };
    });
    let dryRun;
    try {
      if (!executable.length) dryRun = { ok: true, changeCount: 0 };
      else {
        const next = actions(clone(state), executable);
        dryRun = { ok: true, changeCount: next.changes.length };
      }
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      dryRun = { ok: false, conflict: { code: error.code, message: error.message, details: error.details ?? {} } };
    }
    const unknownDurations = changes.filter(change => change.duration?.known === false)
      .map(change => ({ entityType: change.entityType, entityId: change.entityId, op: change.op,
        estimatedMinutes: change.duration.estimatedMinutes }));
    return { id: row.id, sessionId: row.session_id, semesterId: row.semester_id, revision: row.revision,
      contentHash: row.content_hash, hashScope: 'p2-full-canonical', status: row.status,
      baseRevision: row.base_revision, currentRevision: state.revision, stale: state.revision !== row.base_revision,
      baseVersions, preview: previewData, changes, files, fileChecks, fileConflict,
      fileScope, changeCount: changes.length + files.length, timeChangeCount: changes.length, fileChangeCount: files.length,
      dryRun, unknownDurations, executionId: row.execution_id, source: sourceView(row.id) };
  }
  function expected(actual, version) {
    integer(version, 1, Number.MAX_SAFE_INTEGER, 'expectedVersion');
    if (actual !== version) fail('STALE_VERSION', 'Entity version changed', { actualVersion: actual });
  }
  function load(id, includeTodoCompletions = false) {
    uuid(id);
    return store.load(id, includeTodoCompletions);
  }
  function changed(state, diffs = []) {
    notify({ type: 'time.changed', semesterId: state.semester.id, revision: state.revision,
      changes: diffs.map(c => ({ entityType: c.type, entityId: c.id, version: c.after?.version ?? null })) });
  }
  function newId(id) {
    uuid(id);
    check(!store.clock(id), 'Entity IDs cannot be reused');
    return id;
  }
  function actions(before, changes, allowEmpty = false, timerCommand = false) {
    check(Array.isArray(changes) && (allowEmpty || changes.length > 0) && changes.length <= 500, 'Expected 1-500 changes');
    const state = clone(before);
    const prepared = [];
    for (const input of changes) {
      object(input, ['entityType', 'entityId', 'op', 'baseVersion', 'after'], 'change');
      const { entityType: type, op } = input;
      check(['course', 'todo', 'schedule'].includes(type), 'Unsupported entityType');
      check(['create', 'update', 'delete'].includes(op), 'Invalid operation');
      const list = entityList(state, type);
      let id = input.entityId;
      let item;
      if (op === 'create') {
        check(input.baseVersion === undefined, 'Creates cannot carry baseVersion');
        id = newId(id ?? randomUUID());
        check(![...state.courses, ...state.todos, ...state.schedules].some(i => i.id === id), 'Duplicate entity ID in batch');
        let patch = input.after;
        object(patch, FIELDS[type], `${type} patch`);
        if (type === 'todo' && patch.order === undefined) {
          patch = { ...patch, order: 1 + Math.max(-1, ...state.todos.filter(t => t.todoType === (patch.todoType ?? 'normal')).map(t => t.order)) };
        }
        if (type === 'schedule' && patch.important === undefined) {
          patch = { ...patch, important: state.todos.find(t => t.id === patch.todoId)?.important ?? false };
        }
        item = { ...normalize(type, patch), id, semesterId: state.semester.id, version: 1 };
        list.push(item);
      } else {
        uuid(id);
        const index = list.findIndex(i => i.id === id);
        if (index < 0) fail('NOT_FOUND', 'Entity not found in target semester', { entityType: type, entityId: id });
        expected(list[index].version, input.baseVersion);
        if (op === 'delete') {
          check(input.after === undefined, 'Deletes cannot carry after');
          check(!list[index].timerStartedAt && !(type === 'todo' &&
            state.schedules.some(s => s.todoId === id && s.timerStartedAt)), '请先暂停计时再删除');
          list.splice(index, 1);
          if (type === 'schedule') {
            for (const s of state.schedules) if (s.retryOf === id) s.retryOf = null;
          }
          if (type === 'todo') state.schedules = state.schedules.filter(s => s.todoId !== id);
        } else {
          check(Object.keys(input.after ?? {}).length > 0, 'Update patch cannot be empty');
          item = normalize(type, input.after, list[index]);
          if (type === 'schedule' && !timerCommand && list[index].timerStartedAt) {
            check(item.timerStartedAt === list[index].timerStartedAt && item.todoId === list[index].todoId &&
              item.actualSeconds === list[index].actualSeconds && item.date === list[index].date &&
              canonical(timeRange(item)) === canonical(timeRange(list[index])), '请先暂停计时再调整日程');
          }
          list[index] = item;
        }
      }
      if (type === 'schedule' && !timerCommand && item?.timerStartedAt) {
        check(before.schedules.some(s => s.id === id && s.timerStartedAt === item.timerStartedAt), '请使用计时操作开始计时');
      }
      prepared.push({ entityType: type, entityId: id, op,
        ...(op === 'create' ? {} : { baseVersion: input.baseVersion }),
        ...(op === 'delete' ? {} : { after: pick(item, FIELDS[type]) }) });
    }
    validateState(state);
    return { state, changes: prepared };
  }
  function preview(before, after) {
    const diffs = [];
    for (const type of ['course', 'todo', 'schedule']) {
      const a = entityList(before, type);
      const b = entityList(after, type);
      for (const id of new Set([...a, ...b].map(i => i.id))) {
        const left = a.find(i => i.id === id) ?? null;
        const right = b.find(i => i.id === id) ?? null;
        if (canonical(left) !== canonical(right)) {
          diffs.push({ entityType: type, entityId: id, op: !left ? 'create' : !right ? 'delete' : 'update',
            before: left, after: right, baseVersion: left?.version ?? null });
        }
      }
    }
    check(diffs.length > 0, 'Batch has no business changes');
    return { summary: `${diffs.length} business changes`, warnings: [], changes: diffs };
  }
  function makePayload(sessionId, semesterId, changes) {
    check(Array.isArray(changes) && changes.length > 0 && changes.length <= 500, 'Expected 1-500 changes');
    const before = load(semesterId);
    const fileInputs = changes.filter(c => c?.entityType === 'file');
    const paths = fileInputs.map(c => relative(c.path).toLowerCase());
    check(new Set(paths).size === paths.length, 'Duplicate file paths in a proposal');
    if (fileInputs.length) {
      const projectedFiles = [];
      for (const input of fileInputs) {
        let format = { encoding: 'utf8', newline: 'lf' }, beforeBody = null, beforeBytes = 0;
        if (input.op !== 'create') {
          const current = noteService().read(input.path);
          format = current; beforeBody = current.body; beforeBytes = noteService().byteLength(input.path);
        }
        const afterBytes = input.op === 'delete' ? null : encode(input.after, { encoding: format.encoding, newline: format.newline });
        projectedFiles.push({ path: input.path, op: input.op, encoding: format.encoding,
          newline: format.newline, before: beforeBody, after: afterBytes ? decode(afterBytes).body : null,
          beforeBytes, afterBytes: afterBytes?.length ?? 0 });
      }
      const prospective = { files: projectedFiles, changes: changes.filter(change => change?.entityType !== 'file'),
        preview: { summary: 'prospective review', warnings: [] } };
      const serializedBytes = Buffer.byteLength(JSON.stringify(prospective), 'utf8') + 64 * 1024;
      if (serializedBytes > 2 * 1024 * 1024) fail('REVIEW_TOO_LARGE', 'Review content exceeds the 2 MiB limit');
    }
    const preparedFiles = fileInputs.map(c => noteService().prepare(c));
    const next = actions(before, changes.filter(c => c?.entityType !== 'file'), preparedFiles.length > 0);
    const review = next.changes.length ? preview(before, next.state) : { summary: '', warnings: [], changes: [] };
    for (const item of preparedFiles) review.changes.push({ entityType: 'file', entityId: item.path, op: item.op,
      before: { sha256: item.baseHash }, after: { sha256: item.afterHash }, baseVersion: null });
    review.summary = `${review.changes.length} changes`;
    const fileScope = preparedFiles.length ? { root: noteService().roots.root.identity,
      privateRoot: noteService().roots.privateRoot.identity, targets: paths } : null;
    return {
      sessionId, semesterId, baseRevision: before.revision,
      baseVersions: Object.fromEntries([before.semester, ...before.courses, ...before.todos, ...before.schedules].map(i => [i.id, i.version])),
      changes: [...next.changes, ...preparedFiles], preview: review,
      ...(fileScope ? { fileScope } : {}),
    };
  }
  function saveRevision(id, revision, payload) {
    const contentHash = hash({ id, revision, ...payload });
    const now = new Date().toISOString();
    store.db.prepare('INSERT INTO proposal_revisions VALUES(?,?,?,?,?)').run(id, revision, contentHash, canonical(payload), now);
    for (const [seq, diff] of payload.preview.changes.entries()) {
      store.db.prepare('INSERT INTO proposal_changes VALUES(?,?,?,?,?,?,?,?,?)').run(id, revision, seq,
        diff.entityType, diff.entityId, diff.op, canonical(diff.before), canonical(diff.after), diff.baseVersion);
    }
    return contentHash;
  }
  function binding(input, extra = []) {
    object(input, ['id', 'revision', 'contentHash', ...extra]);
    const row = rowFor(input.id);
    integer(input.revision, 1, Number.MAX_SAFE_INTEGER, 'revision');
    text(input.contentHash, 80, 'contentHash');
    if (row.revision !== input.revision || row.content_hash !== input.contentHash) {
      fail('STALE_VERSION', 'Proposal revision or hash changed');
    }
    const historical = store.db.prepare('SELECT content_hash,payload_json FROM proposal_revisions WHERE proposal_id=? AND revision=?').get(row.id, row.revision);
    const storedPayload = historical ? JSON.parse(historical.payload_json) : null;
    const payload = { sessionId: row.session_id, semesterId: row.semester_id, baseRevision: row.base_revision,
      baseVersions: JSON.parse(row.base_versions_json), changes: JSON.parse(row.changes_json), preview: JSON.parse(row.preview_json) };
    if (storedPayload?.fileScope) payload.fileScope = storedPayload.fileScope;
    if (hash({ id: row.id, revision: row.revision, ...payload }) !== row.content_hash
      || historical?.content_hash !== row.content_hash || historical.payload_json !== canonical(payload)) {
      fail('CONFLICT', 'Proposal content failed integrity verification');
    }
    return row;
  }
  function supersedeApprovals(proposalId, revision, contentHash) {
    store.db.prepare(`UPDATE approvals SET execution_id='superseded'
      WHERE proposal_id=? AND revision=? AND content_hash=? AND execution_id IS NULL`)
      .run(proposalId, revision, contentHash);
  }
  function invalidate(row) {
    supersedeApprovals(row.id, row.revision, row.content_hash);
    store.db.prepare("UPDATE proposals SET status='invalidated',approved_at=NULL,approved_by=NULL,version=version+1 WHERE id=?").run(row.id);
    store.audit('workbench', 'invalidate', 'proposal', row.id);
    return new ServiceError('STALE_VERSION', 'Semester changed; revise and review the proposal again');
  }
  function currentBase(row) {
    const exists = store.db.prepare('SELECT business_revision FROM semesters WHERE id=?').get(row.semester_id);
    return exists?.business_revision === row.base_revision;
  }
  function fileProposalScope(row) {
    const changes = fileChanges(row);
    if (!changes.length) return null;
    const revision = store.db.prepare('SELECT payload_json FROM proposal_revisions WHERE proposal_id=? AND revision=?')
      .get(row.id, row.revision);
    const scope = revision ? JSON.parse(revision.payload_json).fileScope : null;
    if (!scope) fail('PROPOSAL_SOURCE_UNKNOWN', 'File proposal has no durable root/target scope');
    noteService().validateRoots();
    const roots = noteService().roots;
    if (scope.root !== roots.root.identity || scope.privateRoot !== roots.privateRoot.identity) {
      fail('PERMISSION_DENIED', 'Current note roots do not match the proposal scope');
    }
    if (scope.targets.length !== changes.length
      || !scope.targets.every(target => changes.some(change => relative(change.path).toLowerCase() === target))) {
      fail('CONFLICT', 'File proposal target set does not match its durable scope');
    }
    return { scope, changes };
  }
  function validateFiles(row) {
    const checked = fileProposalScope(row);
    if (!checked) return;
    noteService().preflight(checked.changes);
  }
  function existingExecution(key, requestHash) {
    text(key, 200, 'idempotencyKey');
    const row = store.db.prepare('SELECT * FROM executions WHERE idempotency_key=?').get(key);
    if (!row) return null;
    check(row.request_hash === requestHash, 'Idempotency key was already used for different content');
    if (row.status === 'failed') fail('CONFLICT', 'Execution failed; review a new proposal', { executionId: row.id });
    return JSON.parse(row.result_json);
  }
  function commitBatch({ before, next, key, requestHash, proposalId = null, actor }) {
    const id = randomUUID();
    const now = new Date().toISOString();
    const diffs = store.persist(before, next);
    const result = { executionId: id, proposalId, semesterId: next.semester.id, revision: next.revision,
      changes: diffs.map(c => ({ entityType: c.type, entityId: c.id, version: c.after?.version ?? null })) };
    store.db.prepare(`INSERT INTO executions
      (id,proposal_id,semester_id,idempotency_key,request_hash,status,started_at,finished_at,result_json,changes_json)
      VALUES(?,?,?,?,?,'applied',?,?,?,?)`).run(id, proposalId, next.semester.id, key, requestHash,
      now, now, canonical(result), canonical(diffs));
    store.audit(actor, 'execute', 'execution', id, before, next);
    changed(next, diffs);
    return result;
  }
  function manual(input) {
    object(input, ['semesterId', 'changes', 'idempotencyKey', 'expectedRevision']);
    const requestHash = hash({ kind: 'manual', ...input });
    const receipt = existingExecution(input.idempotencyKey, requestHash);
    if (receipt) return receipt;
    const before = load(input.semesterId);
    expected(before.revision, input.expectedRevision);
    const next = actions(before, input.changes).state;
    preview(before, next);
    return commitBatch({ before, next, key: input.idempotencyKey, requestHash, actor: 'user' });
  }
  function inverseState(execution) {
    if (!store.db.prepare('SELECT id FROM semesters WHERE id=?').get(execution.semester_id)) {
      fail('CONFLICT', 'Target semester was deleted after execution');
    }
    const before = load(execution.semester_id);
    const next = clone(before);
    for (const diff of executionDiffs(execution)) {
      const current = entityList(before, diff.type).find(e => e.id === diff.id) ?? null;
      if (canonical(current) !== canonical(diff.after) || store.clock(diff.id)?.version !== diff.afterClock) {
        fail('CONFLICT', 'Changed entities cannot be overwritten during compensation');
      }
      const list = entityList(next, diff.type);
      const index = list.findIndex(e => e.id === diff.id);
      if (index >= 0) list.splice(index, 1);
      if (diff.before) list.push(clone(diff.before));
    }
    validateState(next);
    return { before, next };
  }
  function completeFiles(id, recovery) {
    return store.transaction(() => {
      const journal = operation(id);
      if (!journal || !['active', 'needs_recovery'].includes(journal.status)) fail('CONFLICT', 'Operation is not awaiting recovery');
      const service = noteService();
      if (journal.roots_json !== canonical(service.roots)) fail('PERMISSION_DENIED', 'Recovery roots changed');
      const execution = store.db.prepare('SELECT * FROM executions WHERE id=?').get(id);
      const changes = JSON.parse(journal.files_json);
      const undo = journal.direction === 'undo';
      const compensating = recovery && !undo;
      service.preflight(changes, recovery, undo);
      const inverse = compensating ? inverseState(execution) : null;
      for (const change of changes) {
        service.replace(change, undo || compensating, recovery, fault);
        fault('after-file', change.path);
      }
      let revision = load(execution.semester_id).revision;
      if (inverse && JSON.parse(execution.changes_json).length) {
        const diffs = store.persist(inverse.before, inverse.next);
        revision = inverse.next.revision;
        changed(inverse.next, diffs);
      }
      const status = undo ? 'undone' : compensating ? 'recovered' : 'applied';
      const result = { executionId: id, proposalId: execution.proposal_id, semesterId: execution.semester_id, status, revision,
        files: changes.map(c => ({ path: c.path, sha256: undo || compensating ? c.baseHash : c.afterHash })) };
      store.db.prepare('UPDATE file_operations SET status=?,error_json=NULL,updated_at=? WHERE execution_id=?')
        .run(status, new Date().toISOString(), id);
      if (undo) store.db.prepare("UPDATE executions SET status='undone',undo_result_json=? WHERE id=?").run(canonical(result), id);
      else store.db.prepare('UPDATE executions SET status=?,finished_at=?,result_json=?,error_json=? WHERE id=?')
        .run(compensating ? 'failed' : 'applied', new Date().toISOString(), canonical(result),
          compensating ? canonical({ code: 'CANCELLED', message: 'Interrupted execution was compensated' }) : null, id);
      store.db.prepare('UPDATE proposals SET status=?,version=version+1 WHERE id=?')
        .run(undo ? 'undone' : compensating ? 'failed' : 'applied', execution.proposal_id);
      store.audit('user', recovery ? 'recover_files' : undo ? 'undo_files' : 'execute_files', 'execution', id);
      if (JSON.parse(execution.changes_json).length) changed(load(execution.semester_id));
      notify({ type: 'notes.changed', executionId: id, status, paths: changes.map(c => c.path) });
      return result;
    });
  }
  // The intent and time transaction commit before file IO. A crash leaves a durable recovery barrier.
  function executeFiles(input) {
    let id = null;
    try {
      const start = store.transaction(() => {
        object(input, ['id', 'revision', 'contentHash', 'idempotencyKey', 'approvalId']);
        const requestHash = hash({ kind: 'proposal', ...input });
        text(input.idempotencyKey, 200, 'idempotencyKey');
        const prior = store.db.prepare('SELECT * FROM executions WHERE idempotency_key=?').get(input.idempotencyKey);
        if (prior) {
          check(prior.request_hash === requestHash, 'Idempotency key was already used for different content');
          const journal = operation(prior.id);
          if (journal && ['active', 'needs_recovery'].includes(journal.status)) fail('NEEDS_RECOVERY', 'Execution requires recovery', { executionId: prior.id });
          if (prior.status === 'failed') fail('CONFLICT', 'Execution failed; revise and approve a new proposal');
          return { receipt: JSON.parse(prior.result_json) };
        }
        store.assertWritable();
        const row = binding(input, ['idempotencyKey', 'approvalId']);
        if (row.status !== 'approved' || row.approved_by !== 'user') fail('PERMISSION_DENIED', 'Current proposal has not been approved');
        if (!currentBase(row)) return { invalid: invalidate(row) };
        const approval = approvalRecord(input, row);
        validateFiles(row);
        const before = load(row.semester_id);
        const all = JSON.parse(row.changes_json);
        const next = actions(before, all.filter(c => c.entityType !== 'file'), true).state;
        const diffs = all.some(c => c.entityType !== 'file') ? store.persist(before, next) : [];
        const executionId = randomUUID();
        const now = new Date().toISOString();
        store.db.prepare(`INSERT INTO executions
          (id,proposal_id,semester_id,idempotency_key,request_hash,status,started_at,changes_json)
          VALUES(?,?,?,?,?,'executing',?,?)`).run(executionId, row.id, row.semester_id, input.idempotencyKey, requestHash, now, canonical(diffs));
        const items = all.filter(c => c.entityType === 'file');
        store.db.prepare("INSERT INTO file_operations VALUES(?,'apply','active',?,?,NULL,?)")
          .run(executionId, canonical(noteService().roots), canonical(items), now);
        for (const c of items) store.db.prepare('INSERT INTO file_snapshots VALUES(?,?,?,?,?,?)')
          .run(randomUUID(), executionId, c.path, c.baseHash, c.beforeBlob, now);
        store.db.prepare("UPDATE proposals SET status='executing',execution_id=?,version=version+1 WHERE id=?").run(executionId, row.id);
        store.db.prepare('UPDATE executions SET approval_id=? WHERE id=?').run(approval?.id ?? null, executionId);
        linkApproval(approval, executionId);
        store.audit('user-approved-agent', 'file_intent', 'execution', executionId);
        return { executionId };
      });
      if (start.invalid) throw start.invalid;
      if (start.receipt) return { ok: true, data: start.receipt };
      id = start.executionId;
      fault('after-intent', id);
      const data = completeFiles(id, false);
      flushEvents();
      return { ok: true, data };
    } catch (error) {
      if (!id && !(error instanceof ServiceError) && !/database is locked|database is busy/i.test(error.message)) {
        try {
          store.transaction(() => {
            const row = binding(input, ['idempotencyKey', 'approvalId']);
            if (row.status !== 'approved') return;
            const failedId = randomUUID();
            const now = new Date().toISOString();
            store.db.prepare(`INSERT INTO executions
              (id,proposal_id,semester_id,idempotency_key,request_hash,status,started_at,finished_at,error_json,changes_json)
              VALUES(?,?,?,?,?,'failed',?,?,?,'[]')`).run(failedId, row.id, row.semester_id, input.idempotencyKey,
              hash({ kind: 'proposal', ...input }), now, now, canonical(errorResult(error).error));
            store.db.prepare("UPDATE proposals SET status='failed',version=version+1 WHERE id=?").run(row.id);
            store.audit('workbench', 'mixed_execution_failed', 'execution', failedId);
          });
        } catch { /* A rolled-back intent must not disguise the original failure. */ }
      }
      return interrupted(id, error);
    }
  }
  function flushEvents() {
    const events = queued;
    queued = [];
    for (const event of events) for (const listener of listeners) {
      try { listener(event); } catch { /* Notification is not a second execution. */ }
    }
  }
  function interrupted(id, error) {
    queued = [];
    if (!id) return errorResult(error);
    try {
      store.transaction(() => {
        store.db.prepare("UPDATE file_operations SET status='needs_recovery',error_json=?,updated_at=? WHERE execution_id=? AND status IN ('active','needs_recovery')")
          .run(canonical(errorResult(error).error), new Date().toISOString(), id);
        store.audit('workbench', 'files_interrupted', 'execution', id);
      });
    } catch { /* The committed active intent remains a recovery barrier. */ }
    return errorResult(new ServiceError('NEEDS_RECOVERY', 'Operation is incomplete; resolve it before any new write',
      { executionId: id, cause: errorResult(error).error.code }));
  }
  function recoverFiles(input) {
    let id = null;
    try {
      object(input, ['executionId']);
      id = uuid(input.executionId);
      const prior = operation(id);
      if (!prior) fail('NOT_FOUND', 'File operation not found');
      if (['recovered', 'undone'].includes(prior.status)) {
        const row = store.db.prepare('SELECT * FROM executions WHERE id=?').get(id);
        return { ok: true, data: JSON.parse(prior.status === 'undone' ? row.undo_result_json : row.result_json) };
      }
      if (!['active', 'needs_recovery'].includes(prior.status)) fail('CONFLICT', 'Applied operations must use undo');
      const data = completeFiles(id, true);
      flushEvents();
      return { ok: true, data };
    } catch (error) {
      // A preflight conflict leaves all targets untouched and the durable barrier intact.
      queued = [];
      if (id && !(error instanceof ServiceError)) return interrupted(id, error);
      return errorResult(error);
    }
  }
  function undoFiles(input) {
    let id = null;
    try {
      const start = store.transaction(() => {
        object(input, ['executionId']);
        uuid(input.executionId);
        const execution = store.db.prepare('SELECT * FROM executions WHERE id=?').get(input.executionId);
        if (!execution) fail('NOT_FOUND', 'Execution not found');
        if (execution.status === 'undone') return { receipt: JSON.parse(execution.undo_result_json) };
        store.assertWritable();
        if (execution.status !== 'applied') fail('CONFLICT', 'Only applied executions can be undone');
        const journal = operation(execution.id);
        if (!journal) fail('CONFLICT', 'File execution journal is missing');
        noteService().validateRoots();
        if (journal.roots_json !== canonical(noteService().roots)) {
          fail('PERMISSION_DENIED', 'Current note roots do not match the execution journal');
        }
        const changes = JSON.parse(journal.files_json);
        noteService().preflight(changes, false, true);
        const inverse = inverseState(execution);
        if (JSON.parse(execution.changes_json).length) store.persist(inverse.before, inverse.next);
        store.db.prepare("UPDATE file_operations SET direction='undo',status='active',updated_at=? WHERE execution_id=?")
          .run(new Date().toISOString(), execution.id);
        store.audit('user', 'undo_files_intent', 'execution', execution.id);
        return { executionId: execution.id };
      });
      if (start.receipt) return { ok: true, data: start.receipt };
      id = start.executionId;
      fault('after-undo-intent', id);
      const data = completeFiles(id, false);
      flushEvents();
      return { ok: true, data };
    } catch (error) {
      if (!id && ['CONFLICT', 'EXTERNAL_CHANGE'].includes(error.code)) {
        try {
          store.transaction(() => {
            const row = store.db.prepare('SELECT proposal_id FROM executions WHERE id=?').get(input.executionId);
            if (row) {
              store.db.prepare("UPDATE proposals SET status='undo_conflict',version=version+1 WHERE id=?").run(row.proposal_id);
              store.audit('user', 'undo_files_conflict', 'execution', input.executionId);
            }
          });
        } catch { /* Keep the original conflict when diagnostic persistence fails. */ }
      }
      return interrupted(id, error);
    }
  }
  // Only the main process holds this interface. Authenticate origin with the
  // audit row, never with a caller-chosen idempotency key alone.
  const externalRows = `SELECT e.* FROM executions e
    JOIN audit_log a ON a.target_id=e.id AND a.target_type='execution'
      AND a.actor='external-mcp' AND a.action='execute'
    WHERE e.proposal_id IS NULL AND e.semester_id=?`;
  function externalState({semesterId,revision}) {
    check(store.active()===semesterId,'当前学期已变化');
    const before=load(semesterId);
    expected(before.revision,revision);
    return before;
  }
  function externalInverse(input) {
    externalState(input);
    const row=store.db.prepare(externalRows+' AND e.id=?').get(input.semesterId,uuid(input.executionId));
    check(row && row.status==='applied','找不到当前学期可撤销的 MCP 批次，或已撤销');
    try { return inverseState(row); }
    catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      check(false,'批次内容已修改、被引用或存在冲突，无法整批撤销');
    }
  }
  const mcp = Object.freeze({
    preview: reading(input=>{
      const before=externalState(input);
      const {state}=actions(before,input.changes);
      const result=preview(before,state);
      check(result.changes.length===input.changes.length,'批次中有待办未发生变化，请移除未修改项');
      return result.changes;
    }),
    commit: exposed(input=>{
      const before=externalState(input);
      const key='mcp-'+uuid(input.planId);
      const requestHash=hash({kind:'external-mcp',...input});
      check(!existingExecution(key,requestHash),'此方案已使用');
      check(input.changes.every(c=>['todo','schedule'].includes(c.entityType) &&
        ['create','update'].includes(c.op)),'MCP 仅可写入待办或日程');
      const next=actions(before,input.changes).state;
      preview(before,next);
      return commitBatch({before,next,key,requestHash,actor:'external-mcp'});
    }),
    history: reading(({semesterId,limit,planId})=>{
      check(store.active()===semesterId,'当前学期已变化');
      integer(limit,1,50,'limit');
      const args=planId!==undefined ? [semesterId,'mcp-'+uuid(planId),planId,limit] : [semesterId,limit];
      const filter=planId ? " AND (e.idempotency_key=? OR json_extract(e.undo_result_json,'$.undoPlanId')=?)" : '';
      const rows=store.db.prepare(externalRows+filter+' ORDER BY e.rowid DESC LIMIT ?').all(...args);
      return rows.map(row=>{
        const {executionId,changes,revision}=JSON.parse(row.result_json);
        return {executionId,planId:row.idempotency_key.slice(4),revision,changes,status:row.status,
          at:row.finished_at,undoPlanId:row.undo_result_json ? JSON.parse(row.undo_result_json).undoPlanId : null,
          undoRevision:row.undo_result_json ? JSON.parse(row.undo_result_json).revision : null};
      });
    }),
    previewUndo: reading(input=>{
      const {before,next}=externalInverse(input);
      return preview(before,next).changes;
    }),
    undo: exposed(input=>{
      const {before,next}=externalInverse(input);
      const inverse=store.persist(before,next);
      const result={executionId:input.executionId,undoPlanId:uuid(input.planId),status:'undone',revision:next.revision,
        changes:inverse.map(c=>({entityType:c.type,entityId:c.id,version:c.after?.version ?? null}))};
      store.db.prepare("UPDATE executions SET status='undone',undo_result_json=? WHERE id=?")
        .run(canonical(result),input.executionId);
      store.audit('external-mcp','undo','execution',input.executionId,before,next);
      changed(next,inverse);
      return result;
    }),
  });
  const trusted = {
    mcp,
    semesters: Object.freeze({
      list: reading(() => store.semesters().map(s => ({ ...s.semester, revision: s.revision, active: store.active() === s.semester.id }))),
      create: exposed((input = {}) => {
        const semester = { ...normalize('semester', input), id: randomUUID(), version: 1 };
        const next = { semester, revision: 0, courses: [], todos: [], schedules: [] };
        store.persist(null, next);
        store.setActive(semester.id);
        store.audit('user', 'create', 'semester', semester.id, null, semester);
        changed(next);
        return { ...semester, revision: next.revision };
      }),
      switch: exposed(input => {
        object(input, ['semesterId']);
        const state = load(input.semesterId);
        store.setActive(input.semesterId);
        store.audit('user', 'switch', 'semester', input.semesterId);
        notify({ type: 'semester.activeChanged', semesterId: state.semester.id });
        return { activeSemesterId: input.semesterId };
      }),
      settings: reading(input => {
        object(input, ['semesterId']);
        const state = load(input.semesterId);
        return { ...state.semester, revision: state.revision };
      }),
      updateSettings: exposed(input => {
        object(input, ['semesterId', 'expectedVersion', 'patch','expectedRevision']);
        const before = load(input.semesterId);
        expected(before.semester.version, input.expectedVersion);
        const next = clone(before);
        if (input.expectedRevision!==undefined) expected(before.revision,input.expectedRevision);
        next.semester = normalize('semester', input.patch, next.semester);
        validateState(next);
        store.persist(before, next);
        store.audit('user', 'updateSettings', 'semester', input.semesterId, before.semester, next.semester);
        changed(next);
        return { ...next.semester, revision: next.revision };
      }),
      delete: exposed(input => {
        object(input, ['semesterId', 'expectedVersion', 'expectedRevision']);
        const before = load(input.semesterId);
        expected(before.semester.version, input.expectedVersion);
        if (input.expectedRevision !== undefined) expected(before.revision, input.expectedRevision);
        check(!before.schedules.some(s=>s.timerStartedAt), '请先暂停计时再删除学期');
        check(store.semesters().length > 1, 'At least one semester must remain');
        store.persist(before, null);
        if (store.active() === input.semesterId) store.setActive(store.semesters()[0].semester.id);
        store.audit('user', 'delete', 'semester', input.semesterId, before, null);
        notify({ type: 'time.changed', semesterId: input.semesterId, deleted: true });
        return { id: input.semesterId, activeSemesterId: store.active() };
      }),
    }),
    read: reading(input => {
      object(input, ['semesterId']);
      return load(input.semesterId);
    }),
    readWithTodoCompletions: reading(input => {
      object(input, ['semesterId']);
      return load(input.semesterId, true);
    }),
    mutate: exposed(manual),
    timer: exposed(input => {
      object(input, ['semesterId', 'scheduleId', 'action', 'expectedRevision', 'idempotencyKey']);
      check(['start','pause','finish'].includes(input.action), '未知计时操作');
      const requestHash = hash({ kind: 'timer', ...input });
      const receipt = existingExecution(input.idempotencyKey, requestHash);
      if (receipt) return receipt;
      const before = load(input.semesterId);
      expected(before.revision, input.expectedRevision);
      check(store.active() === input.semesterId, '学期已切换');
      const s = before.schedules.find(row => row.id === input.scheduleId);
      check(s && !s.done && !s.failed, '仅未结束的日程可以计时');
      const now = Date.now();
      const starting = input.action === 'start';
      check(starting ? !s.timerStartedAt : !!s.timerStartedAt, '计时状态已改变');
      const after = starting ? { timerStartedAt: now } : {
        actualSeconds: s.actualSeconds + Math.max(0, Math.floor((now - s.timerStartedAt) / 1000)),
        timerStartedAt: null, done: input.action === 'finish',
      };
      const next = actions(before, [{ entityType: 'schedule', entityId: s.id,
        baseVersion: s.version, op: 'update', after }], false, true).state;
      return commitBatch({ before, next, key: input.idempotencyKey, requestHash, actor: 'user' });
    }),
    reorderTodos: exposed(input => {
      object(input, ['semesterId', 'todoType', 'orderedIds', 'expectedRevision', 'idempotencyKey']);
      check(input.todoType === 'routine', 'Only routine todos have manual ordering');
      check(Array.isArray(input.orderedIds) && input.orderedIds.length > 0, 'orderedIds must not be empty');
      check(new Set(input.orderedIds).size === input.orderedIds.length, 'Duplicate ordered IDs');
      const requestHash = hash({ kind: 'reorder', ...input });
      const receipt = existingExecution(input.idempotencyKey, requestHash);
      if (receipt) return receipt;
      const state = load(input.semesterId);
      expected(state.revision, input.expectedRevision);
      const items = state.todos.filter(t => t.todoType === 'routine').sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'zh-CN'));
      for (const id of input.orderedIds) check(items.some(t => t.id === uuid(id)), 'Ordered ID must refer to a routine todo in this semester');
      const ids = [...input.orderedIds, ...items.filter(t => !input.orderedIds.includes(t.id)).map(t => t.id)];
      const changes = ids.map((id, order) => ({ entityType: 'todo', entityId: id, op: 'update',
        baseVersion: items.find(t => t.id === id).version, after: { order } }));
      const next = actions(state, changes).state;
      return commitBatch({ before: state, next, key: input.idempotencyKey, requestHash, actor: 'user' });
    }),
    updateSchedulesByTodo: exposed(input => {
      object(input, ['semesterId', 'todoId', 'patch', 'expectedRevision', 'idempotencyKey']);
      object(input.patch, ['done', 'failed', 'important'], 'batch status patch');
      check(Object.keys(input.patch).length > 0, 'Status patch cannot be empty');
      const requestHash = hash({ kind: 'schedule-status', ...input });
      const receipt = existingExecution(input.idempotencyKey, requestHash);
      if (receipt) return receipt;
      const state = load(input.semesterId);
      expected(state.revision, input.expectedRevision);
      uuid(input.todoId);
      if (!state.todos.some(t => t.id === input.todoId)) fail('NOT_FOUND', 'Todo not found in target semester');
      const changes = state.schedules.filter(s => s.todoId === input.todoId).map(s => ({
        entityType: 'schedule', entityId: s.id, op: 'update', baseVersion: s.version, after: input.patch,
      }));
      check(changes.length > 0, 'Todo has no schedules');
      const next = actions(state, changes).state;
      return commitBatch({ before: state, next, key: input.idempotencyKey, requestHash, actor: 'user' });
    }),
    markCourseDone: exposed(input => {
      object(input, ['semesterId', 'courseId', 'date', 'done', 'expectedVersion', 'expectedRevision', 'idempotencyKey']);
      const requestHash = hash({ kind: 'course-completion', ...input });
      const receipt = existingExecution(input.idempotencyKey, requestHash);
      if (receipt) return receipt;
      const state = load(input.semesterId);
      expected(state.revision, input.expectedRevision);
      uuid(input.courseId);
      const c = state.courses.find(c => c.id === input.courseId);
      if (!c) fail('NOT_FOUND', 'Course not found in target semester');
      expected(c.version, input.expectedVersion);
      date(input.date);
      check(typeof input.done === 'boolean', 'Invalid done');
      const doneDates = input.done ? [...new Set([...c.doneDates, input.date])].sort() : c.doneDates.filter(d => d !== input.date);
      const next = actions(state, [{ entityType: 'course', entityId: c.id, op: 'update', baseVersion: c.version, after: { doneDates } }]).state;
      return commitBatch({ before: state, next, key: input.idempotencyKey, requestHash, actor: 'user' });
    }),
    repeatPreview: reading(input => {
      object(input, ['semesterId', 'plan']);
      const state=load(input.semesterId),plan=repeatPlan(input.plan);
      const parentId=randomUUID(),parent={entityType:'todo',entityId:parentId,op:'create',after:pick(plan.parent,FIELDS.todo.filter(name=>name!=='order'))};
      const base=actions(state,[parent]).state,accepted=[],items=[];
      for(const day of plan.dates) {
        const candidate={entityType:'schedule',entityId:randomUUID(),op:'create',after:{todoId:parentId,date:day,...plan.time,important:plan.parent.important}};
        try {actions(base,[candidate]);accepted.push(candidate);items.push({date:day,conflict:null});}
        catch(error) {
          if(!(error instanceof ServiceError)||error.code!=='CONFLICT')throw error;
          items.push({date:day,conflict:{code:error.code,message:error.message,...error.details}});
        }
      }
      return {semesterId:state.semester.id,revision:state.revision,from:plan.from,to:plan.to,
        startTime:plan.time.startTime,endTime:plan.time.endTime,total:items.length,available:accepted.length,
        skipped:items.length-accepted.length,items,changes:accepted.length?[parent,...accepted]:[]};
    }),
    conflicts: reading(input => {
      object(input, ['semesterId', 'candidate']);
      const state = load(input.semesterId);
      actions(state, [input.candidate]);
      return { semesterId: input.semesterId, revision: state.revision, conflict: false };
    }),
    freeSlots: reading(input => {
      object(input, ['semesterId', 'from', 'to', 'granularityMinutes', 'extraOccupied']);
      const state = load(input.semesterId);
      return { semesterId: input.semesterId, revision: state.revision,
        slots: freeSlots(state, pick(input, ['from', 'to', 'granularityMinutes', 'extraOccupied'])) };
    }),
    approve: exposed(input => {
      const row = binding(input);
      if (!['pending', 'approved'].includes(row.status)) fail('CONFLICT', 'Proposal is not awaiting approval');
      if (!currentBase(row)) return invalidate(row);
      if (fileChanges(row).length) validateFiles(row);
      if (row.status !== 'approved') {
        store.db.prepare("UPDATE proposals SET status='approved',approved_at=?,approved_by='user',version=version+1 WHERE id=?")
          .run(new Date().toISOString(), row.id);
        store.audit('user', 'approve', 'proposal', row.id);
        notify({ type: 'proposal.approved', proposalId: row.id, revision: row.revision });
      }
      return proposalView(rowFor(row.id));
    }),
    approveWithSource: exposed(input => {
      object(input, ['id', 'revision', 'contentHash', 'approval']);
      const row = binding(input, ['approval']);
      if (!['pending', 'approved'].includes(row.status)) fail('CONFLICT', 'Proposal is not awaiting approval');
      if (!currentBase(row)) return invalidate(row);
      if (fileChanges(row).length) validateFiles(row);
      const approval = input.approval;
      object(approval, ['id', 'reviewDigest', 'reviewVersion', 'approvalSource', 'mode', 'hostId',
        'sessionId', 'semesterId', 'grantGeneration', 'serviceEpoch']);
      uuid(approval.id);
      text(approval.reviewDigest, 80, 'reviewDigest');
      integer(approval.reviewVersion, 1, Number.MAX_SAFE_INTEGER, 'reviewVersion');
      text(approval.approvalSource, 80, 'approvalSource');
      check(['synthetic-validation', 'real-chat'].includes(approval.mode), 'Invalid approval mode');
      text(approval.hostId, 200, 'approval hostId');
      text(approval.sessionId, 200, 'approval sessionId');
      uuid(approval.semesterId);
      integer(approval.grantGeneration, 1, Number.MAX_SAFE_INTEGER, 'grantGeneration');
      integer(approval.serviceEpoch, 0, Number.MAX_SAFE_INTEGER, 'serviceEpoch');
      if (approval.sessionId !== row.session_id || approval.semesterId !== row.semester_id) {
        fail('PERMISSION_DENIED', 'Approval source does not match the proposal Session and semester');
      }
      const source = sourceView(row.id);
      if (!source) fail('PROPOSAL_SOURCE_UNKNOWN', 'Legacy proposal source is unknown; revise and review it again');
      if (source.origin.mode !== approval.mode || source.last.mode !== approval.mode
        || source.origin.sessionId !== approval.sessionId || source.last.hostId !== approval.hostId) {
        fail('PROPOSAL_SOURCE_STALE', 'Proposal source no longer matches the reviewed approval scope');
      }
      const now = new Date().toISOString();
      // A new human confirmation for the same revision supersedes any unused
      // approval row: the old one-time approval id can never execute later.
      supersedeApprovals(row.id, row.revision, row.content_hash);
      store.db.prepare(`INSERT INTO approvals
        (id,proposal_id,revision,content_hash,review_digest,review_version,source_mode,source_host_id,
         source_session_id,source_semester_id,grant_generation,service_epoch,approval_source,approved_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(approval.id, row.id, row.revision, row.content_hash,
        approval.reviewDigest, approval.reviewVersion, approval.mode, approval.hostId, approval.sessionId,
        approval.semesterId, approval.grantGeneration, approval.serviceEpoch, approval.approvalSource, now);
      store.db.prepare("UPDATE proposals SET status='approved',approved_at=?,approved_by='user',version=version+1 WHERE id=?")
        .run(now, row.id);
      store.audit('user', 'approve', 'proposal', row.id);
      notify({ type: 'proposal.approved', proposalId: row.id, revision: row.revision, approvalId: approval.id });
      return proposalView(rowFor(row.id));
    }),
    proposalSource: reading(input => {
      object(input, ['id']);
      const row = rowFor(input.id);
      return { id: row.id, sessionId: row.session_id, semesterId: row.semester_id,
        revision: row.revision, contentHash: row.content_hash, status: row.status, source: sourceView(row.id) };
    }),
    proposalMetadata: reading(input => {
      object(input, ['id']);
      const row = rowFor(input.id);
      return { ...baseProposalView(row), source: sourceView(row.id) };
    }),
    reject: exposed(input => {
      const row = binding(input);
      if (!['pending', 'approved'].includes(row.status)) fail('CONFLICT', 'Proposal cannot be rejected in this state');
      supersedeApprovals(row.id, row.revision, row.content_hash);
      store.db.prepare("UPDATE proposals SET status='rejected',approved_at=NULL,approved_by=NULL,version=version+1 WHERE id=?").run(row.id);
      store.audit('user', 'reject', 'proposal', row.id);
      return proposalView(rowFor(row.id));
    }),
    // Trusted human action only. It lets the reviewer withdraw their own
    // approval before execution and return the exact revision to pending so
    // the model may revise it; the previously reviewed hash never executes.
    withdraw: exposed(input => {
      const row = binding(input);
      if (row.status !== 'approved' || row.approved_by !== 'user') fail('CONFLICT', 'Only an unexecuted human approval can be withdrawn');
      if (row.execution_id) fail('CONFLICT', 'Executed proposals cannot be withdrawn');
      supersedeApprovals(row.id, row.revision, row.content_hash);
      store.db.prepare("UPDATE proposals SET status='pending',approved_at=NULL,approved_by=NULL,version=version+1 WHERE id=?").run(row.id);
      store.audit('user', 'withdraw_approval', 'proposal', row.id);
      notify({ type: 'proposal.changed', proposalId: row.id, revision: row.revision });
      return baseProposalView(rowFor(row.id));
    }),
    reviewProposal: reading(proposalReview),
    sessionProposals: reading(input => {
      object(input, ['sessionId', 'semesterId', 'statuses']);
      text(input.sessionId, 200, 'sessionId');
      uuid(input.semesterId);
      const statuses = ['pending', 'approved', 'rejected', 'invalidated', 'executing', 'applied', 'failed', 'undone', 'undo_conflict'];
      check(Array.isArray(input.statuses) && input.statuses.length > 0 && input.statuses.length <= statuses.length
        && input.statuses.every(status => statuses.includes(status)), 'Invalid proposal statuses');
      const rows = store.db.prepare(`SELECT * FROM proposals WHERE session_id=? AND semester_id=?
        AND status IN (${input.statuses.map(() => '?').join(',')}) ORDER BY created_at DESC LIMIT 100`)
        .all(input.sessionId, input.semesterId, ...input.statuses);
      return rows.map(row => {
        const preview = JSON.parse(row.preview_json), changes = JSON.parse(row.changes_json);
        return { id: row.id, sessionId: row.session_id, semesterId: row.semester_id, revision: row.revision,
          contentHash: row.content_hash, status: row.status, baseRevision: row.base_revision,
          executionId: row.execution_id, version: row.version, changeCount: changes.length,
          source: sourceView(row.id),
          preview: { summary: preview.summary || '', warnings: preview.warnings || [] } };
      });
    }),
    executionByKey: reading(input => {
      object(input, ['idempotencyKey']);
      text(input.idempotencyKey, 200, 'idempotencyKey');
      const row = store.db.prepare('SELECT * FROM executions WHERE idempotency_key=?').get(input.idempotencyKey);
      return row ? { found: true, execution: executionView(row) } : { found: false };
    }),
    undoPreview: reading(input => {
      object(input, ['executionId']);
      uuid(input.executionId);
      const row = store.db.prepare('SELECT * FROM executions WHERE id=?').get(input.executionId);
      if (!row) fail('NOT_FOUND', 'Execution not found');
      const revision = load(row.semester_id).revision;
      if (row.status === 'undone') return { executionId: row.id, proposalId: row.proposal_id,
        semesterId: row.semester_id, status: 'undone', alreadyUndone: true, undoable: false,
        conflicts: [], changes: [], changeCount: 0, revision };
      if (row.status !== 'applied') fail('CONFLICT', 'Only applied executions can be undone');
      const before = load(row.semester_id);
      const conflicts = [], changes = [], files = [];
      const journal = operation(row.id);
      if (journal) {
        try { noteService().validateRoots(); } catch { conflicts.push({ reason: 'PERMISSION_DENIED', message: 'Current note roots are unavailable or changed' }); }
        if (journal.roots_json !== canonical(noteService().roots)) {
          conflicts.push({ reason: 'PERMISSION_DENIED', message: 'Current note roots do not match the execution journal' });
        } else {
          const fileChanges = JSON.parse(journal.files_json);
          let inspected = [];
          try { inspected = noteService().inspect(fileChanges); }
          catch (error) {
            if (!(error instanceof ServiceError)) throw error;
            conflicts.push({ reason: error.code, message: error.message, details: error.details ?? {} });
          }
          for (const change of fileChanges) {
            const check = inspected.find(item => item.path === change.path) ?? null;
            files.push({ path: change.path, beforeHash: change.baseHash, afterHash: change.afterHash,
              currentHash: check?.currentHash ?? null, state: check?.state ?? 'unavailable',
              matches: check?.state === 'after' });
            if (!check || check.state !== 'after') conflicts.push({ entityType: 'file', entityId: change.path,
              reason: 'CHANGED_AFTER_EXECUTION', expectedHash: change.afterHash, currentHash: check?.currentHash ?? null });
          }
        }
      }
      for (const diff of executionDiffs(row)) {
        const current = entityList(before, diff.type).find(item => item.id === diff.id) ?? null;
        const currentVersion = store.clock(diff.id)?.version ?? null;
        const matches = canonical(current) === canonical(diff.after) && currentVersion === diff.afterClock;
        changes.push({ entityType: diff.type, entityId: diff.id,
          op: diff.before ? diff.after ? 'update' : 'delete' : 'create',
          before: diff.before ?? null, after: diff.after ?? null, current, currentVersion,
          beforeClock: diff.beforeClock, afterClock: diff.afterClock, matches });
        if (!matches) conflicts.push({ entityType: diff.type, entityId: diff.id,
          expectedVersion: diff.afterClock, currentVersion, reason: 'CHANGED_AFTER_EXECUTION' });
      }
      if (!conflicts.length) {
        try { inverseState(row); }
        catch (error) {
          if (!(error instanceof ServiceError)) throw error;
          conflicts.push({ reason: error.code, message: error.message, details: error.details ?? {} });
        }
      }
      return { executionId: row.id, proposalId: row.proposal_id, semesterId: row.semester_id,
        status: row.status, revision: before.revision, undoable: conflicts.length === 0,
        conflicts, changes, files, changeCount: changes.length + files.length,
        fileCount: files.length, result: JSON.parse(row.result_json) };
    }),
    execute: exposed(input => {
      object(input, ['id', 'revision', 'contentHash', 'idempotencyKey', 'approvalId']);
      const requestHash = hash({ kind: 'proposal', ...input });
      const receipt = existingExecution(input.idempotencyKey, requestHash);
      if (receipt) return receipt;
      const row = binding(input, ['idempotencyKey', 'approvalId']);
      if (row.status !== 'approved' || row.approved_by !== 'user') fail('PERMISSION_DENIED', 'Current proposal has not been approved');
      if (!currentBase(row)) return invalidate(row);
      const approval = approvalRecord(input, row);
      const before = load(row.semester_id);
      const next = actions(before, JSON.parse(row.changes_json)).state;
      const result = commitBatch({ before, next, key: input.idempotencyKey, requestHash, proposalId: row.id, actor: 'user-approved-agent' });
      store.db.prepare("UPDATE proposals SET status='applied',execution_id=?,version=version+1 WHERE id=?").run(result.executionId, row.id);
      store.db.prepare('UPDATE executions SET approval_id=? WHERE id=?').run(approval?.id ?? null, result.executionId);
      linkApproval(approval, result.executionId);
      notify({ type: 'proposal.executed', proposalId: row.id, executionId: result.executionId });
      return result;
    }, (error, input) => {
      if (error instanceof ServiceError || /database is locked|database is busy/i.test(error.message)) return;
      const row = binding(input, ['idempotencyKey', 'approvalId']);
      if (row.status !== 'approved') return;
      const requestHash = hash({ kind: 'proposal', ...input });
      text(input.idempotencyKey, 200, 'idempotencyKey');
      const now = new Date().toISOString();
      const id = randomUUID();
      store.db.prepare(`INSERT INTO executions
        (id,proposal_id,semester_id,idempotency_key,request_hash,status,started_at,finished_at,error_json,changes_json)
        VALUES(?,?,?,?,?,'failed',?,?,?,'[]')`).run(id, row.id, row.semester_id, input.idempotencyKey, requestHash,
        now, now, canonical(errorResult(error).error));
      store.db.prepare("UPDATE proposals SET status='failed',version=version+1 WHERE id=?").run(row.id);
      store.audit('workbench', 'execution_failed', 'execution', id);
    }),
    undo: exposed(input => {
      object(input, ['executionId']);
      uuid(input.executionId);
      const execution = store.db.prepare('SELECT * FROM executions WHERE id=?').get(input.executionId);
      if (!execution) fail('NOT_FOUND', 'Execution not found');
      if (execution.status === 'undone') return JSON.parse(execution.undo_result_json);
      if (execution.status !== 'applied') fail('CONFLICT', 'Only applied executions can be undone');
      const diffs = executionDiffs(execution);
      function conflict(message) {
        if (execution.proposal_id) store.db.prepare("UPDATE proposals SET status='undo_conflict',version=version+1 WHERE id=?").run(execution.proposal_id);
        store.audit('user', 'undo_conflict', 'execution', execution.id);
        return new ServiceError('CONFLICT', message);
      }
      if (!store.db.prepare('SELECT id FROM semesters WHERE id=?').get(execution.semester_id)) {
        return conflict('Target semester was deleted after execution');
      }
      const before = load(execution.semester_id);
      const next = clone(before);
      for (const diff of diffs) {
        const current = entityList(before, diff.type).find(e => e.id === diff.id) ?? null;
        if (canonical(current) !== canonical(diff.after) || store.clock(diff.id)?.version !== diff.afterClock) {
          return conflict('Changed entities cannot be overwritten by undo');
        }
        const list = entityList(next, diff.type);
        const index = list.findIndex(e => e.id === diff.id);
        if (index >= 0) list.splice(index, 1);
        if (diff.before) list.push(clone(diff.before));
      }
      try {
        validateState(next);
      } catch (error) {
        if (!(error instanceof ServiceError)) throw error;
        return conflict('Undo conflicts with newer business data');
      }
      const inverse = store.persist(before, next);
      const result = { executionId: execution.id, status: 'undone', revision: next.revision,
        changes: inverse.map(c => ({ entityType: c.type, entityId: c.id, version: c.after?.version ?? null })) };
      store.db.prepare("UPDATE executions SET status='undone',undo_result_json=? WHERE id=?").run(canonical(result), execution.id);
      if (execution.proposal_id) store.db.prepare("UPDATE proposals SET status='undone',version=version+1 WHERE id=?").run(execution.proposal_id);
      store.audit('user', 'undo', 'execution', execution.id, before, next);
      changed(next, inverse);
      notify({ type: 'proposal.undone', proposalId: execution.proposal_id, executionId: execution.id });
      return result;
    }),
    execution: reading(input => {
      object(input, ['executionId']);
      uuid(input.executionId);
      const row = store.db.prepare('SELECT * FROM executions WHERE id=?').get(input.executionId);
      if (!row) fail('NOT_FOUND', 'Execution not found');
      return executionView(row);
    }),
    getProposal: reading(input => {
      object(input, ['id']);
      return proposalView(rowFor(input.id));
    }),
  };
  const executeTime = trusted.execute;
  trusted.execute = input => {
    try {
      if (fileChanges(rowFor(input?.id)).length) return executeFiles(input);
      return executeTime(input);
    } catch (error) { return errorResult(error); }
  };
  const undoTime = trusted.undo;
  trusted.undo = input => {
    try { return operation(input?.executionId) ? undoFiles(input) : undoTime(input); }
    catch (error) { return errorResult(error); }
  };
  trusted.notes = Object.freeze({
    read: reading(input => { object(input, ['path']); return noteService().read(input.path); }),
    list: reading(input => { object(input, ['path']); return noteService().list(input.path); }),
  });
  trusted.recover = recoverFiles;
  trusted.recovery = reading(() => store.db.prepare("SELECT * FROM file_operations WHERE status IN ('active','needs_recovery')").all().map(row => {
    let current = null, available = false;
    try { noteService().validateRoots(); current = noteService().roots; available = true; } catch { available = false; }
    const rootsMatch = available && row.roots_json === canonical(current);
    return { executionId: row.execution_id, direction: row.direction, status: row.status, updatedAt: row.updated_at,
      files: rootsMatch ? (() => { try { return noteService().inspect(JSON.parse(row.files_json)); } catch { return []; } })() : [],
      authorizationRequired: !available, rootRequired: !rootsMatch };
  }));
  trusted.recoveryPreview = reading(input => {
    object(input, ['executionId']);
    uuid(input.executionId);
    const execution = store.db.prepare('SELECT * FROM executions WHERE id=?').get(input.executionId);
    if (!execution) fail('NOT_FOUND', 'Execution not found');
    const journal = operation(execution.id);
    if (!journal || !['active', 'needs_recovery'].includes(journal.status)) {
      fail('CONFLICT', 'Execution is not awaiting recovery');
    }
    const service = noteService();
    service.validateRoots();
    if (journal.roots_json !== canonical(service.roots)) {
      fail('PERMISSION_DENIED', 'Current note roots do not match the recovery journal');
    }
    return { executionId: execution.id, proposalId: execution.proposal_id, semesterId: execution.semester_id,
      direction: journal.direction, status: journal.status, updatedAt: journal.updated_at,
      roots: { root: service.roots.root.identity, privateRoot: service.roots.privateRoot.identity },
      files: service.inspect(JSON.parse(journal.files_json)) };
  });
  const migration = createMigration({ store, notify, fault });
  trusted.migration = Object.freeze(Object.fromEntries(Object.entries(migration)
    .map(([name, fn]) => [name, ['get', 'list', 'export'].includes(name) ? reading(fn) : exposed(fn)])));

  function createAgent({ sessionId, semesterIds, notePaths = [], source = null }) {
    text(sessionId, 200, 'sessionId');
    check(Array.isArray(semesterIds) && semesterIds.length > 0, 'Explicit semester grants are required');
    const grants = new Set(semesterIds.map(uuid));
    check(Array.isArray(notePaths), 'Explicit note grants are required');
    const noteGrants = notePaths.map(value => relative(value, true));
    let sourceInfo = null;
    if (source) {
      object(source, ['mode', 'hostId', 'generation', 'serviceEpoch']);
      check(['synthetic-validation', 'real-chat'].includes(source.mode), 'Invalid source mode');
      text(source.hostId, 200, 'source hostId');
      integer(source.generation, 1, Number.MAX_SAFE_INTEGER, 'source generation');
      integer(source.serviceEpoch, 0, Number.MAX_SAFE_INTEGER, 'source service epoch');
      sourceInfo = { mode: source.mode, hostId: source.hostId, generation: source.generation,
        serviceEpoch: source.serviceEpoch };
    }
    function recordSource(id, createOrigin = false) {
      if (!sourceInfo) return;
      const now = new Date().toISOString();
      const existing = store.db.prepare('SELECT proposal_id FROM proposal_sources WHERE proposal_id=?').get(id);
      if (!existing) {
        // Only propose may create provenance. Revising a legacy source-less
        // proposal must not fabricate an origin; it stays source-less and the
        // human approval path keeps returning PROPOSAL_SOURCE_UNKNOWN.
        if (!createOrigin) return;
        store.db.prepare(`INSERT INTO proposal_sources
          (proposal_id,origin_mode,origin_host_id,origin_generation,origin_service_epoch,origin_session_id,
           last_mode,last_host_id,last_generation,last_service_epoch,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id, sourceInfo.mode, sourceInfo.hostId, sourceInfo.generation,
          sourceInfo.serviceEpoch, sessionId, sourceInfo.mode, sourceInfo.hostId, sourceInfo.generation,
          sourceInfo.serviceEpoch, now);
      } else {
        store.db.prepare(`UPDATE proposal_sources SET last_mode=?,last_host_id=?,last_generation=?,
          last_service_epoch=?,updated_at=? WHERE proposal_id=?`).run(sourceInfo.mode, sourceInfo.hostId,
          sourceInfo.generation, sourceInfo.serviceEpoch, now, id);
      }
    }
    function fileScope(changes) {
      if (Array.isArray(changes)) for (const c of changes) {
        if (c?.entityType === 'file') noteService().scope(c.path, noteGrants);
      }
    }
    function scope(semesterId) {
      uuid(semesterId);
      if (!grants.has(semesterId)) fail('PERMISSION_DENIED', 'Semester is outside the granted scope');
    }
    function sourceAllowed(row) {
      if (!sourceInfo) return true; // P2 compatibility for source-less agents.
      const source = sourceView(row.id);
      if (!source) return true; // Legacy source-less proposal keeps P2 get/revise behavior.
      return source.origin.mode === sourceInfo.mode && source.last.mode === sourceInfo.mode
        && source.origin.sessionId === sessionId && source.last.hostId === sourceInfo.hostId;
    }
    function owned(id) {
      const row = rowFor(id);
      if (row.session_id !== sessionId) fail('PERMISSION_DENIED', 'Proposal belongs to another Session');
      if (!sourceAllowed(row)) fail('PERMISSION_DENIED', 'Proposal belongs to another mode or source host');
      scope(row.semester_id);
      fileScope(JSON.parse(row.changes_json));
      return row;
    }
    return Object.freeze({
      read: reading(input => {
        object(input, ['semesterId']);
        scope(input.semesterId);
        const { todoCompletions, ...state } = load(input.semesterId, true);
        const archived = todoArchive(todoCompletions, localDate(new Date()));
        return { ...state, todos: state.todos.filter(todo => !archived.has(todo.id)) };
      }),
      freeSlots: reading(input => {
        object(input, ['semesterId', 'from', 'to', 'granularityMinutes', 'extraOccupied']);
        scope(input.semesterId);
        const state = load(input.semesterId);
        return { semesterId: input.semesterId, revision: state.revision,
          slots: freeSlots(state, pick(input, ['from', 'to', 'granularityMinutes', 'extraOccupied'])) };
      }),
      propose: exposed(input => {
        object(input, ['semesterId', 'changes']);
        scope(input.semesterId);
        fileScope(input.changes);
        const payload = makePayload(sessionId, input.semesterId, input.changes);
        const id = randomUUID();
        const revision = 1;
        const contentHash = hash({ id, revision, ...payload });
        store.db.prepare(`INSERT INTO proposals
          (id,session_id,semester_id,revision,content_hash,status,base_revision,base_versions_json,changes_json,preview_json,created_at,version)
          VALUES(?,?,?,?,?,'pending',?,?,?,?,?,1)`).run(id, sessionId, input.semesterId, revision, contentHash,
          payload.baseRevision, canonical(payload.baseVersions), canonical(payload.changes), canonical(payload.preview), new Date().toISOString());
        saveRevision(id, revision, payload);
        recordSource(id, true);
        store.audit(sessionId, 'propose', 'proposal', id);
        notify({ type: 'proposal.created', proposalId: id, revision });
        return proposalView(rowFor(id));
      }),
      revise: exposed(input => {
        object(input, ['id', 'expectedRevision', 'changes']);
        const row = owned(input.id);
        fileProposalScope(row);
        fileScope(input.changes);
        expected(row.revision, input.expectedRevision);
        if (!['pending', 'approved', 'rejected', 'invalidated', 'failed'].includes(row.status)) fail('CONFLICT', 'Executed proposals cannot be revised');
        const payload = makePayload(sessionId, row.semester_id, input.changes);
        const revision = row.revision + 1;
        const contentHash = saveRevision(row.id, revision, payload);
        store.db.prepare(`UPDATE proposals SET revision=?,content_hash=?,status='pending',base_revision=?,
          base_versions_json=?,changes_json=?,preview_json=?,approved_at=NULL,approved_by=NULL,version=version+1 WHERE id=?`)
          .run(revision, contentHash, payload.baseRevision, canonical(payload.baseVersions), canonical(payload.changes), canonical(payload.preview), row.id);
        recordSource(row.id, false);
        store.audit(sessionId, 'revise', 'proposal', row.id);
        notify({ type: 'proposal.created', proposalId: row.id, revision });
        return proposalView(rowFor(row.id));
      }),
      getProposal: reading(input => {
        object(input, ['id']);
        const row = owned(input.id);
        fileProposalScope(row);
        return proposalView(row);
      }),
      getProposalMetadata: reading(input => {
        object(input, ['id']);
        const row = owned(input.id);
        fileProposalScope(row);
        return baseProposalView(row);
      }),
      // Main-process-only projection for a Session's durable pending draft.
      // File blobs are stripped by the broker before any model-facing output;
      // it is scoped to the granted semester and source identity.
      listProposals: reading(() => store.db.prepare(
        "SELECT * FROM proposals WHERE session_id=? AND semester_id=? AND status='pending' ORDER BY created_at DESC LIMIT 100"
      ).all(sessionId, [...grants][0])
        .filter(row => sourceAllowed(row))
        .map(baseProposalView)),

      notes: Object.freeze({
        read: reading(input => {
          object(input, ['path']);
          noteService().scope(input.path, noteGrants);
          return noteService().read(input.path);
        }),
        list: reading(input => {
          object(input, ['path']);
          return noteService().list(input.path, noteGrants);
        }),
      }),
    });
  }
  return Object.freeze({
    trusted: Object.freeze(trusted),
    createAgent,
    subscribe(listener) {
      check(typeof listener === 'function', 'Listener must be a function');
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async backupTo(filename) {
      try { return { ok: true, data: { pages: await store.backupTo(filename) } }; }
      catch (error) { return errorResult(error); }
    },
    close: () => store.close(),
  });
}

function sortedTodos(state, today, sortBy = 'priority', todoType = 'normal') {
  date(today);
  check(['priority', 'urgency', 'importance'].includes(sortBy), 'Invalid sorting mode');
  check(['normal', 'routine', 'undated'].includes(todoType), 'Invalid todoType');
  const counts = scheduleCounts(state.schedules);
  const result = state.todos.filter(t => t.todoType === todoType).map(t => {
    const item = counts.get(t.id) ?? emptyScheduleCounts;
    return { ...t, scores: score(t, today), effectiveDone: todoIsDone(t, item), ...item };
  });
  return result.sort((a, b) => Number(b.pinned) - Number(a.pinned)
    || (todoType === 'routine' ? a.order - b.order : Number(a.effectiveDone) - Number(b.effectiveDone)
      || b.scores[sortBy] - a.scores[sortBy]
      || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))
    || a.title.localeCompare(b.title, 'zh-CN'));
}

module.exports = { createTimeWorkbench, sortedTodos };
