// Write-ahead admission, not a retry queue. Never store prompt text or credentials.
const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const fail = code => { throw Object.assign(new Error(code), { code }); };
const hash = value => createHash('sha256').update(value).digest('hex');
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value);
function identity(input) {
  if (!input || !['hostId', 'sessionId', 'requestId'].every(k => id(input[k]))) fail('INVALID_REQUEST');
  return { hostId: input.hostId, sessionId: input.sessionId, requestId: input.requestId };
}
function request(input) {
  const scope = identity(input);
  if (Object.keys(input).sort().join(',') !== 'hostId,requestId,sessionId,text' || typeof input.text !== 'string'
    || !input.text.trim() || input.text.length > 16000 || !input.text.isWellFormed() || input.text.includes('\0')) fail('INVALID_REQUEST');
  return { ...scope, text: input.text };
}
function directory(value) {
  let cursor = path.parse(value).root;
  for (const part of value.slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part); const stat = fs.lstatSync(cursor);
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail('JOURNAL_UNSAFE');
  }
  if (fs.realpathSync.native(value).toLowerCase() !== value.toLowerCase()) fail('JOURNAL_UNSAFE');
  const s = fs.statSync(value); return `${s.dev}:${s.ino}`;
}
function createRequestJournal(root, { fault = () => {} } = {}) {
  root = path.resolve(root);
  let cursor = path.parse(root).root;
  for (const part of root.slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    try { fs.mkdirSync(cursor); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    directory(cursor);
  }
  const rootId = directory(root), inflight = new Map(), known = new Map();
  const valid = () => { if (directory(root) !== rootId) fail('JOURNAL_REPLACED'); };
  function location(scope) {
    valid(); const key = hash(JSON.stringify(identity(scope))), dir = path.join(root, key);
    return { key, dir };
  }
  function validDir(loc) {
    valid(); const current = directory(loc.dir), old = known.get(loc.key);
    if (old && old !== current) fail('JOURNAL_REPLACED'); known.set(loc.key, current);
  }
  function readFile(loc, name) {
    validDir(loc); const file = path.join(loc.dir, name + '.json');
    let s; try { s = fs.lstatSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || s.size > 4096) fail('JOURNAL_CORRUPT');
    const fd = fs.openSync(file, 'r'); let bytes;
    try {
      const before = fs.fstatSync(fd);
      if (before.dev !== s.dev || before.ino !== s.ino || before.nlink !== 1 || before.size !== s.size) fail('JOURNAL_REPLACED');
      bytes = Buffer.alloc(s.size); let offset = 0;
      while (offset < bytes.length) { const n = fs.readSync(fd, bytes, offset, bytes.length - offset, null); if (!n) fail('JOURNAL_CORRUPT'); offset += n; }
      const after = fs.fstatSync(fd);
      if (fs.readSync(fd, Buffer.alloc(1), 0, 1, null) || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) fail('JOURNAL_REPLACED');
    } finally { fs.closeSync(fd); }
    validDir(loc);
    try {
      const { data, sha256 } = JSON.parse(bytes);
      if (sha256 !== hash(JSON.stringify(data)) || data?.version !== 1 || data.key !== loc.key) fail('JOURNAL_CORRUPT');
      return data;
    } catch { fail('JOURNAL_CORRUPT'); }
  }
  // Exclusive immutable records: a torn write blocks recovery instead of authorizing a resend.
  function write(loc, name, data) {
    validDir(loc); const value = { ...data, version: 1, key: loc.key };
    const prior = readFile(loc, name);
    if (prior) { if (JSON.stringify(prior) !== JSON.stringify(value)) fail('JOURNAL_CONFLICT'); return; }
    const file = path.join(loc.dir, name + '.json'); let fd;
    try { fd = fs.openSync(file, 'wx', 0o600); }
    catch (e) { if (e.code !== 'EEXIST') throw e; const other = readFile(loc, name); if (JSON.stringify(other) !== JSON.stringify(value)) fail('JOURNAL_CONFLICT'); return; }
    try { fs.writeFileSync(fd, JSON.stringify({ data: value, sha256: hash(JSON.stringify(value)) })); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    validDir(loc); fault('after-' + name);
  }
  function read(loc) {
    const initial = readFile(loc, 'intent'); if (!initial) fail('JOURNAL_INCOMPLETE');
    if (!id(initial.hostId) || !id(initial.sessionId) || !id(initial.requestId) || location(initial).key !== loc.key || !/^[a-f0-9]{64}$/.test(initial.requestHash)) fail('JOURNAL_CORRUPT');
    let status = 'unknown', outcome = null;
    for (const name of ['accepted', 'terminal', 'conflict', 'abandoned']) {
      const receipt = readFile(loc, name); if (!receipt) continue;
      if (receipt.requestHash !== initial.requestHash || receipt.kind !== name) fail('JOURNAL_CORRUPT');
      if (name === 'terminal') {
        if (!['completed', 'aborted', 'failed'].includes(receipt.outcome)) fail('JOURNAL_CORRUPT');
        status = 'completed'; outcome = receipt.outcome;
      } else status = name;
    }
    return { ...initial, status, outcome };
  }
  const publicState = s => ({ hostId: s.hostId, sessionId: s.sessionId, requestId: s.requestId,
    status: s.status, outcome: s.outcome, accepted: ['accepted', 'completed'].includes(s.status) });
  function receipt(loc, name, extra = {}) {
    const s = read(loc); write(loc, name, { requestHash: s.requestHash, kind: name, ...extra }); return publicState(read(loc));
  }
  return {
    lookup(scope) { const loc = location(scope); return publicState(read(loc)); },
    unsettled(hostId, sessionId) {
      if (!id(hostId) || !id(sessionId)) fail('INVALID_REQUEST'); valid();
      const names = fs.readdirSync(root); if (names.length > 4096) fail('JOURNAL_LIMIT');
      const result = [];
      for (const key of names) {
        if (!/^[a-f0-9]{64}$/.test(key)) fail('JOURNAL_CORRUPT');
        const s = read({ key, dir: path.join(root, key) });
        if (s.hostId === hostId && s.sessionId === sessionId && !['completed', 'abandoned'].includes(s.status)) result.push(publicState(s));
      }
      return result;
    },
    async submit(input, dispatch) {
      const value = request(input), loc = location(value), requestHash = hash(JSON.stringify(value));
      try { if (fs.readdirSync(root).length >= 4096 && !fs.existsSync(loc.dir)) fail('JOURNAL_LIMIT'); fs.mkdirSync(loc.dir); }
      catch (e) {
        if (e.code !== 'EEXIST') throw e;
        const existing = read(loc); if (existing.requestHash !== requestHash) fail('REQUEST_MISMATCH');
        if (existing.status === 'abandoned') fail('REQUEST_ABANDONED');
        if (inflight.has(loc.key)) await inflight.get(loc.key);
        return { ...publicState(read(loc)), duplicate: true };
      }
      write(loc, 'intent', { ...identity(value), requestHash });
      const work = Promise.resolve().then(async () => {
        // Nothing may cross the transport boundary until the flushed reservation exists.
        validDir(loc); fault('before-dispatch');
        let response;
        try { response = await dispatch(structuredClone(value)); }
        catch { /* Missing acceptance remains unknown; never retry or erase the reservation. */ }
        if (response?.accepted === true) receipt(loc, 'accepted');
        return publicState(read(loc));
      });
      inflight.set(loc.key, work);
      try { return { ...await work, duplicate: false }; } finally { inflight.delete(loc.key); }
    },
    terminal(scope, outcome) {
      if (!['completed', 'aborted', 'failed'].includes(outcome)) fail('INVALID_EVIDENCE');
      return receipt(location(scope), 'terminal', { outcome });
    },
    abandon(scope) {
      const loc = location(scope), current = read(loc);
      if (inflight.has(loc.key)) fail('REQUEST_BUSY');
      if (current.status === 'completed' || current.status === 'abandoned') return publicState(current);
      if (current.status === 'conflict') fail('INVALID_EVIDENCE');
      write(loc, 'abandoned', { requestHash: current.requestHash, kind: 'abandoned' });
      return publicState(read(loc));
    },
    async reconcile(scope, inspect) {
      const loc = location(scope); read(loc);
      if (inflight.has(loc.key)) fail('REQUEST_BUSY');
      const observed = await inspect(identity(scope));
      if (!Number.isSafeInteger(observed?.occurrences) || observed.occurrences < 0 || typeof observed.completed !== 'boolean'
        || (observed.completed && observed.occurrences !== 1) || (observed.completed && !['completed', 'aborted', 'failed'].includes(observed.outcome))) fail('INVALID_EVIDENCE');
      if (observed.occurrences > 1) return receipt(loc, 'conflict');
      if (observed.occurrences === 1) {
        receipt(loc, 'accepted'); if (observed.completed) receipt(loc, 'terminal', { outcome: observed.outcome });
      }
      return publicState(read(loc));
    },
  };
}
module.exports = { createRequestJournal, identity, request };
