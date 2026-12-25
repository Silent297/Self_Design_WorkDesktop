// Notes are real files, never ASAR virtual paths or cached archive metadata.
const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { check, fail, object, canonical } = require('../time/rules.cjs');

const MAX_BYTES = 4 * 1024 * 1024;
const digest = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const lower = value => value.toLowerCase();
const identity = stat => `${stat.dev}:${stat.ino}`;
const excluded = /^(?:\.obsidian|\.git|\.dsh|\.codex|\.ssh|\.aws|\.env(?:\..*)?|(?:backups?|_backup|recovery|permissions?|cache|credentials?|secrets?)(?:\..*)?|node_modules|\.workdesktop-.*)$/i;
const reserved = /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i;

function relative(value, allowEmpty = false) {
  check(typeof value === 'string' && value.length <= 1024, 'Expected a relative note path');
  if (allowEmpty && value === '') return '';
  const parts = value.replace(/\\/g, '/').split('/');
  if (!parts.length || parts.some(p => !p || p === '.' || p === '..' || p !== p.trim()
    || /[<>:"|?*\x00-\x1f\x7f~]/.test(p) || /[. ]$/.test(p) || reserved.test(p) || excluded.test(p))) {
    fail('PATH_OUTSIDE_ROOT', 'Unsafe or excluded note path');
  }
  return parts.join('/');
}
function inside(root, candidate) {
  const rel = path.relative(lower(root), lower(candidate));
  return rel === '' || !rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel);
}
function checkedDirectory(directory) {
  check(path.isAbsolute(directory) && !directory.startsWith('\\\\'), 'An absolute local directory is required');
  const full = path.resolve(directory);
  let cursor = path.parse(full).root;
  for (const part of full.slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    const stat = fs.lstatSync(cursor);
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail('PATH_OUTSIDE_ROOT', 'Linked directories are not allowed');
  }
  const real = fs.realpathSync.native(full);
  check(lower(real) === lower(full), 'Directory must use its real, non-aliased path');
  return { path: real, identity: identity(fs.statSync(real)) };
}
function decode(bytes) {
  let encoding = 'utf8';
  let offset = 0;
  if (bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) { encoding = 'utf8-bom'; offset = 3; }
  else if (bytes.subarray(0, 2).equals(Buffer.from([0xff, 0xfe]))) { encoding = 'utf16le'; offset = 2; }
  else if (bytes.subarray(0, 2).equals(Buffer.from([0xfe, 0xff]))) { encoding = 'utf16be'; offset = 2; }
  let body;
  try {
    body = new TextDecoder(encoding.startsWith('utf16') ? encoding.replace('utf16', 'utf-16') : 'utf-8',
      { fatal: true, ignoreBOM: true }).decode(bytes.subarray(offset));
  } catch { fail('VALIDATION_ERROR', 'Unsupported or invalid text encoding'); }
  check(!body.includes('\0'), 'Binary notes are not supported');
  const endings = new Set(body.match(/\r\n|\r|\n/g) ?? []);
  const newline = endings.size > 1 ? 'mixed' : endings.has('\r\n') ? 'crlf' : endings.has('\r') ? 'cr' : endings.has('\n') ? 'lf' : 'none';
  return { body, encoding, newline };
}
function encode(body, format) {
  check(typeof body === 'string' && !body.includes('\0'), 'Expected note text');
  // Reject lone surrogates instead of silently replacing them during UTF-8 encoding.
  check(body.isWellFormed(), 'Note text contains an invalid Unicode surrogate');
  check(format.newline !== 'mixed', 'Mixed line endings require an explicit external normalization first');
  const ending = format.newline === 'crlf' ? '\r\n' : format.newline === 'cr' ? '\r' : '\n';
  const normalized = body.replace(/\r\n|\r|\n/g, ending);
  let bytes;
  if (format.encoding.startsWith('utf16')) {
    bytes = Buffer.from(normalized, 'utf16le');
    if (format.encoding === 'utf16be') bytes.swap16();
    bytes = Buffer.concat([Buffer.from(format.encoding === 'utf16be' ? [0xfe, 0xff] : [0xff, 0xfe]), bytes]);
  } else {
    bytes = Buffer.from(normalized, 'utf8');
    if (format.encoding === 'utf8-bom') bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]);
  }
  check(bytes.length <= MAX_BYTES, 'Note exceeds the 4 MiB limit');
  return bytes;
}
function durableNew(filename, bytes) {
  const fd = fs.openSync(filename, 'wx', 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
}

function createNotes({ root, privateRoot }) {
  const roots = { root: checkedDirectory(root), privateRoot: checkedDirectory(privateRoot) };
  check(!inside(roots.root.path, roots.privateRoot.path) && !inside(roots.privateRoot.path, roots.root.path),
    'Private snapshots and notes must be in separate, non-overlapping directories');
  function rootsValid() {
    for (const record of Object.values(roots)) {
      const current = checkedDirectory(record.path);
      if (current.identity !== record.identity) fail('PATH_OUTSIDE_ROOT', 'Authorized directory identity changed');
    }
  }
  function locate(input, allowMissing = false, directory = false, resource = false, revealOnly = false) {
    rootsValid();
    const rel = relative(input, directory);
    if (!directory && !revealOnly && !(resource ? /\.(png|jpe?g)$/i : /\.md$/i).test(rel)) fail('PERMISSION_DENIED', 'Unsupported authorized file type');
    let full = roots.root.path;
    const parts = rel ? rel.split('/') : [];
    for (const [index, component] of parts.entries()) {
      const matches = fs.readdirSync(full).filter(name => lower(name) === lower(component));
      if (matches.length > 1) fail('PATH_OUTSIDE_ROOT', 'Case-colliding note paths are not supported');
      full = path.join(full, component);
      let stat;
      try { stat = fs.lstatSync(full); }
      catch (error) {
        if (error.code === 'ENOENT' && allowMissing && index === parts.length - 1) return { full, rel, stat: null };
        if (error.code === 'ENOENT') fail('NOT_FOUND', 'Note path does not exist');
        throw error;
      }
      if (stat.isSymbolicLink() || (!stat.isDirectory() && (index < parts.length - 1 || directory))
        || (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))) {
        fail('PATH_OUTSIDE_ROOT', 'Links and non-regular note paths are not authorized');
      }
      const real = fs.realpathSync.native(full);
      if (!inside(roots.root.path, real) || lower(real) !== lower(full)) {
        fail('PATH_OUTSIDE_ROOT', 'Linked or aliased note paths are not authorized');
      }
    }
    const stat = fs.lstatSync(full);
    if (!directory && !stat.isFile()) fail('PERMISSION_DENIED', 'Expected a Markdown file');
    return { full, rel, stat };
  }
  function read(input, allowMissing = false, resource = false) {
    const found = locate(input, allowMissing, false, resource);
    if (!found.stat) return { path: found.rel, sha256: null, bytes: null, version: null };
    check(found.stat.size <= MAX_BYTES, 'Note exceeds the 4 MiB limit');
    const fd = fs.openSync(found.full, 'r');
    let bytes;
    try {
      const opened = fs.fstatSync(fd);
      if (identity(opened) !== identity(found.stat) || opened.nlink !== 1) fail('EXTERNAL_CHANGE', 'Note changed while opening');
      // A bounded read also handles a file growing after the size check.
      const buffer = Buffer.alloc(MAX_BYTES + 1);
      let size = 0;
      while (size < buffer.length) {
        const count = fs.readSync(fd, buffer, size, buffer.length - size, null);
        if (!count) break;
        size += count;
      }
      check(size <= MAX_BYTES, 'Note exceeds the 4 MiB limit');
      bytes = buffer.subarray(0, size);
      const after = fs.fstatSync(fd);
      if (opened.size !== after.size || opened.mtimeMs !== after.mtimeMs || opened.ctimeMs !== after.ctimeMs) {
        fail('EXTERNAL_CHANGE', 'Note changed during read');
      }
    } finally { fs.closeSync(fd); }
    const again = locate(input, false, false, resource);
    if (identity(again.stat) !== identity(found.stat)) fail('EXTERNAL_CHANGE', 'Note was replaced during read');
    const sha256 = digest(bytes);
    return { path: found.rel, bytes, ...(resource ? {} : decode(bytes)), sha256, mtime: again.stat.mtimeMs, version: sha256 };
  }
  function blob(bytes) {
    if (bytes === null) return null;
    rootsValid();
    const id = `${randomUUID()}.blob`;
    durableNew(path.join(roots.privateRoot.path, id), bytes);
    return id;
  }
  function fromBlob(id, expectedHash) {
    if (id === null && expectedHash === null) return null;
    check(/^[0-9a-f-]{36}\.blob$/.test(id), 'Invalid snapshot reference');
    rootsValid();
    const full = path.join(roots.privateRoot.path, id);
    const stat = fs.lstatSync(full);
    check(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= MAX_BYTES, 'Invalid snapshot file');
    const bytes = fs.readFileSync(full);
    if (digest(bytes) !== expectedHash) fail('CONFLICT', 'Snapshot integrity check failed');
    return bytes;
  }
  function scope(input, grants) {
    const rel = relative(input, true);
    if (!grants.some(grant => grant === '' || lower(rel) === lower(grant) || lower(rel).startsWith(`${lower(grant)}/`))) {
      fail('PERMISSION_DENIED', 'Note path is outside the Session grants');
    }
    return rel;
  }
  function prepare(input) {
    object(input, ['entityType', 'path', 'op', 'baseHash', 'after']);
    check(['create', 'update', 'delete'].includes(input.op), 'Invalid file operation');
    check(input.baseHash === null || typeof input.baseHash === 'string' && /^sha256:[0-9a-f]{64}$/.test(input.baseHash),
      'An explicit SHA-256 baseHash (null for create) is required');
    const before = read(input.path, input.op === 'create');
    if (input.baseHash !== before.sha256) fail('EXTERNAL_CHANGE', 'Note no longer matches the proposal baseline', { path: before.path });
    check(input.op === 'create' ? before.bytes === null : before.bytes !== null, 'File existence does not match operation');
    if (input.op === 'delete') check(input.after === undefined, 'Deletes cannot carry after');
    const format = before.bytes === null ? { encoding: 'utf8', newline: 'lf' } : before;
    const bytes = input.op === 'delete' ? null : encode(input.after, format);
    const afterHash = bytes === null ? null : digest(bytes);
    check(afterHash !== before.sha256, 'File change has no effect');
    return { entityType: 'file', entityId: before.path, path: before.path, op: input.op,
      baseHash: before.sha256, afterHash, beforeBlob: blob(before.bytes), afterBlob: blob(bytes),
      encoding: format.encoding, newline: format.newline, tempName: `.workdesktop-${randomUUID()}.tmp` };
  }
  function assertBase(change, undo = false) {
    const expected = undo ? change.afterHash : change.baseHash;
    const current = read(change.path, true);
    if (current.sha256 !== expected) fail('EXTERNAL_CHANGE', 'Note changed outside the approved operation', { path: change.path });
    return current;
  }
  function preflight(changes, recovery = false, undo = false) {
    rootsValid();
    for (const change of changes) {
      fromBlob(change.beforeBlob, change.baseHash);
      fromBlob(change.afterBlob, change.afterHash);
      if (recovery) {
        cleanTemp(change);
        const current = read(change.path, true);
        if (![change.baseHash, change.afterHash].includes(current.sha256)) {
          fail('EXTERNAL_CHANGE', 'Recovery cannot overwrite a newer external edit', { path: change.path });
        }
      } else assertBase(change, undo);
    }
  }
  function cleanTemp(change) {
    const parent = path.posix.dirname(change.path);
    const directory = locate(parent === '.' ? '' : parent, false, true);
    const temp = path.join(directory.full, change.tempName);
    if (fs.existsSync(temp)) {
      const stat = fs.lstatSync(temp);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES
        || ![change.baseHash, change.afterHash].includes(digest(fs.readFileSync(temp)))) {
        fail('CONFLICT', 'Temporary file changed; manual recovery is required');
      }
      if (stat.nlink !== 1) {
        const target = fs.lstatSync(path.join(directory.full, path.posix.basename(change.path)));
        if (stat.nlink !== 2 || target.isSymbolicLink() || identity(target) !== identity(stat)) {
          fail('CONFLICT', 'Unexpected temporary file links');
        }
      }
      fs.unlinkSync(temp);
    }
  }
  function replace(change, targetBefore, recovery, fault = () => {}) {
    const targetHash = targetBefore ? change.baseHash : change.afterHash;
    if (recovery) cleanTemp(change);
    const current = read(change.path, true);
    if (current.sha256 === targetHash) return;
    const expected = targetBefore ? change.afterHash : change.baseHash;
    if (current.sha256 !== expected) fail('EXTERNAL_CHANGE', 'Note changed before replacement', { path: change.path });
    const bytes = fromBlob(targetBefore ? change.beforeBlob : change.afterBlob, targetHash);
    const found = locate(change.path, true);
    const temp = path.join(path.dirname(found.full), change.tempName);
    if (bytes !== null) {
      if (fs.existsSync(temp)) {
        const stat = fs.lstatSync(temp);
        if (!recovery || !stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || digest(fs.readFileSync(temp)) !== digest(bytes)) {
          fail('CONFLICT', 'Unexpected temporary note file; manual recovery is required');
        }
      } else durableNew(temp, bytes);
      fault('after-temp', change.path);
    }
    // Recheck the entire path and baseline immediately before the pathname operation.
    fault('before-replace', change.path);
    const fresh = locate(change.path, true);
    if (read(change.path, true).sha256 !== expected) fail('EXTERNAL_CHANGE', 'Note changed before rename', { path: change.path });
    if (bytes === null) fs.unlinkSync(fresh.full);
    else if (expected === null) {
      // Hard-link creation is exclusive: a racing external create must not be replaced.
      fs.linkSync(temp, fresh.full);
      fault('after-create-link', change.path);
      fs.unlinkSync(temp);
    } else fs.renameSync(temp, fresh.full);
    fault('after-replace', change.path);
    if (read(change.path, true).sha256 !== targetHash) fail('EXTERNAL_CHANGE', 'Post-write verification failed', { path: change.path });
  }
  return Object.freeze({
    roots,
    // Validate arbitrary linked materials without reading or executing them.
    projectPath(input,kind) {
      check(['file','folder','note'].includes(kind) && input,'请选择库内文件或子目录');
      return locate(input,false,kind==='folder',false,kind==='file').full;
    },
    validateRoots() { rootsValid(); return true; }, scope, prepare, preflight, replace, assertBase,
    inspect(changes) {
      return changes.map(change => {
        try {
          const currentHash = read(change.path, true).sha256;
          return { path: change.path, beforeHash: change.baseHash, afterHash: change.afterHash, currentHash,
            state: currentHash === change.baseHash ? 'before' : currentHash === change.afterHash ? 'after' : 'conflict' };
        } catch (error) {
          return { path: change.path, state: 'unavailable', error: ['PATH_OUTSIDE_ROOT', 'PERMISSION_DENIED', 'NOT_FOUND',
            'EXTERNAL_CHANGE', 'VALIDATION_ERROR'].includes(error.code) ? error.code : 'INTERNAL' };
        }
      });
    },
    read(input) { const { bytes, ...view } = read(input); return view; },
    byteLength(input) { return read(input).bytes?.length ?? 0; },
    resource(input) { return read(input, false, true); },
    preview(change) {
      const beforeBytes = fromBlob(change.beforeBlob, change.baseHash);
      const afterBytes = fromBlob(change.afterBlob, change.afterHash);
      const before = change.baseHash === null ? null : decode(beforeBytes);
      const after = change.afterHash === null ? null : decode(afterBytes);
      return { path: change.path, before: before?.body ?? null, after: after?.body ?? null,
        beforeBytes: beforeBytes?.length ?? 0, afterBytes: afterBytes?.length ?? 0,
        encoding: change.encoding, newline: change.newline,
        bom: /^(utf8-bom|utf16)/.test(change.encoding),
        leadingBomCharacter: !!(before?.body.startsWith('\uFEFF') || after?.body.startsWith('\uFEFF')) };
    },
    list(input = '', grants = [''], resources = false) {
      scope(input, grants);
      const directory = locate(input, false, true);
      return fs.readdirSync(directory.full, { withFileTypes: true }).flatMap(entry => {
        try {
          const rel = input ? `${input}/${entry.name}` : entry.name;
          scope(rel, grants);
          const resource = resources && /\.(png|jpe?g)$/i.test(entry.name);
          locate(rel, false, entry.isDirectory(), resource);
          if (!entry.isDirectory() && !/\.md$/i.test(entry.name) && !resource) return [];
          return [{ path: rel, directory: entry.isDirectory() }];
        } catch (error) {
          if (['PATH_OUTSIDE_ROOT', 'PERMISSION_DENIED'].includes(error.code)) return [];
          throw error;
        }
      });
    },
  });
}
module.exports = { createNotes, relative, digest, decode, encode, canonical };
