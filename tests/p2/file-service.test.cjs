const test = require('node:test');
const { removeTimeTracking } = require('./legacy-time-schema.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const { testDirectory } = require('./test-directory.cjs');
const modulePath = path.resolve(__dirname, '../../src/main/time/workbench.cjs');
const { createTimeWorkbench } = require(modulePath);
const { digest } = require('../../src/main/files/notes.cjs');

const ok = result => { assert.equal(result.ok, true, JSON.stringify(result)); return result.data; };
const error = (result, code) => { assert.equal(result.ok, false, JSON.stringify(result)); assert.equal(result.error.code, code, JSON.stringify(result)); return result.error; };
const binding = p => ({ id: p.id, revision: p.revision, contentHash: p.contentHash });
function fixture(t, initial = { 'notes/a.md': 'before a\n', 'notes/b.md': 'before b\n', 'other/c.md': 'secret\n' }) {
  const dir = testDirectory('workdesktop-p2-04-');
  const files = { root: path.join(dir, 'vault'), privateRoot: path.join(dir, 'private') };
  fs.mkdirSync(files.root);
  fs.mkdirSync(files.privateRoot);
  for (const [rel, body] of Object.entries(initial)) {
    fs.mkdirSync(path.dirname(path.join(files.root, rel)), { recursive: true });
    fs.writeFileSync(path.join(files.root, rel), body, { flag: 'wx' });
  }
  const filename = path.join(dir, 'business.sqlite');
  let app = createTimeWorkbench({ filename, files });
  const semesterId = ok(app.trusted.semesters.create({ name: 'Synthetic files term' })).id;
  let agent = app.createAgent({ sessionId: 'file-session', semesterIds: [semesterId], notePaths: ['notes'] });
  t.after(() => { if (app) app.close(); });
  return {
    dir, files, filename, semesterId,
    get app() { return app; }, get api() { return app.trusted; }, get agent() { return agent; },
    reopen(fault) {
      if (app) app.close();
      app = createTimeWorkbench({ filename, files, fault });
      agent = app.createAgent({ sessionId: 'file-session', semesterIds: [semesterId], notePaths: ['notes'] });
    },
    close() { if (app) app.close(); app = null; },
    bytes(rel = 'notes/a.md') { return fs.readFileSync(path.join(files.root, rel)); },
    external(rel, body) { fs.writeFileSync(path.join(files.root, rel), body); },
    change(rel = 'notes/a.md', after = 'after a\n', op = 'update') {
      return { entityType: 'file', path: rel, op, baseHash: op === 'create' ? null : digest(fs.readFileSync(path.join(files.root, rel))),
        ...(op === 'delete' ? {} : { after }) };
    },
    propose(changes) { return ok(agent.propose({ semesterId, changes })); },
    approve(p) { return ok(app.trusted.approve(binding(p))); },
    execute(p, key = randomUUID()) { return app.trusted.execute({ ...binding(p), idempotencyKey: key }); },
    read() { return ok(app.trusted.read({ semesterId })); },
  };
}
const todoChange = () => ({ entityType: 'todo', op: 'create', after: { title: 'Synthetic learning', estimatedMinutes: 60 } });
async function worker(f, extra) {
  const thread = new Worker(path.join(__dirname, 'file-worker.cjs'), {
    workerData: { modulePath, filename: f.filename, files: f.files, action: 'execute', ...extra },
  });
  let result;
  thread.on('message', message => { result = message; });
  const [exitCode] = await once(thread, 'exit');
  return { exitCode, result };
}

test('file preview keeps target bytes unchanged and text out of every SQLite table', t => {
  const f = fixture(t);
  const before = f.bytes();
  const p = f.propose([f.change('notes/a.md', 'unique proposed text\n')]);
  assert.deepEqual(f.bytes(), before);
  assert.equal(p.filePreviews[0].before, 'before a\n');
  assert.equal(p.filePreviews[0].after, 'unique proposed text\n');
  assert.equal(f.agent.approve, undefined);
  assert.equal(f.agent.execute, undefined);
  assert.equal(f.agent.recover, undefined);
  error(f.execute(p), 'PERMISSION_DENIED');
  const db = new DatabaseSync(f.filename);
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
    const rows = db.prepare(`SELECT * FROM "${name}"`).all();
    assert.equal(JSON.stringify(rows).includes('unique proposed text'), false, name);
    assert.equal(JSON.stringify(rows).includes('before a'), false, name);
  }
  db.close();
});

