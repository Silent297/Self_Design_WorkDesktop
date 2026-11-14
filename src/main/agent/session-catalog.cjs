// Workbench-owned metadata only. No original DSH directory discovery.
const fs = require('node:fs'), path = require('node:path');
const { owner, directory, hash, fail } = require('./host-storage.cjs');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const session = /^session-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function createSessionCatalog({ root, defaultRoot, mode, limit = 100 }) {
  root = path.resolve(root); defaultRoot = path.resolve(defaultRoot);
  const own = owner(root, true, mode), rootId = directory(root);
  const entries = path.join(root, 'entries'), roots = path.join(root, 'roots');
  directory(entries, true); directory(roots, true);
  const valid = () => {
    if (directory(root) !== rootId || owner(root, false, mode).hostId !== own.hostId) fail('SESSION_CATALOG_UNSAFE');
    directory(entries); directory(roots);
  };
  const location = slot => slot === 'default' ? defaultRoot : path.join(roots, slot);
  function read(file) {
    valid(); const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 4096) fail('SESSION_CATALOG_CORRUPT');
    const fd = fs.openSync(file, 'r'); let bytes;
    try {
      const before = fs.fstatSync(fd);
      if (before.dev !== stat.dev || before.ino !== stat.ino || before.size !== stat.size || before.nlink !== 1) fail('SESSION_CATALOG_UNSAFE');
      bytes = Buffer.alloc(stat.size); let offset = 0;
      while (offset < bytes.length) { const n = fs.readSync(fd, bytes, offset, bytes.length - offset, null); if (!n) fail('SESSION_CATALOG_CORRUPT'); offset += n; }
      const after = fs.fstatSync(fd);
      if (fs.readSync(fd, Buffer.alloc(1), 0, 1, null) || after.size !== before.size || after.ctimeMs !== before.ctimeMs || after.mtimeMs !== before.mtimeMs) fail('SESSION_CATALOG_UNSAFE');
    } finally { fs.closeSync(fd); }
    valid(); let record;
    try { const envelope = JSON.parse(bytes); if (envelope.sha256 !== hash(JSON.stringify(envelope.data))) fail('SESSION_CATALOG_CORRUPT'); record = envelope.data; }
    catch { fail('SESSION_CATALOG_CORRUPT'); }
    if (!record || Object.keys(record).sort().join(',') !== 'createdAt,id,slot,title,version' || record.version !== 1
      || !session.test(record.id) || !(record.slot === 'default' || uuid.test(record.slot))
      || typeof record.title !== 'string' || !record.title.trim() || record.title.length > 80 || /[\x00-\x1f\x7f]/.test(record.title)
      || typeof record.createdAt !== 'string' || record.createdAt.length !== 24 || !Number.isFinite(Date.parse(record.createdAt))
      || path.basename(file) !== record.slot + '.json') fail('SESSION_CATALOG_CORRUPT');
    if (owner(location(record.slot), false, mode).sessionId !== record.id) fail('SESSION_CATALOG_CORRUPT');
    return record;
  }
  function publish(record) {
    valid(); const file = path.join(entries, record.slot + '.json');
    const fd = fs.openSync(file, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify({ data: record, sha256: hash(JSON.stringify(record)) })); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    return read(file);
  }
  if (!fs.existsSync(path.join(entries, 'default.json'))) {
    if (fs.readdirSync(entries).length) fail('SESSION_CATALOG_CORRUPT');
    const original = owner(defaultRoot, true, mode);
    try { publish({ version: 1, slot: 'default', id: original.sessionId, title: '默认会话', createdAt: new Date().toISOString() }); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  function records() {
    valid(); const names = fs.readdirSync(entries);
    if (names.length > limit) fail('SESSION_CATALOG_LIMIT');
    if (!names.includes('default.json')) fail('SESSION_CATALOG_CORRUPT');
    const result = names.map(name => read(path.join(entries, name)));
    if (new Set(result.map(r => r.id)).size !== result.length) fail('SESSION_CATALOG_CORRUPT');
    return result.sort((a,b) => a.slot === 'default' ? -1 : b.slot === 'default' ? 1 : a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }
  const metadata = record => ({ id: record.id, title: record.title, createdAt: record.createdAt });
  return {
    list: () => records().map(metadata),
    resolve(id) { const record = records().find(r => r.id === id); if (!record) fail('INVALID_SESSION'); return location(record.slot); },
    create(input) {
      if (!input || Object.keys(input).sort().join(',') !== 'requestId,title' || !uuid.test(input.requestId)
        || typeof input.title !== 'string' || !input.title.trim() || input.title.trim().length > 80 || /[\x00-\x1f\x7f]/.test(input.title)) fail('INVALID_REQUEST');
      const all = records(), title = input.title.trim(), previous = all.find(r => r.slot === input.requestId);
      if (previous) { if (previous.title !== title) fail('SESSION_CREATE_MISMATCH'); return metadata(previous); }
      if (all.length >= limit) fail('SESSION_CATALOG_LIMIT');
      const next = owner(location(input.requestId), true, mode);
      const record = { version: 1, slot: input.requestId, id: next.sessionId, title, createdAt: new Date().toISOString() };
      try { return metadata(publish(record)); }
      catch (e) { if (e.code !== 'EEXIST') throw e; const existing = read(path.join(entries, input.requestId + '.json')); if (existing.title !== title) fail('SESSION_CREATE_MISMATCH'); return metadata(existing); }
    },
  };
}
module.exports = { createSessionCatalog };
