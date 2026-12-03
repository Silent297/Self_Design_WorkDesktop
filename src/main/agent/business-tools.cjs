// Main-process-only bridge between the official Agent tool loop and the
// already-approved P2/P4 services. The model only sees fixed, narrow tool
// definitions; grants and all approval/execution capability stay here.
const { createHash } = require('node:crypto');
const fs = require('node:fs'), path = require('node:path');
const { fail, object, canonical } = require('../time/rules.cjs');
const { scheduleCounts, todoIsDone } = require('../time/todo-retention.cjs');
const ensure = (condition, code) => { if (!condition) fail(code); };
const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
const MAX_CHANGES = 128, MAX_OUTPUT = 64 * 1024, MAX_RECEIPT = 128 * 1024, MAX_RECEIPT_TOTAL = 8 * 1024 * 1024, MAX_RECEIPTS = 2048;
const ENTITY_TYPES = new Set(['course', 'todo', 'schedule']);
const OPS = new Set(['create', 'update', 'delete']);
const FORBIDDEN = new Set(['approve', 'approved', 'approval', 'execute', 'executed', 'undo', 'sandbox_permissions',
  'sessionid', 'hostid', 'grantid', 'grant', 'status', 'path', 'root', 'token', 'sql', 'eval', 'requestid']);
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const timeChange = schema({
  entityType: { type: 'string', enum: ['course', 'todo', 'schedule'] },
  op: { type: 'string', enum: ['create', 'update', 'delete'] },
  entityId: { type: 'string', description: 'Existing entity ID for update or delete. Omit for create.' },
  baseVersion: { type: 'integer', minimum: 1, description: 'Current version for update or delete. Omit for create.' },
  after: { type: 'object', additionalProperties: true, description: 'Fields to create or update. A schedule create needs todoId, date (YYYY-MM-DD), startPeriod, endPeriod, and optionally startTime and endTime (HH:mm). Omit for delete.' },
}, ['entityType', 'op']);
const timeChanges = (minItems = 1) => ({ type: 'array', maxItems: MAX_CHANGES, minItems, items: timeChange });
const spec = (name, description, properties, required) => ({
  name, description, parameters: schema(properties, required),
  output: { schema: { type: 'object', additionalProperties: true } },
});
const TOOL_SPECS = Object.freeze([
  spec('time_read_semester', 'Read the authorized semester metadata and data revision (logical id time.readSemester).',
    { semesterId: { type: 'string' } }, []),
  spec('time_read_courses', 'Read bounded courses in the authorized semester/time range (logical id time.readCourses).',
    { semesterId: { type: 'string' }, week: { type: 'integer', minimum: 1, maximum: 30 } }, []),
  spec('time_read_todos', 'Read bounded todos outside the recycle bin. Use status incomplete to plan outstanding tasks; effectiveDone accounts for linked schedules.',
    { semesterId: { type: 'string' }, type: { type: 'string', enum: ['normal', 'routine', 'undated'] },
      status: { type: 'string', enum: ['incomplete', 'completed'] } }, []),
  spec('time_read_schedules', 'Read bounded schedules in the authorized semester/date range (logical id time.readSchedules).',
    { semesterId: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } }, []),
  spec('time_free_slots', 'Read free slots inside the authorized semester/date range (logical id time.freeSlots).',
    { semesterId: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, granularityMinutes: { type: 'integer', minimum: 5, maximum: 240 } }, ['from', 'to']),
  spec('time_propose_changes', 'Create an unapproved pending proposal. Never changes business data (logical id time.proposeChanges).',
    { semesterId: { type: 'string' }, changes: timeChanges() }, ['changes']),
  spec('time_revise_proposal', 'Revise an unapproved pending proposal and invalidate any prior approval (logical id proposal.revise).',
    { id: { type: 'string' }, expectedRevision: { type: 'integer', minimum: 1 }, changes: timeChanges() }, ['id', 'expectedRevision', 'changes']),
  spec('time_get_proposal', 'Read an owned proposal and its safe preview; never approves or executes (logical id proposal.get).',
    { id: { type: 'string' } }, ['id']),
  spec('notes_list', 'List only explicitly selected note files and their hashes (logical id notes.list).', {}, []),
  spec('notes_read', 'Read one explicitly selected note file with a bounded body (logical id notes.read).',
    { path: { type: 'string', maxLength: 1024 } }, ['path']),
  spec('notes_propose_changes', 'Create a pending update proposal for explicitly authorized note files; never writes files (logical id notes.proposeChanges).',
    { files: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'object' } } }, ['files']),
  spec('notes_revise_proposal', 'Revise a pending file-only note proposal; old approvals are invalidated (logical id notes.reviseProposal).',
    { id: { type: 'string' }, expectedRevision: { type: 'integer', minimum: 1 },
      files: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'object' } } }, ['id', 'expectedRevision', 'files']),
  spec('notes_get_proposal', 'Read an owned file or mixed proposal without file bodies; never approves or executes (logical id notes.getProposal).',
    { id: { type: 'string' } }, ['id']),
  spec('workbench_propose_mixed', 'Create one pending proposal containing time changes and explicitly authorized note updates; never writes (logical id workbench.proposeMixed).',
    { semesterId: { type: 'string' },
      timeChanges: timeChanges(0),
      files: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'object' } } }, ['timeChanges', 'files']),
  spec('workbench_revise_mixed', 'Replace a pending mixed proposal with time changes and authorized note updates; invalidates prior approval.',
    { id: { type: 'string' }, expectedRevision: { type: 'integer', minimum: 1 },
      timeChanges: timeChanges(0),
      files: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'object' } } }, ['id', 'expectedRevision', 'timeChanges', 'files']),
]);
const byName = new Map(TOOL_SPECS.map(item => [item.name, item]));
const exact = (input, allowed) => { object(input, allowed); return input; };
const capped = (values, limit = 500) => ({ values: values.slice(0, limit), truncated: values.length > limit });
function clip(value, limit = 16000) {
  if (typeof value !== 'string' || value.length <= limit) return value;
  const chars = Array.from(value).slice(0, limit).join('');
  return chars;
}
function trim(value, depth = 0, state = { truncated: false }) {
  if (depth > 6) { state.truncated = true; return null; }
  if (typeof value === 'string') {
    if (value.length > 16000) state.truncated = true;
    return clip(value);
  }
  if (Array.isArray(value)) {
    if (value.length > 500) state.truncated = true;
    return value.slice(0, 500).map(item => trim(item, depth + 1, state));
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length > 64) state.truncated = true;
    const result = {};
    for (const key of keys.slice(0, 64)) {
      result[key] = trim(value[key], depth + 1, state);
    }
    return result;
  }
  return value;
}
const MANDATORY_OUTPUT = new Set(['id', 'revision', 'status', 'baseRevision', 'canonicalContentHash', 'canonicalHashScope', 'previewDigest', 'previewTruncated', 'changeCount', 'baseVersionCount', 'approved', 'capabilities']);
function byteLength(value) { return Buffer.byteLength(JSON.stringify(value), 'utf8'); }
function clipUtf8(value, limit) {
  if (value.length <= limit) return value;
  let result = '';
  for (const char of value) { if (Buffer.byteLength(result + char, 'utf8') > limit) break; result += char; }
  return result;
}
function boundedText(value, limit) {
  if (typeof value !== 'string') return { value: '', truncated: false };
  const clipped = clipUtf8(value, limit);
  return { value: clipped, truncated: clipped.length !== value.length };
}
function finalize(value, budget = MAX_OUTPUT) {
  const state = { truncated: false };
  let result = trim(value, 0, state);
  if (state.truncated && result && typeof result === 'object' && !Array.isArray(result)) result.truncated = true;
  const fit = obj => {
    if (byteLength(obj) <= budget) return obj;
    if (Array.isArray(obj)) {
      let list = obj;
      while (list.length > 1 && byteLength(list) > budget) list = list.slice(0, Math.max(1, Math.floor(list.length / 2)));
      return list;
    }
    if (obj && typeof obj === 'object') {
      const output = { ...obj };
      const keys = Object.keys(output).filter(key => !MANDATORY_OUTPUT.has(key))
        .sort((a, b) => byteLength(output[b]) - byteLength(output[a]));
      for (const key of keys) {
        delete output[key];
        if (byteLength(output) <= budget) return { ...output, truncated: true, omitted: true };
      }
      for (const key of Object.keys(output)) {
        if (typeof output[key] === 'string') output[key] = clipUtf8(output[key], Math.max(1, Math.floor(budget / 4)));
        else if (Array.isArray(output[key])) output[key] = output[key].slice(0, 1);
        else if (output[key] && typeof output[key] === 'object') output[key] = {};
      }
      const compact = { ...output, truncated: true, omitted: true };
      return byteLength(compact) <= budget ? compact : { truncated: true, omitted: true };
    }
    return obj;
  };
  result = fit(result);
  return result;
}
function checkForbidden(value, depth = 0) {
  if (depth > 8 || value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    ensure(!FORBIDDEN.has(key.toLowerCase()), 'PERMISSION_DENIED');
    checkForbidden(child, depth + 1);
  }
}
function validateChanges(changes, allowEmpty = false) {
  ensure(Array.isArray(changes) && (allowEmpty || changes.length > 0) && changes.length <= MAX_CHANGES, 'VALIDATION_ERROR');
  for (const change of changes) {
    ensure(change && typeof change === 'object' && !Array.isArray(change), 'VALIDATION_ERROR');
    checkForbidden(change);
    ensure(ENTITY_TYPES.has(change.entityType), 'PERMISSION_DENIED');
    ensure(OPS.has(change.op), 'PERMISSION_DENIED');
    ensure(Object.keys(change).every(key => ['entityType', 'entityId', 'op', 'baseVersion', 'after'].includes(key)), 'VALIDATION_ERROR');
    if (change.op === 'create') {
      ensure(change.entityId === undefined && change.baseVersion === undefined && change.after && typeof change.after === 'object', 'VALIDATION_ERROR');
    } else {
      ensure(typeof change.entityId === 'string' && Number.isSafeInteger(change.baseVersion), 'VALIDATION_ERROR');
      if (change.op === 'delete') ensure(change.after === undefined, 'VALIDATION_ERROR');
      else ensure(change.after && typeof change.after === 'object', 'VALIDATION_ERROR');
    }
  }
}
function validateFileInputs(files) {
  ensure(Array.isArray(files) && files.length > 0 && files.length <= 32, 'VALIDATION_ERROR');
  for (const file of files) {
    ensure(file && typeof file === 'object' && !Array.isArray(file), 'VALIDATION_ERROR');
    ensure(Object.keys(file).every(key => ['path', 'after'].includes(key)), 'VALIDATION_ERROR');
    ensure(typeof file.path === 'string' && file.path.length > 0 && file.path.length <= 1024 && file.path.isWellFormed(), 'VALIDATION_ERROR');
    ensure(typeof file.after === 'string' && file.after.isWellFormed() && Buffer.byteLength(file.after, 'utf8') <= 4 * 1024 * 1024, 'VALIDATION_ERROR');
  }
}
function publicFileProposal(view, currentRevision = null) {
  ensure(view && typeof view === 'object' && !Array.isArray(view), 'INVALID_EVIDENCE');
  ensure(view.status === 'pending', 'CONFLICT');
  const fullChanges = Array.isArray(view.changes) ? view.changes : [];
  const timeChanges = fullChanges.filter(change => change?.entityType !== 'file');
  const files = fullChanges.filter(change => change?.entityType === 'file').map(change => ({
    path: change.path ?? change.entityId, op: change.op, baseHash: change.baseHash,
    afterHash: change.afterHash, encoding: change.encoding, newline: change.newline,
  }));
  ensure(files.length > 0, 'PERMISSION_DENIED');
  const stale = Number.isSafeInteger(currentRevision) && view.baseRevision !== currentRevision;
  const output = { id: view.id, revision: view.revision, status: 'pending', baseRevision: view.baseRevision,
    currentRevision, canonicalContentHash: view.contentHash, canonicalHashScope: 'p2-full-canonical',
    stale: !!stale, baseRevisionStale: !!stale, requiresRevalidation: !!stale,
    changeCount: fullChanges.length, timeChangeCount: timeChanges.length, fileCount: files.length,
    files, changes: timeChanges.slice(0, MAX_CHANGES).map(change => trim(change)),
    preview: { summary: clipUtf8(String(view.preview?.summary || ''), 4000),
      warnings: trim((view.preview?.warnings || []).slice(0, 32)) },
    approved: false, capabilities: { approve: false, execute: false, undo: false } };
  return finalize(output);
}
function publicProposal(view, currentRevision = null) {
  ensure(view && typeof view === 'object' && !Array.isArray(view), 'INVALID_EVIDENCE');
  ensure(view.status === 'pending', 'CONFLICT');
  ensure(!Array.isArray(view.changes) || view.changes.every(change => change?.entityType !== 'file'), 'PERMISSION_DENIED');
  const fullChanges = Array.isArray(view.changes) ? view.changes : [];
  const fullBase = view.baseVersions && typeof view.baseVersions === 'object' ? view.baseVersions : {};
  const stale = Number.isSafeInteger(currentRevision) && view.baseRevision !== currentRevision;
  const changes = fullChanges.slice(0, MAX_CHANGES).map(change => trim(change));
  const preview = { summary: clipUtf8(String(view.preview?.summary || ''), 4000), warnings: trim((view.preview?.warnings || []).slice(0, 32)) };
  const output = {
    id: view.id, revision: view.revision, status: 'pending', baseRevision: view.baseRevision, currentRevision,
    canonicalContentHash: view.contentHash, canonicalHashScope: 'p2-full-canonical',
    previewDigest: '0'.repeat(64), previewTruncated: fullChanges.length > changes.length,
    baseVersionsOmitted: Object.keys(fullBase).length > 0,
    stale: !!stale, baseRevisionStale: !!stale, requiresRevalidation: !!stale,
    changeCount: fullChanges.length, baseVersionCount: Object.keys(fullBase).length,
    changes, preview, approved: false, capabilities: { approve: false, execute: false, undo: false },
  };
  const actual = finalize(output);
  actual.previewTruncated = !!(actual.truncated || actual.omitted || actual.previewTruncated || (Array.isArray(actual.changes) && actual.changes.length < fullChanges.length));
  const withoutDigest = { ...actual };
  delete withoutDigest.previewDigest;
  actual.previewDigest = digest(withoutDigest);
  return actual;
}

