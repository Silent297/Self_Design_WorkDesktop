const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const path = require('node:path'), { createHash, randomUUID } = require('node:crypto');
const fail = code => { throw Object.assign(new Error(code), { code }); };
const hash = x => createHash('sha256').update(x).digest('hex');
function directory(root, create = false) {
  root = path.resolve(root); let cursor = path.parse(root).root;
  for (const part of root.slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    if (create) { try { fs.mkdirSync(cursor); } catch (e) { if (e.code !== 'EEXIST') throw e; } }
    const s = fs.lstatSync(cursor); if (s.isSymbolicLink() || !s.isDirectory()) fail('HOST_STORAGE_UNSAFE');
  }
  if (fs.realpathSync.native(root).toLowerCase() !== root.toLowerCase()) fail('HOST_STORAGE_UNSAFE');
  const s = fs.statSync(root); return `${s.dev}:${s.ino}`;
}
function owner(root, create = false, mode = 'synthetic-validation') {
  if(!['synthetic-validation','real-chat'].includes(mode))fail('HOST_STORAGE_CORRUPT');
  root = path.resolve(root); const rootId = directory(root, create), rootKey = hash(root.toLowerCase()), file = path.join(root, 'owner.json');
  if (!fs.existsSync(file)) {
    if (!create || fs.readdirSync(root).length) fail('HOST_STORAGE_UNMANAGED');
    const data = { version: 1, mode, rootId, rootKey, hostId: 'host-' + randomUUID(), sessionId: 'session-' + randomUUID() };
    let fd; try { fd = fs.openSync(file, 'wx', 0o600); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (fd !== undefined) { try { fs.writeFileSync(fd, JSON.stringify({ data, sha256: hash(JSON.stringify(data)) })); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
  }
  const s = fs.lstatSync(file); if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || s.size > 2048) fail('HOST_STORAGE_CORRUPT');
  const fd = fs.openSync(file, 'r'); let bytes;
  try {
    const before = fs.fstatSync(fd);
    if (before.dev !== s.dev || before.ino !== s.ino || before.size !== s.size || before.nlink !== 1) fail('HOST_STORAGE_CORRUPT');
    bytes = Buffer.alloc(s.size); let offset = 0;
    while (offset < bytes.length) { const n = fs.readSync(fd, bytes, offset, bytes.length - offset, null); if (!n) fail('HOST_STORAGE_CORRUPT'); offset += n; }
    const after = fs.fstatSync(fd);
    if (fs.readSync(fd, Buffer.alloc(1), 0, 1, null) || after.size !== before.size || after.ctimeMs !== before.ctimeMs || after.mtimeMs !== before.mtimeMs) fail('HOST_STORAGE_CORRUPT');
  } finally { fs.closeSync(fd); }
  if (directory(root) !== rootId) fail('HOST_STORAGE_UNSAFE');
  let envelope; try { envelope = JSON.parse(bytes); } catch { fail('HOST_STORAGE_CORRUPT'); }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) fail('HOST_STORAGE_CORRUPT');
  const data = envelope.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('HOST_STORAGE_CORRUPT');
  if (envelope.sha256 !== hash(JSON.stringify(data)) || data.version !== 1 || data.mode !== mode || data.rootId !== rootId || data.rootKey !== rootKey
    || !/^host-[a-f0-9-]{36}$/.test(data.hostId) || !/^session-[a-f0-9-]{36}$/.test(data.sessionId)) fail('HOST_STORAGE_CORRUPT');
  return data;
}
const lockAddress = root => process.platform === 'win32' ? '\\\\.\\pipe\\SelfDesignDSH-' + hash(path.resolve(root).toLowerCase()) : fail('WINDOWS_REQUIRED');
function validateTree(root) {
  const pending = [root]; let count = 0, bytes = 0;
  while (pending.length) {
    const dir = pending.pop(); directory(dir);
    for (const name of fs.readdirSync(dir)) {
      if (++count > 20000) fail('HOST_STORAGE_LIMIT');
      const file = path.join(dir, name), s = fs.lstatSync(file);
      if (s.isSymbolicLink()) fail('HOST_STORAGE_UNSAFE');
      if (s.isDirectory()) pending.push(file);
      else if (!s.isFile() || s.nlink !== 1 || s.size > 64 * 1024 * 1024 || (bytes += s.size) > 256 * 1024 * 1024) fail('HOST_STORAGE_LIMIT');
    }
  }
}
module.exports = { owner, directory, lockAddress, validateTree, hash, fail };
