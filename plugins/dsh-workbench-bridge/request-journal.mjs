import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const hash = value => createHash('sha256').update(value).digest('hex');

function writeNew(file, value) {
  const fd = openSync(file, 'wx', 0o600);
  try {
    writeFileSync(fd, value, 'ascii');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function read(file) {
  try { return readFileSync(file, 'ascii'); }
  catch (e) { if (e.code !== 'ENOENT') throw e; return null; }
}

export function createJournal(directory, sessionId) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) throw new Error('Prompting requires an absolute receiptDirectory');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const base = id => join(directory, hash(JSON.stringify([sessionId, id])));
  function status(id) {
    const file = base(id);
    const record = read(file);
    if (record === null) return 'absent';
    return /^[a-f0-9]{64}$/.test(record) && read(file + '.accepted') === record ? 'accepted' : 'unknown';
  }
  function reserve(id, text) {
    const file = base(id);
    const digest = hash(text);
    try { writeNew(file, digest); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const existing = read(file);
      return { status: /^[a-f0-9]{64}$/.test(existing ?? '') && existing !== digest ? 'conflict' : status(id) };
    }
    return { status: 'new', accept: () => writeNew(file + '.accepted', digest) };
  }
  return { status, reserve };
}