test('approved file update is durable, idempotent and undo restores exact original bytes', t => {
  const f = fixture(t);
  const before = f.bytes();
  const p = f.propose([f.change()]);
  f.approve(p);
  const key = randomUUID();
  const receipt = ok(f.execute(p, key));
  assert.equal(f.bytes().toString(), 'after a\n');
  f.reopen();
  assert.deepEqual(ok(f.execute(p, key)), receipt);
  const undone = ok(f.api.undo({ executionId: receipt.executionId }));
  assert.deepEqual(f.bytes(), before);
  assert.deepEqual(ok(f.api.undo({ executionId: receipt.executionId })), undone);
  assert.equal(ok(f.api.execution({ executionId: receipt.executionId })).status, 'undone');
  assert.deepEqual(ok(f.execute(p, key)), receipt);
  error(f.execute(p, randomUUID()), 'PERMISSION_DENIED');
});

test('create and delete are reversible; duplicate case aliases are refused', t => {
  const f = fixture(t);
  const p = f.propose([f.change('notes/new.md', 'new\n', 'create'), f.change('notes/a.md', undefined, 'delete')]);
  f.approve(p);
  const receipt = ok(f.execute(p));
  assert.equal(fs.existsSync(path.join(f.files.root, 'notes/a.md')), false);
  assert.equal(f.bytes('notes/new.md').toString(), 'new\n');
  ok(f.api.undo({ executionId: receipt.executionId }));
  assert.equal(fs.existsSync(path.join(f.files.root, 'notes/new.md')), false);
  assert.equal(f.bytes().toString(), 'before a\n');
  error(f.agent.propose({ semesterId: f.semesterId,
    changes: [f.change(), { ...f.change(), path: 'NOTES/A.MD' }] }), 'VALIDATION_ERROR');
});

test('revise clears approval and binds the new file bytes and revision', t => {
  const f = fixture(t);
  const p = f.propose([f.change()]);
  f.approve(p);
  const next = ok(f.agent.revise({ id: p.id, expectedRevision: 1, changes: [f.change('notes/a.md', 'revised\n')] }));
  error(f.execute(p), 'STALE_VERSION');
  error(f.execute(next), 'PERMISSION_DENIED');
  f.approve(next);
  ok(f.execute(next));
  assert.equal(f.bytes().toString(), 'revised\n');
});

test('Session and directory grants apply to reads, proposals, revisions and proposal previews', t => {
  const f = fixture(t);
  error(f.agent.notes.read({ path: 'other/c.md' }), 'PERMISSION_DENIED');
  error(f.agent.propose({ semesterId: f.semesterId, changes: [f.change('other/c.md', 'x')] }), 'PERMISSION_DENIED');
  const noFiles = f.app.createAgent({ sessionId: 'file-session', semesterIds: [f.semesterId] });
  error(noFiles.notes.read({ path: 'notes/a.md' }), 'PERMISSION_DENIED');
  const p = f.propose([f.change()]);
  error(noFiles.getProposal({ id: p.id }), 'PERMISSION_DENIED');
  error(f.agent.revise({ id: p.id, expectedRevision: 1, changes: [f.change('other/c.md', 'x')] }), 'PERMISSION_DENIED');
  const other = f.app.createAgent({ sessionId: 'another-session', semesterIds: [f.semesterId], notePaths: ['notes'] });
  error(other.getProposal({ id: p.id }), 'PERMISSION_DENIED');
  error(f.agent.notes.list({ path: '' }), 'PERMISSION_DENIED');
  assert.equal(ok(f.agent.notes.list({ path: 'notes' })).length, 2);
});