function createBusinessTools({ getTime, getNotes, getScope, getServiceEpoch = () => null, notify = () => {}, receiptDirectory = null }) {
  ensure(typeof getTime === 'function' && typeof getNotes === 'function', 'Business services are required');
  const grants = new Map(), agents = new Map(), epochs = new Map(), receipts = new Map(), inflight = new Map();
  let receiptRootIdentity = null;
  const key = (mode, sessionId) => `${mode}:${sessionId}`;
  const scopeKey = () => { try { return getScope?.() ?? 'synthetic'; } catch { return null; } };
  const unwrap = result => {
    if (!result?.ok) fail(result?.error?.code || 'INTERNAL');
    return result.data;
  };
  const serviceEpoch = () => { try { return getServiceEpoch?.() ?? null; } catch { return null; } };
  function stateOf(grant) { return unwrap(getTime().state({ semesterId: grant.semesterId })); }
  function agentOf(grant) {
    const k = key(grant.mode, grant.sessionId), cached = agents.get(k);
    if (cached && cached.generation === grant.generation) return cached.agent;
    const factory = getTime().createAgent;
    ensure(typeof factory === 'function', 'Agent business tools are unavailable');
    const agent = factory({ sessionId: grant.sessionId, semesterIds: [grant.semesterId], notePaths: grant.notePaths,
      source: { mode: grant.mode, hostId: grant.hostId, generation: grant.generation,
        serviceEpoch: grant.serviceEpoch } });
    ensure(agent && !['approve', 'execute', 'undo'].some(name => Object.hasOwn(agent, name)), 'Unsafe agent capability');
    agents.set(k, { agent, generation: grant.generation });
    return agent;
  }
  function grantFor(context) {
    ensure(context && context.hostId && context.sessionId && ['synthetic-validation', 'real-chat'].includes(context.mode), 'PERMISSION_DENIED');
    const grant = grants.get(key(context.mode, context.sessionId));
    if (!grant) fail('PERMISSION_DENIED');
    ensure(grant.hostId === context.hostId && grant.mode === context.mode && grant.sessionId === context.sessionId, 'PERMISSION_DENIED');
    ensure(grant.epoch === epochs.get(key(grant.mode, grant.sessionId)), 'AUTHORIZATION_STALE');
    ensure(scopeKey() === grant.modelScope, 'MODEL_CONFIG_CHANGED');
    ensure(serviceEpoch() === grant.serviceEpoch, 'AUTHORIZATION_STALE');
    return grant;
  }
  function baseState(grant, read = stateOf) {
    if (grant.noteRoot) {
      let identity, token;
      try { identity = getNotes().roots.root.identity; } catch { fail('PERMISSION_DENIED'); }
      ensure(identity === grant.noteRoot, 'PERMISSION_DENIED');
      if (grant.noteToken !== null) {
        try { token = getNotes().token; } catch { fail('PERMISSION_DENIED'); }
        ensure(token === grant.noteToken, 'PERMISSION_DENIED');
      }
    }
    const state = read(grant);
    ensure(state.semester?.id === grant.semesterId, 'STALE_VERSION');
    return state;
  }
  function current(grant, read) {
    const state = baseState(grant, read);
    ensure(state.revision === grant.revision, 'STALE_VERSION');
    return state;
  }
  function assertNote(grant, inputPath) {
    ensure(typeof inputPath === 'string' && inputPath.length <= 1024 && inputPath.isWellFormed(), 'VALIDATION_ERROR');
    ensure(grant.notePathSet.has(inputPath), 'PERMISSION_DENIED');
    const expected = grant.noteHashes.get(inputPath);
    ensure(typeof expected === 'string', 'PERMISSION_DENIED');
    const note = getNotes().read(inputPath);
    ensure(note.sha256 === expected, 'EXTERNAL_CHANGE');
    return note;
  }
  function fileInputs(grant, files) {
    validateFileInputs(files);
    ensure(grant.noteRoot && grant.notePaths.length > 0, 'PERMISSION_DENIED');
    const notes = getNotes();
    const paths = new Set();
    return files.map(file => {
      const rel = notes.scope(file.path, grant.notePaths);
      ensure(grant.notePathSet.has(rel) && !paths.has(rel), 'PERMISSION_DENIED');
      paths.add(rel);
      const current = notes.read(rel);
      ensure(current.sha256 === grant.noteHashes.get(rel), 'EXTERNAL_CHANGE');
      return { entityType: 'file', path: rel, op: 'update', baseHash: current.sha256, after: file.after };
    });
  }
  function fileScopeAllowed(view, grant) {
    const files = (view?.changes || []).filter(change => change?.entityType === 'file');
    if (!files.length) return true;
    if (!grant.noteRoot || !grant.notePaths.length) return false;
    return files.every(change => {
      const path = change.path ?? change.entityId;
      return grant.notePathSet.has(path);
    });
  }
  function innerRange(grant, from, to) {
    const start = from || grant.from, end = to || grant.to;
    ensure(typeof start === 'string' && typeof end === 'string' && start <= end, 'VALIDATION_ERROR');
    ensure(start >= grant.from && end <= grant.to, 'PERMISSION_DENIED');
    return { from: start, to: end };
  }
  function grantScope(grant) {
    return { mode: grant.mode, hostId: grant.hostId, sessionId: grant.sessionId, semesterId: grant.semesterId,
      from: grant.from, to: grant.to, revision: grant.revision, notePaths: grant.notePaths,
      noteHashes: Object.fromEntries(grant.noteHashes), noteRoot: grant.noteRoot,
      noteToken: grant.noteToken, noteGeneration: grant.noteGeneration,
      modelScope: grant.modelScope, serviceEpoch: grant.serviceEpoch, generation: grant.generation, epoch: grant.epoch };
  }
  function assertLive(context) { ensure(!context?.signal?.aborted, 'CANCELLED'); }
  function receiptRoot(directory) {
    fs.mkdirSync(directory, { recursive: true });
    const stat = fs.lstatSync(directory);
    ensure(stat.isDirectory() && !stat.isSymbolicLink(), 'RECEIPT_CORRUPT');
    const identity = `${stat.dev}:${stat.ino}`;
    if (receiptRootIdentity === null) receiptRootIdentity = identity;
    ensure(receiptRootIdentity === identity, 'RECEIPT_CORRUPT');
    return stat;
  }
  function fsyncDirectory(directory) {
    try { const fd = fs.openSync(directory, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
    catch { /* Windows does not support directory fsync; file fsync+rename remains the guarantee we can actually make. */ }
  }
  function writeAtomic(directory, file, value) {
    receiptRoot(directory);
    ensure(Buffer.byteLength(JSON.stringify(value)) <= MAX_RECEIPT, 'RECEIPT_LIMIT');
    const temporary = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
    let renamed = false, original;
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(value)); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      fs.renameSync(temporary, file); renamed = true;
      fsyncDirectory(directory);
    } catch (error) {
      original = error;
      throw error;
    } finally {
      if (!renamed) {
        try { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
        catch (cleanup) {
          throw Object.assign(new Error('RECEIPT_CLEANUP_FAILED'), { code: 'RECEIPT_CLEANUP_FAILED', cause: original || cleanup });
        }
      }
    }
  }
  async function receipt(grant, context, name, input, create) {
    ensure(typeof context.callId === 'string' && context.callId.length > 0 && context.callId.length <= 200, 'REQUEST_UNKNOWN');
    const rootCallId = typeof context.rootCallId === 'string' && context.rootCallId ? context.rootCallId : context.callId;
    const provenance = { callId: context.callId, rootCallId, requestId: typeof context.requestId === 'string' ? context.requestId : null };
    const operationKey = `${grant.mode}:${grant.sessionId}:${name}:${context.callId}:${rootCallId}`;
    const scope = { ...grantScope(grant), provenance }, scopeHash = digest(scope);
    const requestHash = digest({ name, input, scope });
    const running = inflight.get(operationKey);
    if (running) {
      ensure(running.scopeHash === scopeHash, 'AUTHORIZATION_STALE');
      ensure(running.requestHash === requestHash, 'REQUEST_MISMATCH');
      return running.promise;
    }
    const work = (async () => {
      if (receiptDirectory) {
        receiptRoot(receiptDirectory);
        const names = fs.readdirSync(receiptDirectory).filter(name => name.endsWith('.json'));
        const totalBytes = fs.readdirSync(receiptDirectory).reduce((sum, name) => { const s = fs.lstatSync(path.join(receiptDirectory, name)); return sum + (s.isFile() ? s.size : 0); }, 0);
        const fileKey = digest({ operationKey }), file = path.join(receiptDirectory, fileKey + '.json');
        if (!fs.existsSync(file)) { ensure(names.length < MAX_RECEIPTS && totalBytes < MAX_RECEIPT_TOTAL, 'RECEIPT_LIMIT'); }
        if (fs.existsSync(file)) {
          const info = fs.lstatSync(file);
          ensure(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.size <= MAX_RECEIPT, 'RECEIPT_CORRUPT');
          let bytes;
          const fd = fs.openSync(file, 'r');
          try { const opened = fs.fstatSync(fd); ensure(opened.dev === info.dev && opened.ino === info.ino && opened.nlink === 1 && opened.size === info.size, 'RECEIPT_CORRUPT');
            bytes = Buffer.alloc(info.size); let offset = 0; while (offset < bytes.length) { const n = fs.readSync(fd, bytes, offset, bytes.length - offset, null); if (!n) break; offset += n; }
            ensure(offset === bytes.length, 'RECEIPT_CORRUPT');
          } finally { fs.closeSync(fd); }
          let previous;
          try { previous = JSON.parse(bytes.toString('utf8')); } catch { fail('RECEIPT_CORRUPT'); }
          ensure(previous && previous.version === 1 && previous.operationKey === operationKey
            && typeof previous.requestHash === 'string' && ['pending', 'done'].includes(previous.status)
            && previous.scope && previous.callId === context.callId, 'RECEIPT_CORRUPT');
          const { checksum, ...payload } = previous;
          ensure(typeof checksum === 'string' && checksum === digest(payload), 'RECEIPT_CORRUPT');
          ensure(canonical(previous.scope) === canonical(scope), 'AUTHORIZATION_STALE');
          ensure(previous.requestHash === requestHash, 'REQUEST_MISMATCH');
          if (previous.status === 'pending') fail('REQUEST_UNKNOWN');
          current(grant);
          return previous.value;
        }
        const pendingRecord = { version: 1, operationKey, callId: context.callId, rootCallId, requestId: provenance.requestId, requestHash, scope, status: 'pending', createdAt: new Date().toISOString() };
        writeAtomic(receiptDirectory, file, { ...pendingRecord, checksum: digest(pendingRecord) });
        const value = create();
        current(grant);
        ensure(!context.signal?.aborted, 'CANCELLED');
        ensure(Buffer.byteLength(JSON.stringify(value)) <= MAX_RECEIPT, 'OUTPUT_LIMIT');
        const doneRecord = { version: 1, operationKey, callId: context.callId, rootCallId, requestId: provenance.requestId, requestHash, scope, status: 'done', value, createdAt: new Date().toISOString() };
        writeAtomic(receiptDirectory, file, { ...doneRecord, checksum: digest(doneRecord) });
        return value;
      }
      const previous = receipts.get(operationKey);
      if (previous) {
        ensure(previous.requestHash === requestHash && canonical(previous.scope) === canonical(scope), 'AUTHORIZATION_STALE');
        if (previous.status === 'pending') fail('REQUEST_UNKNOWN');
        current(grant);
        return previous.value;
      }
      receipts.set(operationKey, { requestHash, scope, status: 'pending' });
      const value = create();
      current(grant);
      ensure(!context.signal?.aborted, 'CANCELLED');
      receipts.set(operationKey, { requestHash, scope, status: 'done', value });
      return value;
    })();
    inflight.set(operationKey, { scopeHash, requestHash, promise: work });
    try { return await work; } finally { inflight.delete(operationKey); }
  }
  async function authorize(input) {
    exact(input, ['mode', 'hostId', 'sessionId', 'semesterId', 'from', 'to', 'notePaths', 'modelScope', 'serviceEpoch']);
    ensure(['synthetic-validation', 'real-chat'].includes(input.mode) && typeof input.hostId === 'string'
      && /^session-[a-f0-9-]{36}$/.test(input.sessionId || '') && typeof input.semesterId === 'string'
      && Number.isSafeInteger(input.serviceEpoch) && Array.isArray(input.notePaths)
      && input.notePaths.every(path => typeof path === 'string'), 'VALIDATION_ERROR');
    const time = getTime();
    const state = unwrap(time.state({ semesterId: input.semesterId }));
    ensure(state.semester?.id === input.semesterId, 'NOT_FOUND');
    const from = input.from || state.semester.firstWeekMonday || new Date().toISOString().slice(0, 10);
    const base = new Date(`${from}T00:00:00Z`), endDate = new Date(base.getTime() + Math.max(1, state.semester.totalWeeks || 1) * 7 * 86400000 - 86400000);
    const to = input.to || endDate.toISOString().slice(0, 10);
    ensure(/^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to && from >= state.semester.firstWeekMonday, 'VALIDATION_ERROR');
    const notePaths = [...new Set(input.notePaths)];
    const noteHashes = new Map(), notes = notePaths.length ? getNotes() : null;
    const noteRoot = notes ? notes.roots.root.identity : null;
    const noteToken = notes ? (notes.token ?? null) : null;
    const noteGeneration = notes ? (notes.generation ?? null) : null;
    for (const notePath of notePaths) {
      ensure(notePath.length <= 1024 && notePath.isWellFormed() && /\.md$/i.test(notePath), 'VALIDATION_ERROR');
      const note = notes.read(notePath);
      ensure(note && note.sha256, 'NOT_FOUND');
      noteHashes.set(notePath, note.sha256);
    }
    const k = key(input.mode, input.sessionId), epoch = (epochs.get(k) || 0) + 1;
    epochs.set(k, epoch);
    agents.delete(k);
    const grant = { mode: input.mode, hostId: input.hostId, sessionId: input.sessionId, semesterId: input.semesterId,
      from, to, notePaths, noteHashes, notePathSet: new Set(notePaths), noteRoot, noteToken, noteGeneration,
      revision: state.revision, modelScope: input.modelScope ?? scopeKey(), serviceEpoch: input.serviceEpoch,
      epoch, generation: epoch, proposals: [] };
    grants.set(k, grant);
    notify({ type: 'authorization.changed', mode: grant.mode, sessionId: grant.sessionId, granted: true });
    return status({ mode: grant.mode, sessionId: grant.sessionId });
  }
  function status(input) {
    exact(input, ['mode', 'sessionId']);
    const grant = grants.get(key(input.mode, input.sessionId));
    return grant ? { granted: true, mode: grant.mode, hostId: grant.hostId, sessionId: grant.sessionId,
      semesterId: grant.semesterId, from: grant.from, to: grant.to, noteCount: grant.notePaths.length,
      revision: grant.revision, epoch: grant.epoch, generation: grant.generation, proposals: [...grant.proposals] } : { granted: false, mode: input.mode, sessionId: input.sessionId };
  }
  function revokeMode(mode) {
    ensure(['synthetic-validation', 'real-chat'].includes(mode), 'INVALID_REQUEST');
    for (const k of [...grants.keys()]) if (k.startsWith(`${mode}:`)) {
      epochs.set(k, (epochs.get(k) || 0) + 1); grants.delete(k); agents.delete(k);
    }
    notify({ type: 'authorization.changed', mode, granted: false });
    return { revoked: true };
  }
  function revoke(input) {
    exact(input, ['mode', 'sessionId']);
    const k = key(input.mode, input.sessionId);
    if (!grants.has(k)) return { revoked: false };
    epochs.set(k, (epochs.get(k) || 0) + 1); grants.delete(k); agents.delete(k);
    notify({ type: 'authorization.changed', mode: input.mode, sessionId: input.sessionId, granted: false });
    return { revoked: true };
  }
  async function execute(context, name, input = {}) {
    let grant;
    try {
      assertLive(context);
      ensure(byName.has(name), 'PERMISSION_DENIED');
      grant = grantFor(context);
      const readState = name === 'time_read_todos'
        ? scope => unwrap(agentOf(scope).read({ semesterId: scope.semesterId })) : stateOf;
      const state = name === 'time_get_proposal' ? baseState(grant) : current(grant, readState);
      let value;
      if (name === 'time_read_semester') {
        exact(input, ['semesterId']); ensure(input.semesterId === undefined || input.semesterId === grant.semesterId, 'PERMISSION_DENIED');
        value = { semesterId: grant.semesterId, revision: state.revision, from: grant.from, to: grant.to,
          semester: state.semester, source: 'time.workbench', scope: 'authorized-semester' };
      } else if (name === 'time_read_courses') {
        exact(input, ['semesterId', 'week']); ensure(input.semesterId === undefined || input.semesterId === grant.semesterId, 'PERMISSION_DENIED');
        let courses = state.courses;
        if (input.week !== undefined) {
          ensure(Number.isSafeInteger(input.week) && input.week >= 1 && input.week <= state.semester.totalWeeks, 'VALIDATION_ERROR');
          courses = courses.filter(c => c.startWeek <= input.week && c.endWeek >= input.week);
        }
        const limited = capped(courses);
        value = { semesterId: grant.semesterId, revision: state.revision, source: 'time.workbench', courses: limited.values, truncated: limited.truncated };
      } else if (name === 'time_read_todos') {
        exact(input, ['semesterId', 'type', 'status']); ensure(input.semesterId === undefined || input.semesterId === grant.semesterId, 'PERMISSION_DENIED');
        if (input.type !== undefined) ensure(['normal', 'routine', 'undated'].includes(input.type), 'VALIDATION_ERROR');
        if (input.status !== undefined) ensure(['incomplete', 'completed'].includes(input.status), 'VALIDATION_ERROR');
        const counts = scheduleCounts(state.schedules);
        const matching = state.todos.filter(todo => input.type === undefined || todo.todoType === input.type)
          .map(todo => ({ ...todo, effectiveDone: todoIsDone(todo, counts.get(todo.id)) }))
          .filter(todo => input.status === undefined || todo.effectiveDone === (input.status === 'completed'));
        const limited = capped(matching);
        value = { semesterId: grant.semesterId, revision: state.revision, source: 'time.workbench', todos: limited.values, truncated: limited.truncated };
      } else if (name === 'time_read_schedules') {
        exact(input, ['semesterId', 'from', 'to']); ensure(input.semesterId === undefined || input.semesterId === grant.semesterId, 'PERMISSION_DENIED');
        const range = innerRange(grant, input.from, input.to);
        const limited = capped(state.schedules.filter(s => s.date >= range.from && s.date <= range.to));
        value = { semesterId: grant.semesterId, revision: state.revision, from: range.from, to: range.to, source: 'time.workbench', schedules: limited.values, truncated: limited.truncated };
      } else if (name === 'time_free_slots') {
        exact(input, ['semesterId', 'from', 'to', 'granularityMinutes']); ensure(input.semesterId === undefined || input.semesterId === grant.semesterId, 'PERMISSION_DENIED');
        const range = innerRange(grant, input.from, input.to);
        const slotsValue = unwrap(agentOf(grant).freeSlots({ semesterId: grant.semesterId, ...range,
          ...(input.granularityMinutes === undefined ? {} : { granularityMinutes: input.granularityMinutes }) }));
        const slots = capped(Array.isArray(slotsValue.slots) ? slotsValue.slots : []);
        value = { ...slotsValue, slots: slots.values, truncated: slots.truncated, from: range.from, to: range.to, source: 'time.workbench' };
      } else if (name === 'time_propose_changes') {
        exact(input, ['semesterId', 'changes']);
        ensure(input.semesterId === undefined || input.semesterId === grant.semesterId, 'PERMISSION_DENIED');
        validateChanges(input.changes);
        assertLive(context);
        value = await receipt(grant, context, name, input, () => {
          assertLive(context);
          return publicProposal(unwrap(agentOf(grant).propose({ semesterId: grant.semesterId, changes: input.changes })));
        });
        if (!grant.proposals.includes(value.id)) grant.proposals.push(value.id);
        notify({ type: 'proposal.changed', mode: grant.mode, sessionId: grant.sessionId, proposalId: value.id });
      } else if (name === 'time_revise_proposal') {
        exact(input, ['id', 'expectedRevision', 'changes']);
        validateChanges(input.changes);
        const existing = unwrap(agentOf(grant).getProposal({ id: input.id }));
        ensure(existing.status === 'pending', 'CONFLICT');
        ensure(!Array.isArray(existing.changes) || existing.changes.every(change => change?.entityType !== 'file'), 'PERMISSION_DENIED');
        assertLive(context);
        value = await receipt(grant, context, name, input, () => {
          assertLive(context);
          return publicProposal(unwrap(agentOf(grant).revise({ id: input.id, expectedRevision: input.expectedRevision, changes: input.changes })));
        });
        notify({ type: 'proposal.changed', mode: grant.mode, sessionId: grant.sessionId, proposalId: value.id });
      } else if (name === 'time_get_proposal') {
        exact(input, ['id']);
        const existing = unwrap(agentOf(grant).getProposal({ id: input.id }));
        ensure(existing.sessionId === grant.sessionId, 'PERMISSION_DENIED');
        value = publicProposal(existing, state.revision);
      } else if (name === 'notes_propose_changes') {
        exact(input, ['files']);
        const files = fileInputs(grant, input.files);
        assertLive(context);
        value = await receipt(grant, context, name, input, () => {
          assertLive(context);
          return publicFileProposal(unwrap(agentOf(grant).propose({ semesterId: grant.semesterId, changes: files })));
        });
        if (!grant.proposals.includes(value.id)) grant.proposals.push(value.id);
        notify({ type: 'proposal.changed', mode: grant.mode, sessionId: grant.sessionId, proposalId: value.id });
      } else if (name === 'notes_revise_proposal') {
        exact(input, ['id', 'expectedRevision', 'files']);
        const files = fileInputs(grant, input.files);
        const existing = unwrap(agentOf(grant).getProposal({ id: input.id }));
        ensure(existing.status === 'pending', 'CONFLICT');
        ensure(Array.isArray(existing.changes) && existing.changes.every(change => change?.entityType === 'file'), 'CONFLICT');
        ensure(fileScopeAllowed(existing, grant), 'PERMISSION_DENIED');
        assertLive(context);
        value = await receipt(grant, context, name, input, () => {
          assertLive(context);
          return publicFileProposal(unwrap(agentOf(grant).revise({ id: input.id,
            expectedRevision: input.expectedRevision, changes: files })));
        });
        notify({ type: 'proposal.changed', mode: grant.mode, sessionId: grant.sessionId, proposalId: value.id });
      } else if (name === 'notes_get_proposal') {
        exact(input, ['id']);
        const agent = agentOf(grant);
        const existing = unwrap(typeof agent.getProposalMetadata === 'function'
          ? agent.getProposalMetadata({ id: input.id }) : agent.getProposal({ id: input.id }));
        ensure(existing.sessionId === grant.sessionId, 'PERMISSION_DENIED');
        ensure(fileScopeAllowed(existing, grant), 'PERMISSION_DENIED');
        value = publicFileProposal(existing, state.revision);
      } else if (name === 'workbench_propose_mixed') {
        exact(input, ['semesterId', 'timeChanges', 'files']);
        ensure(input.semesterId === undefined || input.semesterId === grant.semesterId, 'PERMISSION_DENIED');
        validateChanges(input.timeChanges, true);
        const files = fileInputs(grant, input.files);
        const changes = [...(input.timeChanges || []), ...files];
        assertLive(context);
        value = await receipt(grant, context, name, input, () => {
          assertLive(context);
          return publicFileProposal(unwrap(agentOf(grant).propose({ semesterId: grant.semesterId, changes })));
        });
        if (!grant.proposals.includes(value.id)) grant.proposals.push(value.id);
        notify({ type: 'proposal.changed', mode: grant.mode, sessionId: grant.sessionId, proposalId: value.id });
      } else if (name === 'workbench_revise_mixed') {
        exact(input, ['id', 'expectedRevision', 'timeChanges', 'files']);
        validateChanges(input.timeChanges, true);
        const files = fileInputs(grant, input.files);
        const existing = unwrap(agentOf(grant).getProposal({ id: input.id }));
        ensure(existing.status === 'pending', 'CONFLICT');
        assertLive(context);
        value = await receipt(grant, context, name, input, () => {
          assertLive(context);
          return publicFileProposal(unwrap(agentOf(grant).revise({ id: input.id,
            expectedRevision: input.expectedRevision, changes: [...(input.timeChanges || []), ...files] })));
        });
        notify({ type: 'proposal.changed', mode: grant.mode, sessionId: grant.sessionId, proposalId: value.id });
      } else if (name === 'notes_list') {
        exact(input, []);
        const files = capped(grant.notePaths.map(notePath => ({ path: notePath, sha256: grant.noteHashes.get(notePath) })), 100);
        value = { source: 'notes.authorized-files', files: files.values, truncated: files.truncated };
      } else if (name === 'notes_read') {
        exact(input, ['path']);
        const note = assertNote(grant, input.path);
        const body = boundedText(note.body, MAX_OUTPUT);
        value = { path: note.path, sha256: note.sha256, body: body.value, truncated: body.truncated, source: 'notes.authorized-file' };
      } else fail('PERMISSION_DENIED');
      assertLive(context);
      if (name !== 'time_get_proposal') current(grant);
      return finalize(value);
    } catch (error) {
      return finalize({ ok: false, error: { code: error?.code && typeof error.code === 'string' ? error.code : 'INTERNAL' } });
    }
  }
  // Main-process-only projection used to derive a human approval scope. It
  // revalidates the current grant generation/model scope/service epoch but
  // deliberately reports the current business revision even if it moved, so
  // the approval controller can present a precise stale reason.
  function approvalContext(input) {
    exact(input, ['mode', 'sessionId', 'hostId']);
    ensure(['synthetic-validation', 'real-chat'].includes(input.mode), 'INVALID_REQUEST');
    const grant = grants.get(key(input.mode, input.sessionId));
    if (!grant) fail('PERMISSION_DENIED');
    ensure(grant.hostId === input.hostId && grant.mode === input.mode && grant.sessionId === input.sessionId, 'PERMISSION_DENIED');
    ensure(grant.epoch === epochs.get(key(grant.mode, grant.sessionId)), 'AUTHORIZATION_STALE');
    ensure(scopeKey() === grant.modelScope, 'MODEL_CONFIG_CHANGED');
    ensure(serviceEpoch() === grant.serviceEpoch, 'AUTHORIZATION_STALE');
    const state = baseState(grant);
    ensure(state.semester?.id === grant.semesterId, 'STALE_VERSION');
    return { mode: grant.mode, hostId: grant.hostId, sessionId: grant.sessionId, semesterId: grant.semesterId,
      modelScope: grant.modelScope, serviceEpoch: grant.serviceEpoch, generation: grant.generation,
      grantEpoch: grant.epoch, grantRevision: grant.revision, revision: state.revision,
      from: grant.from, to: grant.to, noteRoot: grant.noteRoot, noteToken: grant.noteToken,
      noteGeneration: grant.noteGeneration, notePaths: [...grant.notePaths],
      noteHashes: Object.fromEntries(grant.noteHashes) };
  }
  function proposals(input) {
    exact(input, ['mode', 'sessionId']);
    const grant = grants.get(key(input.mode, input.sessionId));
    if (!grant) return { granted: false, proposals: [] };
    const agent = agentOf(grant);
    if (typeof agent.listProposals === 'function') {
      try {
        return { granted: true, semesterId: grant.semesterId,
          proposals: unwrap(agent.listProposals()).filter(view => fileScopeAllowed(view, grant)).map(view => Array.isArray(view.changes)
            && view.changes.some(change => change?.entityType === 'file')
            ? publicFileProposal(view, baseState(grant).revision)
            : publicProposal(view, baseState(grant).revision)) };
      } catch { return { granted: true, semesterId: grant.semesterId, proposals: [] }; }
    }
    return { granted: true, semesterId: grant.semesterId, proposals: grant.proposals.map(id => {
      try {
        const view = unwrap(agent.getProposal({ id }));
        if (!fileScopeAllowed(view, grant)) return { id, status: 'unavailable' };
        return Array.isArray(view.changes) && view.changes.some(change => change?.entityType === 'file')
          ? publicFileProposal(view, baseState(grant).revision) : publicProposal(view, baseState(grant).revision);
      } catch { return { id, status: 'unavailable' }; }
    }) };
  }
  return Object.freeze({ definitions: TOOL_SPECS, authorize, revoke, revokeMode, status, execute, proposals, approvalContext });
}
module.exports = { createBusinessTools, TOOL_SPECS, publicProposal };