for (const unsafe of ['../outside.md', 'notes/../a.md', '..\\outside.md', '/notes/a.md', 'C:\\outside.md',
  'C:outside.md', '\\\\server\\share\\x.md', 'notes/a.md:secret', 'notes/a.md.', 'notes/a.md ',
  'notes//a.md', 'notes/CON.md', 'notes/lpt1.md', 'notes/x?.md', 'notes/SHORT~1.md',
  '.obsidian/config.md', '.git/config.md', 'backups/a.md', 'cache/a.md', 'credentials/a.md', '.env/a.md']) {
  test(`reject unsafe Windows path: ${unsafe}`, t => {
    const f = fixture(t);
    error(f.api.notes.read({ path: unsafe }), 'PATH_OUTSIDE_ROOT');
    error(f.agent.propose({ semesterId: f.semesterId,
      changes: [{ entityType: 'file', path: unsafe, op: 'create', baseHash: null, after: 'bad' }] }), 'PATH_OUTSIDE_ROOT');
  });
}

test('file list hides excluded folders, non-Markdown, hard links and directory junctions', t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.files.root, '.obsidian'));
  fs.writeFileSync(path.join(f.files.root, 'notes/image.png'), 'image');
  fs.linkSync(path.join(f.files.root, 'other/c.md'), path.join(f.files.root, 'notes/link.md'));
  fs.symlinkSync(path.join(f.files.root, 'other'), path.join(f.files.root, 'notes/junction'), 'junction');
  error(f.api.notes.read({ path: 'notes/link.md' }), 'PATH_OUTSIDE_ROOT');
  error(f.api.notes.read({ path: 'notes/junction/c.md' }), 'PATH_OUTSIDE_ROOT');
  assert.deepEqual(ok(f.agent.notes.list({ path: 'notes' })).map(v => v.path).sort(), ['notes/a.md', 'notes/b.md']);
  assert.equal(ok(f.api.notes.list({ path: '' })).some(v => v.path === '.obsidian'), false);
});

test('approved parent replaced by a junction is rejected before writing', t => {
  const f = fixture(t);
  const p = f.propose([f.change()]);
  f.approve(p);
  fs.renameSync(path.join(f.files.root, 'notes'), path.join(f.files.root, 'saved-notes'));
  fs.symlinkSync(path.join(f.files.root, 'other'), path.join(f.files.root, 'notes'), 'junction');
  error(f.execute(p), 'PATH_OUTSIDE_ROOT');
  assert.equal(f.bytes('saved-notes/a.md').toString(), 'before a\n');
  assert.equal(f.read().todos.length, 0);
});

test('a warmed directory replaced by an in-root junction cannot leak an ungranted sibling note', t => {
  const f = fixture(t);
  ok(f.agent.notes.read({ path: 'notes/a.md' }));
  f.external('other/a.md', 'ungranted sibling text\n');
  fs.renameSync(path.join(f.files.root, 'notes'), path.join(f.files.root, 'saved-notes'));
  fs.symlinkSync(path.join(f.files.root, 'other'), path.join(f.files.root, 'notes'), 'junction');
  error(f.agent.notes.read({ path: 'notes/a.md' }), 'PATH_OUTSIDE_ROOT');
  error(f.agent.notes.list({ path: 'notes' }), 'PATH_OUTSIDE_ROOT');
});

test('root/private storage identity cannot be silently changed on reopen', t => {
  const f = fixture(t);
  f.close();
  const nextPrivate = path.join(f.dir, 'different-private');
  fs.mkdirSync(nextPrivate);
  assert.throws(() => createTimeWorkbench({ filename: f.filename, files: { ...f.files, privateRoot: nextPrivate } }), /persisted authorization/);
  assert.throws(() => createTimeWorkbench({ filename: path.join(f.dir, 'other.sqlite'),
    files: { root: f.files.root, privateRoot: path.join(f.files.root, 'notes') } }), /non-overlapping/);
});

for (const format of ['utf8', 'utf8-bom', 'utf16le', 'utf16be']) {
  test(`preserve ${format} and CRLF; undo is byte exact`, t => {
    let bytes = Buffer.from('before\r\nline\r\n', format.startsWith('utf16') ? 'utf16le' : 'utf8');
    if (format === 'utf16be') bytes.swap16();
    if (format !== 'utf8') bytes = Buffer.concat([Buffer.from(format === 'utf8-bom' ? [0xef, 0xbb, 0xbf] :
      format === 'utf16be' ? [0xfe, 0xff] : [0xff, 0xfe]), bytes]);
    const f = fixture(t, { 'notes/a.md': bytes });
    const read = ok(f.agent.notes.read({ path: 'notes/a.md' }));
    assert.equal(read.encoding, format);
    assert.equal(read.newline, 'crlf');
    assert.equal(read.version, read.sha256);
    const p = f.propose([f.change('notes/a.md', 'after\nline\n')]);
    f.approve(p);
    const receipt = ok(f.execute(p));
    assert.equal(ok(f.agent.notes.read({ path: 'notes/a.md' })).body, 'after\r\nline\r\n');
    ok(f.api.undo({ executionId: receipt.executionId }));
    assert.deepEqual(f.bytes(), bytes);
  });
}

test('invalid encoding, binary, mixed newline edits and large notes fail closed', t => {
  const f = fixture(t, {
    'notes/bad.md': Buffer.from([0xc3, 0x28]), 'notes/binary.md': Buffer.from([0, 1, 2]),
    'notes/mixed.md': 'a\r\nb\n', 'notes/large.md': Buffer.alloc(4 * 1024 * 1024 + 1, 97),
  });
  for (const name of ['bad', 'binary', 'large']) error(f.api.notes.read({ path: `notes/${name}.md` }), 'VALIDATION_ERROR');
  assert.equal(ok(f.api.notes.read({ path: 'notes/mixed.md' })).newline, 'mixed');
  error(f.agent.propose({ semesterId: f.semesterId, changes: [f.change('notes/mixed.md', 'normalize\n')] }), 'VALIDATION_ERROR');
  assert.equal(f.bytes('notes/mixed.md').toString(), 'a\r\nb\n');
});

test('external edits before approval or execution never get overwritten', t => {
  const f = fixture(t);
  const p = f.propose([f.change()]);
  f.external('notes/a.md', 'outside 1\n');
  error(f.api.approve(binding(p)), 'EXTERNAL_CHANGE');
  const q = f.propose([f.change()]);
  f.approve(q);
  f.external('notes/a.md', 'outside 2\n');
  error(f.execute(q), 'EXTERNAL_CHANGE');
  assert.equal(f.bytes().toString(), 'outside 2\n');
  assert.deepEqual(ok(f.api.recovery()), []);
});

test('external edits after execution refuse undo without changing any other target', t => {
  const f = fixture(t);
  const p = f.propose([f.change(), f.change('notes/b.md', 'after b\n'), todoChange()]);
  f.approve(p);
  const receipt = ok(f.execute(p));
  f.external('notes/b.md', 'later edit\n');
  error(f.api.undo({ executionId: receipt.executionId }), 'EXTERNAL_CHANGE');
  assert.equal(f.bytes().toString(), 'after a\n');
  assert.equal(f.bytes('notes/b.md').toString(), 'later edit\n');
  assert.equal(f.read().todos.length, 1);
});

for (const stage of ['after-intent', 'after-temp', 'after-replace', 'after-file']) {
  test(`interruption at ${stage} blocks all writes; reopen compensates mixed storage`, t => {
    const f = fixture(t);
    const p = f.propose([todoChange(), f.change(), f.change('notes/b.md', 'after b\n')]);
    f.approve(p);
    f.reopen(current => { if (current === stage) throw new Error('synthetic fault'); });
    const executionId = error(f.execute(p), 'NEEDS_RECOVERY').details.executionId;
    assert.equal(f.read().todos.length, 1);
    assert.equal(ok(f.api.getProposal({ id: p.id })).status, 'needs_recovery');
    error(f.api.semesters.create(), 'NEEDS_RECOVERY');
    error(f.api.mutate({ semesterId: f.semesterId, changes: [todoChange()], expectedRevision: f.read().revision, idempotencyKey: randomUUID() }), 'NEEDS_RECOVERY');
    f.reopen();
    assert.equal(ok(f.api.recovery())[0].executionId, executionId);
    const recovered = ok(f.api.recover({ executionId }));
    assert.equal(recovered.status, 'recovered');
    assert.equal(f.bytes().toString(), 'before a\n');
    assert.equal(f.bytes('notes/b.md').toString(), 'before b\n');
    assert.equal(f.read().todos.length, 0);
    assert.deepEqual(ok(f.api.recover({ executionId })), recovered);
    assert.deepEqual(ok(f.api.recovery()), []);
    assert.equal(fs.readdirSync(path.join(f.files.root, 'notes')).some(v => v.startsWith('.workdesktop-')), false);
  });
}

test('recovery preflights every file and preserves a later external edit', t => {
  const f = fixture(t);
  const p = f.propose([todoChange(), f.change(), f.change('notes/b.md', 'after b\n')]);
  f.approve(p);
  f.reopen((stage, target) => { if (stage === 'after-file' && target === 'notes/a.md') throw new Error('stop'); });
  const id = error(f.execute(p), 'NEEDS_RECOVERY').details.executionId;
  f.reopen();
  assert.deepEqual(ok(f.api.recovery())[0].files.map(v => v.state), ['after', 'before']);
  f.external('notes/b.md', 'external after crash\n');
  error(f.api.recover({ executionId: id }), 'EXTERNAL_CHANGE');
  assert.equal(f.bytes().toString(), 'after a\n');
  assert.equal(f.bytes('notes/b.md').toString(), 'external after crash\n');
  assert.equal(f.read().todos.length, 1);
  assert.equal(ok(f.api.recovery()).length, 1);
});

test('mixed compensation refuses a later direct database change', t => {
  const f = fixture(t);
  const p = f.propose([todoChange(), f.change()]);
  f.approve(p);
  f.reopen(stage => { if (stage === 'after-file') throw new Error('stop'); });
  const id = error(f.execute(p), 'NEEDS_RECOVERY').details.executionId;
  f.reopen();
  const db = new DatabaseSync(f.filename);
  db.exec("UPDATE todos SET title='direct external change',version=version+1");
  db.close();
  error(f.api.recover({ executionId: id }), 'CONFLICT');
  assert.equal(f.bytes().toString(), 'after a\n');
  assert.equal(f.read().todos[0].title, 'direct external change');
});

test('interrupted undo resumes to undone after reopen rather than reapplying changes', t => {
  const f = fixture(t);
  const p = f.propose([todoChange(), f.change(), f.change('notes/b.md', 'after b\n')]);
  f.approve(p);
  const receipt = ok(f.execute(p));
  f.reopen(stage => { if (stage === 'after-file') throw new Error('undo fault'); });
  error(f.api.undo({ executionId: receipt.executionId }), 'NEEDS_RECOVERY');
  assert.equal(f.read().todos.length, 0);
  f.reopen();
  assert.equal(ok(f.api.recover({ executionId: receipt.executionId })).status, 'undone');
  assert.equal(f.bytes().toString(), 'before a\n');
  assert.equal(f.bytes('notes/b.md').toString(), 'before b\n');
  assert.equal(f.read().todos.length, 0);
});

test('snapshot tampering prevents execution and cannot become a successful receipt', t => {
  const f = fixture(t);
  const p = f.propose([f.change()]);
  f.approve(p);
  const db = new DatabaseSync(f.filename);
  const change = JSON.parse(db.prepare('SELECT changes_json FROM proposals WHERE id=?').get(p.id).changes_json)[0];
  db.close();
  fs.writeFileSync(path.join(f.files.privateRoot, change.afterBlob), 'tampered');
  error(f.execute(p), 'CONFLICT');
  assert.equal(f.bytes().toString(), 'before a\n');
});

test('mixed success updates both stores and precise undo preserves unrelated later todos', t => {
  const f = fixture(t);
  const p = f.propose([todoChange(), f.change()]);
  f.approve(p);
  const receipt = ok(f.execute(p));
  ok(f.api.mutate({ semesterId: f.semesterId, changes: [{ ...todoChange(), after: { title: 'Unrelated' } }],
    expectedRevision: f.read().revision, idempotencyKey: randomUUID() }));
  ok(f.api.undo({ executionId: receipt.executionId }));
  assert.deepEqual(f.read().todos.map(v => v.title), ['Unrelated']);
  assert.equal(f.bytes().toString(), 'before a\n');
});

test('persisted recovery barrier also blocks time-only connections without note authorization', t => {
  const f = fixture(t);
  const p = f.propose([f.change()]);
  f.approve(p);
  f.reopen(stage => { if (stage === 'after-intent') throw new Error('stop'); });
  error(f.execute(p), 'NEEDS_RECOVERY');
  const other = createTimeWorkbench({ filename: f.filename });
  try {
    ok(other.trusted.read({ semesterId: f.semesterId }));
    error(other.trusted.semesters.create(), 'NEEDS_RECOVERY');
  } finally { other.close(); }
});

test('actual worker termination after a file rename is recognized and recoverable', async t => {
  const f = fixture(t);
  const p = f.propose([todoChange(), f.change(), f.change('notes/b.md', 'after b\n')]);
  f.approve(p);
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const result = await worker(f, { input, crashStage: 'after-replace' });
  assert.equal(result.exitCode, 73);
  f.reopen();
  const pending = ok(f.api.recovery())[0];
  assert.equal(ok(f.api.execution({ executionId: pending.executionId })).status, 'needs_recovery');
  ok(f.api.recover({ executionId: pending.executionId }));
  assert.equal(f.read().todos.length, 0);
  assert.equal(f.bytes().toString(), 'before a\n');
});

test('two workers with one idempotency key produce one mixed execution', async t => {
  const f = fixture(t);
  const p = f.propose([todoChange(), f.change()]);
  f.approve(p);
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const results = await Promise.all([worker(f, { input }), worker(f, { input })]);
  for (const r of results) {
    assert.equal(r.exitCode, 0);
    if (!r.result.ok) assert.ok(['NEEDS_RECOVERY', 'CONFLICT'].includes(r.result.error.code), JSON.stringify(r));
  }
  const receipt = ok(f.api.execute(input));
  assert.equal(f.read().todos.length, 1);
  const db = new DatabaseSync(f.filename);
  assert.equal(db.prepare('SELECT count(*) n FROM executions WHERE idempotency_key=?').get(input.idempotencyKey).n, 1);
  db.close();
  assert.equal(receipt.status, 'applied');
});

test('lost mixed execution acknowledgement returns the original persisted receipt', async t => {
  const f = fixture(t);
  const p = f.propose([todoChange(), f.change()]);
  f.approve(p);
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  assert.equal((await worker(f, { input, lostAck: true })).exitCode, 74);
  f.reopen();
  const receipt = ok(f.api.execute(input));
  assert.equal(receipt.status, 'applied');
  assert.equal(f.read().todos.length, 1);
  error(f.api.execute({ ...input, contentHash: 'different' }), 'VALIDATION_ERROR');
});

test('v1 schema upgrades transactionally without losing time data; unknown versions refuse', t => {
  const f = fixture(t);
  ok(f.api.mutate({ semesterId: f.semesterId, changes: [todoChange()], expectedRevision: f.read().revision, idempotencyKey: randomUUID() }));
  f.close();
  const db = new DatabaseSync(f.filename);
  removeTimeTracking(db);
  db.exec(`ALTER TABLE todos DROP COLUMN category_detail; ALTER TABLE todos DROP COLUMN completion_since; ALTER TABLE todos DROP COLUMN completion_date;
    DROP TABLE proposal_sources; DROP TABLE approvals; ALTER TABLE executions DROP COLUMN approval_id;
    DROP TABLE migration_id_map; DROP TABLE migration_batches; DROP TABLE file_snapshots; DROP TABLE file_operations;
    DELETE FROM schema_migrations WHERE version>1; PRAGMA user_version=1;`);
  db.close();
  f.reopen();
  assert.equal(f.read().todos.length, 1);
  const upgraded = new DatabaseSync(f.filename);
  assert.equal(upgraded.prepare('PRAGMA user_version').get().user_version, 9);
  assert.equal(upgraded.prepare('PRAGMA foreign_key_check').all().length, 0);
  upgraded.close();
});

test('schema upgrade failure rolls back DDL and retains v1 business data', t => {
  const f = fixture(t);
  ok(f.api.mutate({ semesterId: f.semesterId, changes: [todoChange()], expectedRevision: f.read().revision, idempotencyKey: randomUUID() }));
  f.close();
  const db = new DatabaseSync(f.filename);
  removeTimeTracking(db);
  db.exec(`ALTER TABLE todos DROP COLUMN category_detail; ALTER TABLE todos DROP COLUMN completion_since; ALTER TABLE todos DROP COLUMN completion_date;
    DROP TABLE proposal_sources; DROP TABLE approvals; ALTER TABLE executions DROP COLUMN approval_id;
    DROP TABLE migration_id_map; DROP TABLE migration_batches; DROP TABLE file_snapshots; DROP TABLE file_operations;
    DELETE FROM schema_migrations WHERE version>1;
    PRAGMA user_version=1;
    CREATE TRIGGER reject_upgrade BEFORE INSERT ON schema_migrations WHEN NEW.version=2
    BEGIN SELECT RAISE(ABORT,'synthetic migration fault'); END;`);
  db.close();
  assert.throws(() => createTimeWorkbench({ filename: f.filename, files: f.files }), /synthetic migration fault/);
  const checkDb = new DatabaseSync(f.filename);
  assert.equal(checkDb.prepare('PRAGMA user_version').get().user_version, 1);
  assert.equal(checkDb.prepare('SELECT count(*) n FROM todos').get().n, 1);
  assert.equal(checkDb.prepare("SELECT count(*) n FROM sqlite_master WHERE name='file_operations'").get().n, 0);
  checkDb.close();
});

test('Chinese note paths and case-insensitive Windows reads preserve target identity', t => {
  const f = fixture(t, { 'notes/学习记录.md': '原始内容\n' });
  const read = ok(f.agent.notes.read({ path: 'NOTES/学习记录.MD' }));
  assert.equal(read.body, '原始内容\n');
  const p = f.propose([f.change('notes/学习记录.md', '明天学习\n')]);
  f.approve(p);
  const receipt = ok(f.execute(p));
  assert.equal(f.bytes('notes/学习记录.md').toString(), '明天学习\n');
  ok(f.api.undo({ executionId: receipt.executionId }));
  assert.equal(f.bytes('notes/学习记录.md').toString(), '原始内容\n');
});

test('a stale read baseline cannot be turned into a new approved proposal', t => {
  const f = fixture(t);
  const change = f.change();
  f.external('notes/a.md', 'external\n');
  error(f.agent.propose({ semesterId: f.semesterId, changes: [change] }), 'EXTERNAL_CHANGE');
  assert.equal(f.bytes().toString(), 'external\n');
});

test('external create racing the last pre-write check is retained and requires recovery', t => {
  const f = fixture(t);
  const p = f.propose([f.change('notes/new.md', 'proposed\n', 'create')]);
  f.approve(p);
  f.reopen(stage => { if (stage === 'before-replace') f.external('notes/new.md', 'external created\n'); });
  const id = error(f.execute(p), 'NEEDS_RECOVERY').details.executionId;
  f.reopen();
  error(f.api.recover({ executionId: id }), 'EXTERNAL_CHANGE');
  assert.equal(f.bytes('notes/new.md').toString(), 'external created\n');
});

test('crash between exclusive creation and temporary-link removal is recoverable', async t => {
  const f = fixture(t);
  const p = f.propose([f.change('notes/new.md', 'new bytes\n', 'create')]);
  f.approve(p);
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const result = await worker(f, { input, crashStage: 'after-create-link' });
  assert.equal(result.exitCode, 73);
  f.reopen();
  const id = ok(f.api.recovery())[0].executionId;
  ok(f.api.recover({ executionId: id }));
  assert.equal(fs.existsSync(path.join(f.files.root, 'notes/new.md')), false);
  assert.equal(fs.readdirSync(path.join(f.files.root, 'notes')).some(v => v.startsWith('.workdesktop-')), false);
});

test('a second interruption during recovery remains recoverable across another reopen', t => {
  const f = fixture(t);
  const p = f.propose([todoChange(), f.change(), f.change('notes/b.md', 'after b\n')]);
  f.approve(p);
  f.reopen((stage, target) => { if (stage === 'after-file' && target === 'notes/b.md') throw new Error('apply interruption'); });
  const id = error(f.execute(p), 'NEEDS_RECOVERY').details.executionId;
  f.reopen(stage => { if (stage === 'after-file') throw new Error('recovery interruption'); });
  error(f.api.recover({ executionId: id }), 'NEEDS_RECOVERY');
  f.reopen();
  ok(f.api.recover({ executionId: id }));
  assert.equal(f.bytes().toString(), 'before a\n');
  assert.equal(f.bytes('notes/b.md').toString(), 'before b\n');
  assert.equal(f.read().todos.length, 0);
});

test('corrupted recovery snapshot never overwrites any target', t => {
  const f = fixture(t);
  const p = f.propose([f.change()]);
  f.approve(p);
  f.reopen(stage => { if (stage === 'after-file') throw new Error('stop'); });
  const id = error(f.execute(p), 'NEEDS_RECOVERY').details.executionId;
  f.reopen();
  const db = new DatabaseSync(f.filename);
  const change = JSON.parse(db.prepare('SELECT files_json FROM file_operations WHERE execution_id=?').get(id).files_json)[0];
  db.close();
  fs.writeFileSync(path.join(f.files.privateRoot, change.beforeBlob), 'corrupted snapshot');
  error(f.api.recover({ executionId: id }), 'CONFLICT');
  assert.equal(f.bytes().toString(), 'after a\n');
  assert.equal(ok(f.api.recovery()).length, 1);
});

test('a mixed SQL failure before intent rolls back time and records a failed receipt without touching notes', t => {
  const f = fixture(t);
  const p = f.propose([todoChange(), f.change()]);
  f.approve(p);
  const db = new DatabaseSync(f.filename);
  db.exec("CREATE TRIGGER mixed_fault BEFORE INSERT ON todos BEGIN SELECT RAISE(ABORT,'private synthetic diagnostics'); END");
  const key = randomUUID();
  const failure = error(f.execute(p, key), 'INTERNAL');
  assert.equal(JSON.stringify(failure).includes('private synthetic'), false);
  assert.equal(f.read().todos.length, 0);
  assert.equal(f.bytes().toString(), 'before a\n');
  assert.deepEqual(ok(f.api.recovery()), []);
  assert.equal(db.prepare('SELECT status FROM executions WHERE idempotency_key=?').get(key).status, 'failed');
  assert.equal(ok(f.api.getProposal({ id: p.id })).status, 'failed');
  error(f.execute(p, key), 'CONFLICT');
  db.close();
});
