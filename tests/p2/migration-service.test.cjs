const test = require('node:test');
const { removeTimeTracking } = require('./legacy-time-schema.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { Worker } = require('node:worker_threads');
const { createTimeWorkbench } = require('../../src/main/time/workbench.cjs');
const { testDirectory } = require('./test-directory.cjs');
const { sample } = require('./migration-fixture.cjs');

const ok = result => { assert.equal(result.ok, true, JSON.stringify(result)); return result.data; };
const error = (result, code) => { assert.equal(result.ok, false, JSON.stringify(result)); if (code) assert.equal(result.error.code, code); return result.error; };
const binding = p => ({ id: p.id, revision: p.revision, contentHash: p.contentHash });
function fixture(t, options = {}) {
  const dir = testDirectory('workdesktop-p2-05-');
  const filename = path.join(dir, 'business.sqlite');
  let app = createTimeWorkbench({ filename, ...options });
  t.after(() => app?.close());
  const f = {
    dir, filename,
    get app() { return app; },
    get api() { return app.trusted.migration; },
    close() { app.close(); app = null; },
    reopen(fault = () => {}) { app?.close(); app = createTimeWorkbench({ filename, fault }); },
    preview(raw = sample(), extra = {}) { return ok(f.api.preview({ sourceText: JSON.stringify(raw),
      sourceName: 'synthetic.json', mode: 'overwrite', ...extra })); },
    apply(p) { ok(f.api.approve(binding(p))); return ok(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() })); },
    exported() { return ok(f.api.export({})).data; },
  };
  return f;
}

test('all semesters, all business fields and relations survive legacy import and portable roundtrip', t => {
  const f = fixture(t);
  const source = sample();
  const p = f.preview(source);
  assert.equal(p.status, 'pending');
  assert.equal(ok(f.app.trusted.semesters.list()).length, 0);
  const receipt = f.apply(p);
  assert.equal(receipt.comparison.matched, true);
  assert.deepEqual(f.exported(), p.target);
  const target = f.exported();
  assert.equal(target.activeSemesterId, source.activeSemesterId);
  for (const [id, term] of Object.entries(source.semesters)) {
    const actual = target.semesters[id];
    assert.equal(actual.settings.name, term.settings.semesterName);
    for (const group of ['courses', 'todos', 'schedules']) for (const item of term[group]) {
      const imported = actual[group].find(i => i.id === item.id);
      for (const [field, value] of Object.entries(item)) {
        assert.deepEqual(imported[field], field === 'doneDates' ? value.slice().sort() : value);
      }
    }
  }
  const second = fixture(t);
  second.apply(second.preview(target));
  assert.deepEqual(second.exported(), target);
  const db = new DatabaseSync(f.filename);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM migration_id_map').get().n, 14);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  db.close();
});

test('only trusted caller can migrate; explicit exact preview approval is mandatory', t => {
  const f = fixture(t);
  const p = f.preview();
  error(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() }), 'VALIDATION_ERROR');
  error(f.api.approve({ ...binding(p), approved: true }), 'VALIDATION_ERROR');
  error(f.api.approve({ ...binding(p), revision: 2 }), 'STALE_VERSION');
  error(f.api.approve({ ...binding(p), contentHash: 'stale' }), 'STALE_VERSION');
  assert.equal(f.app.createAgent({ sessionId: 'test', semesterIds: [randomUUID()] }).migration, undefined);
  f.apply(p);
});

test('missing legacy fields migrate types, importance and routine/group order without per-item zeroing', t => {
  const f = fixture(t);
  const raw = { settings: {}, todos: [
    { id: randomUUID(), title: 'Zulu', category: 'project', important: true },
    { id: randomUUID(), title: 'Alpha', category: 'project' },
    { id: randomUUID(), title: 'Second', dueDate: '2026-11-20' },
    { id: randomUUID(), title: 'First', dueDate: '2026-11-21' },
    { id: randomUUID(), title: 'No date' },
  ] };
  const p = f.preview(raw);
  assert.equal(p.report.sourceVersion, 1);
  assert.equal(p.report.transformations.length > 0, true);
  f.apply(p);
  const term = Object.values(f.exported().semesters)[0];
  const find = name => term.todos.find(t => t.title === name);
  assert.equal(find('Alpha').order, 0);
  assert.equal(find('Zulu').order, 1);
  assert.equal(find('Zulu').importance, 5);
  assert.equal(find('Second').order, 0);
  assert.equal(find('First').order, 1);
  assert.equal(find('No date').todoType, 'undated');
});

test('legacy completed parents migrate to nonfailed schedules, with visible field transformations', t => {
  const f = fixture(t);
  const raw = sample();
  const term = Object.values(raw.semesters)[0];
  term.todos[0].done = true;
  term.schedules[0].done = false;
  const p = f.preview(raw);
  const actual = p.target.semesters[Object.keys(raw.semesters)[0]];
  assert.equal(actual.todos.find(i => i.id === term.todos[0].id).done, false);
  assert.equal(actual.schedules.find(i => i.id === term.schedules[0].id).done, true);
  assert.equal(actual.schedules.find(i => i.id === term.schedules[1].id).failed, true);
  assert.equal(p.report.transformations.some(i => i.path.endsWith('/todos/0/done')), true);
  f.apply(p);
});

test('v3 retains independent parent completion instead of rerunning legacy migrations', t => {
  const f = fixture(t);
  f.apply(f.preview());
  const portable = f.exported();
  Object.values(portable.semesters)[0].todos.find(i => i.todoType === 'normal').done = true;
  const other = fixture(t);
  const p = other.preview(portable);
  assert.equal(p.status, 'pending');
  other.apply(p);
  assert.deepEqual(other.exported(), portable);
});

for (const where of ['root', 'semester', 'settings', 'holiday', 'course', 'todo', 'schedule']) {
  test(`unknown ${where} fields produce a blocked report and never persist unknown values`, t => {
    const f = fixture(t);
    const raw = sample();
    const term = Object.values(raw.semesters)[0];
    const target = { root: raw, semester: term, settings: term.settings, holiday: term.settings.holidays[0],
      course: term.courses[0], todo: term.todos[0], schedule: term.schedules[0] }[where];
    target.unknown = 'synthetic-sensitive-unknown';
    const p = f.preview(raw);
    assert.equal(p.status, 'blocked');
    assert.ok(p.report.unknownFields.length > 0);
    assert.equal(JSON.stringify(p).includes('synthetic-sensitive-unknown'), false);
    error(f.api.approve(binding(p)), 'VALIDATION_ERROR');
    const db = new DatabaseSync(f.filename);
    const persisted = db.prepare('SELECT * FROM migration_batches').get();
    assert.equal(JSON.stringify(persisted).includes('synthetic-sensitive-unknown'), false);
    db.close();
  });
}

for (const [name, change] of [
  ['broken todo relation', term => { term.schedules[0].todoId = randomUUID(); }],
  ['fractional order', term => { term.todos[0].order = 1.5; }],
  ['negative order', term => { term.todos[0].order = -1; }],
  ['invalid date', term => { term.schedules[0].date = '2026-02-30'; }],
  ['not Monday', term => { term.settings.firstWeekMonday = '2026-09-08'; }],
  ['holiday conflict', term => { term.schedules[0].date = '2026-10-01'; }],
  ['schedule conflict', term => { term.schedules[1].startTime = '14:30'; }],
  ['dual schedule flags', term => { term.schedules[0].failed = true; }],
  ['course conflict', term => { term.courses.push({ ...term.courses[0], id: randomUUID() }); }],
  ['missing anchor', term => { term.settings.firstWeekMonday = null; }],
  ['routine completion', term => { term.todos[1].done = true; }],
  ['duplicate id', term => { term.todos[1].id = term.todos[0].id; }],
]) {
  test(`invalid legacy ${name} blocks all semesters without partial writes`, t => {
    const f = fixture(t);
    const raw = sample();
    change(Object.values(raw.semesters)[0]);
    const p = f.preview(raw);
    assert.equal(p.status, 'blocked', JSON.stringify(p.report));
    assert.ok(p.report.errors.length > 0);
    assert.equal(p.target, null);
    assert.equal(ok(f.app.trusted.semesters.list()).length, 0);
  });
}

test('AI credentials are excluded from persisted snapshots and export; canonical source duplicate detection ignores AI and whitespace', t => {
  const f = fixture(t);
  const raw = sample();
  raw.ai = { apiKey: 'synthetic-do-not-copy', model: 'old-ai' };
  const original = JSON.stringify(raw);
  const sourcePath = path.join(f.dir, 'synthetic-source.json');
  fs.writeFileSync(sourcePath, original, { flag: 'wx' });
  const p = f.preview(raw);
  assert.deepEqual(p.report.excludedFields, ['$/ai']);
  f.apply(p);
  assert.equal(JSON.stringify(f.exported()).includes('synthetic-do-not-copy'), false);
  const db = new DatabaseSync(f.filename);
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM migration_batches').all()).includes('synthetic-do-not-copy'), false);
  db.close();
  assert.equal(fs.readFileSync(sourcePath, 'utf8'), original);
  raw.ai.apiKey = 'different-synthetic-key';
  const again = ok(f.api.preview({ sourceText: JSON.stringify(raw, null, 4), sourceName: 'copy.json', mode: 'overwrite' }));
  assert.equal(again.status, 'blocked');
  assert.equal(again.report.errors.some(e => e.code === 'DUPLICATE_SOURCE'), true);
  assert.equal(again.sourceHash === p.sourceHash, false);
  assert.equal(again.businessHash, p.businessHash);
});

test('duplicate override is a new visible approved batch and remaps collisions including tombstones', t => {
  const f = fixture(t);
  const raw = sample();
  f.apply(f.preview(raw));
  const old = f.exported();
  const p = f.preview(raw, { allowDuplicate: true });
  assert.equal(p.status, 'pending');
  assert.equal(p.report.mappings.every(m => m.remapped), true);
  f.apply(p);
  const after = f.exported();
  assert.equal(Object.keys(after.semesters).some(id => Object.hasOwn(old.semesters, id)), false);
  const third = f.preview(raw, { allowDuplicate: true });
  assert.equal(third.report.mappings.every(m => m.remapped), true);
  f.apply(third);
  for (const term of Object.values(f.exported().semesters)) {
    assert.equal(term.schedules.every(s => term.todos.some(t => t.id === s.todoId)), true);
  }
});

test('as-new requires explicit source selection for a multi-semester file and preserves all local time data', t => {
  const f = fixture(t);
  f.apply(f.preview());
  const old = f.exported();
  const raw = sample();
  error(f.api.preview({ sourceText: JSON.stringify(raw), sourceName: 'x', mode: 'as-new' }), 'VALIDATION_ERROR');
  const sourceId = Object.keys(raw.semesters)[1];
  const p = f.preview(raw, { mode: 'as-new', sourceSemesterId: sourceId });
  f.apply(p);
  const actual = f.exported();
  assert.equal(Object.keys(actual.semesters).length, 3);
  for (const [id, term] of Object.entries(old.semesters)) assert.deepEqual(actual.semesters[id], term);
  assert.equal(actual.semesters[actual.activeSemesterId].settings.name, raw.semesters[sourceId].settings.semesterName);
});

test('overlapping source IDs across semesters remap safely and retain per-semester schedule relations', t => {
  const f = fixture(t);
  const raw = sample();
  const [a, b] = Object.values(raw.semesters);
  b.todos[0].id = a.todos[0].id;
  b.schedules.forEach(s => { s.todoId = a.todos[0].id; });
  const p = f.preview(raw);
  assert.equal(p.status, 'pending');
  assert.equal(p.report.mappings.some(m => m.entityType === 'todo' && m.remapped), true);
  f.apply(p);
  for (const term of Object.values(f.exported().semesters)) {
    assert.equal(term.schedules.every(s => term.todos.some(todo => todo.id === s.todoId)), true);
  }
});

test('destination edit or active selection change invalidates preview and prior approval', t => {
  const f = fixture(t);
  f.apply(f.preview());
  const p = f.preview();
  ok(f.api.approve(binding(p)));
  ok(f.app.trusted.semesters.create({ name: 'Changed after approval' }));
  error(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() }), 'STALE_VERSION');
  error(f.api.approve(binding(p)), 'STALE_VERSION');
});

test('idempotency survives reopen, rejects other batches, and never reexecutes an undone migration', t => {
  const f = fixture(t);
  const p = f.preview();
  ok(f.api.approve(binding(p)));
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const first = ok(f.api.execute(input));
  f.reopen();
  assert.deepEqual(ok(f.api.execute(input)), first);
  const other = f.preview();
  ok(f.api.approve(binding(other)));
  error(f.api.execute({ ...binding(other), idempotencyKey: input.idempotencyKey }), 'CONFLICT');
  ok(f.api.undo({ id: p.id }));
  assert.deepEqual(ok(f.api.execute(input)), first);
  assert.equal(ok(f.api.get({ id: p.id })).status, 'undone');
  assert.equal(ok(f.app.trusted.semesters.list()).length, 0);
});

test('overwrite preserves non-time app_settings, proposals and executions, then undo restores prior data', t => {
  const f = fixture(t);
  const semester = ok(f.app.trusted.semesters.create({ name: 'Original' }));
  const agent = f.app.createAgent({ sessionId: 'original', semesterIds: [semester.id] });
  const proposal = ok(agent.propose({ semesterId: semester.id, changes: [{ entityType: 'todo', op: 'create', after: { title: 'Original todo' } }] }));
  ok(f.app.trusted.approve(binding(proposal)));
  const execution = ok(f.app.trusted.execute({ ...binding(proposal), idempotencyKey: randomUUID() }));
  const before = f.exported();
  const db = new DatabaseSync(f.filename);
  db.prepare('INSERT INTO app_settings VALUES(?,?)').run('layout', 'synthetic-layout');
  const p = f.preview();
  f.apply(p);
  assert.equal(db.prepare("SELECT value FROM app_settings WHERE key='layout'").get().value, 'synthetic-layout');
  assert.equal(db.prepare('SELECT status FROM executions WHERE id=?').get(execution.executionId).status, 'applied');
  f.reopen();
  const undo = ok(f.api.undo({ id: p.id }));
  assert.equal(undo.comparison.matched, true);
  assert.deepEqual(f.exported(), before);
  assert.deepEqual(ok(f.api.undo({ id: p.id })), undo);
  assert.equal(db.prepare("SELECT value FROM app_settings WHERE key='layout'").get().value, 'synthetic-layout');
  db.close();
});

test('undo rejects any later time edit instead of discarding newer records', t => {
  const f = fixture(t);
  const p = f.preview();
  f.apply(p);
  ok(f.app.trusted.semesters.create({ name: 'Later' }));
  const before = f.exported();
  error(f.api.undo({ id: p.id }), 'CONFLICT');
  assert.deepEqual(f.exported(), before);
});

test('SQL fault midway through multiple semesters rolls back business data, mappings result and audit', t => {
  const f = fixture(t);
  f.apply(f.preview());
  const before = f.exported();
  const raw = sample();
  Object.values(raw.semesters)[1].settings.semesterName = 'REJECT_SYNTHETIC';
  const p = f.preview(raw);
  ok(f.api.approve(binding(p)));
  const db = new DatabaseSync(f.filename);
  db.exec("CREATE TRIGGER reject_import BEFORE INSERT ON semesters WHEN NEW.name='REJECT_SYNTHETIC' BEGIN SELECT RAISE(ABORT,'synthetic internal'); END");
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const events = [];
  f.app.subscribe(e => events.push(e));
  error(f.api.execute(input), 'INTERNAL');
  assert.deepEqual(events, []);
  assert.deepEqual(f.exported(), before);
  assert.equal(ok(f.api.get({ id: p.id })).status, 'approved');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='migration.apply' AND target_id=?").get(p.id).n, 0);
  db.exec('DROP TRIGGER reject_import');
  assert.equal(ok(f.api.execute(input)).comparison.matched, true);
  db.close();
});

test('post-import field comparison failure rolls back instead of claiming success', t => {
  const f = fixture(t);
  const p = f.preview();
  ok(f.api.approve(binding(p)));
  const db = new DatabaseSync(f.filename);
  db.exec("CREATE TRIGGER alter_import AFTER INSERT ON todos BEGIN UPDATE todos SET title='altered' WHERE id=NEW.id; END");
  error(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() }), 'VALIDATION_ERROR');
  assert.equal(ok(f.app.trusted.semesters.list()).length, 0);
  assert.equal(ok(f.api.get({ id: p.id })).status, 'approved');
  db.close();
});

test('tampered persisted plan or snapshot cannot inherit a valid approval', t => {
  const f = fixture(t);
  const p = f.preview();
  ok(f.api.approve(binding(p)));
  const db = new DatabaseSync(f.filename);
  const row = db.prepare('SELECT plan_json FROM migration_batches WHERE id=?').get(p.id);
  const plan = JSON.parse(row.plan_json);
  plan.target.states[0].todos[0].title = 'tampered';
  db.prepare('UPDATE migration_batches SET plan_json=? WHERE id=?').run(JSON.stringify(plan), p.id);
  error(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() }), 'VALIDATION_ERROR');
  assert.equal(ok(f.app.trusted.semesters.list()).length, 0);
  db.close();
});

test('migration blocks under an unresolved file journal across connections', t => {
  const f = fixture(t);
  const p = f.preview();
  ok(f.api.approve(binding(p)));
  const db = new DatabaseSync(f.filename);
  const id = randomUUID();
  db.prepare("INSERT INTO executions(id,semester_id,idempotency_key,request_hash,status,started_at,changes_json) VALUES(?,?,?,?,'executing',?,'[]')")
    .run(id, randomUUID(), randomUUID(), 'x', new Date().toISOString());
  db.prepare("INSERT INTO file_operations VALUES(?,'apply','needs_recovery','{}','[]',NULL,?)").run(id, new Date().toISOString());
  error(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() }), 'NEEDS_RECOVERY');
  error(f.api.preview({ sourceText: '{}', sourceName: 'x', mode: 'overwrite' }), 'NEEDS_RECOVERY');
  assert.equal(ok(f.app.trusted.semesters.list()).length, 0);
  db.close();
});

test('schema 2 upgrades atomically while retaining file and time records', t => {
  const f = fixture(t);
  const semester = ok(f.app.trusted.semesters.create({ name: 'Schema 2' }));
  f.close();
  const db = new DatabaseSync(f.filename);
  removeTimeTracking(db);
  db.exec(`ALTER TABLE todos DROP COLUMN category_detail; ALTER TABLE todos DROP COLUMN completion_since; ALTER TABLE todos DROP COLUMN completion_date;
    DROP TABLE proposal_sources; DROP TABLE approvals; ALTER TABLE executions DROP COLUMN approval_id;
    DROP TABLE migration_id_map; DROP TABLE migration_batches;
    DELETE FROM schema_migrations WHERE version>=3; PRAGMA user_version=2;`);
  db.exec("CREATE TRIGGER reject_v3 BEFORE INSERT ON schema_migrations WHEN NEW.version=3 BEGIN SELECT RAISE(ABORT,'reject'); END");
  assert.throws(() => createTimeWorkbench({ filename: f.filename }));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='migration_batches'").get(), undefined);
  db.exec('DROP TRIGGER reject_v3');
  db.close();
  f.reopen();
  assert.equal(ok(f.app.trusted.read({ semesterId: semester.id })).semester.name, 'Schema 2');
  const checkDb = new DatabaseSync(f.filename);
  assert.equal(checkDb.prepare('PRAGMA user_version').get().user_version, 7);
  checkDb.close();
});

test('real worker termination before COMMIT leaves only the approved plan; retry applies once', async t => {
  const f = fixture(t);
  f.apply(f.preview());
  const before = f.exported();
  const p = f.preview();
  ok(f.api.approve(binding(p)));
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const worker = new Worker(path.join(__dirname, 'migration-worker.cjs'), {
    workerData: { filename: f.filename, input, stage: 'migration-before-commit' },
  });
  const exit = await new Promise((resolve, reject) => { worker.once('error', reject); worker.once('exit', resolve); });
  assert.equal(exit, 73);
  f.reopen();
  assert.deepEqual(f.exported(), before);
  assert.equal(ok(f.api.get({ id: p.id })).status, 'approved');
  const receipt = ok(f.api.execute(input));
  f.reopen();
  assert.deepEqual(ok(f.api.execute(input)), receipt);
});

test('a lost committed receipt is safely replayed after real worker exit', async t => {
  const f = fixture(t);
  const p = f.preview();
  ok(f.api.approve(binding(p)));
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const worker = new Worker(path.join(__dirname, 'migration-worker.cjs'), { workerData: { filename: f.filename, input } });
  const exit = await new Promise((resolve, reject) => { worker.once('error', reject); worker.once('exit', resolve); });
  assert.equal(exit, 74);
  f.reopen();
  assert.equal(ok(f.api.execute(input)).comparison.matched, true);
  assert.equal(Object.keys(f.exported().semesters).length, 2);
});

test('input format boundaries fail without leaking invalid JSON or writing batches', t => {
  const f = fixture(t);
  for (const sourceText of ['{private-invalid', 'null', '[]', '{"version":99}', '{"formatVersion":3,"semesters":{}}', 'x'.repeat(8 * 1024 * 1024 + 1)]) {
    error(f.api.preview({ sourceText, sourceName: 'synthetic', mode: 'overwrite' }), 'VALIDATION_ERROR');
  }
  const db = new DatabaseSync(f.filename);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM migration_batches').get().n, 0);
  db.close();
});

test('export selected semesters excludes local settings, migration history and proposal records', t => {
  const f = fixture(t);
  f.apply(f.preview());
  const id = Object.keys(f.exported().semesters)[0];
  const result = ok(f.api.export({ semesterIds: [id] }));
  assert.deepEqual(Object.keys(result.data).sort(), ['activeSemesterId', 'formatVersion', 'semesters']);
  assert.deepEqual(Object.keys(result.data.semesters), [id]);
  assert.equal(result.data.activeSemesterId, id);
  assert.deepEqual(JSON.parse(result.text), result.data);
  assert.match(result.contentHash, /^sha256:[a-f0-9]{64}$/);
  error(f.api.export({ semesterIds: [id, id] }), 'VALIDATION_ERROR');
  error(f.api.export({ semesterIds: [randomUUID()] }), 'VALIDATION_ERROR');
});

test('as-new undo leaves preexisting semester revisions unchanged; history survives reopen', t => {
  const f = fixture(t);
  f.apply(f.preview());
  const before = ok(f.app.trusted.semesters.list()).map(s => ok(f.app.trusted.read({ semesterId: s.id })));
  const raw = sample();
  const p = f.preview(raw, { mode: 'as-new', sourceSemesterId: Object.keys(raw.semesters)[0] });
  f.apply(p);
  for (const state of before) assert.deepEqual(ok(f.app.trusted.read({ semesterId: state.semester.id })), state);
  ok(f.api.undo({ id: p.id }));
  for (const state of before) assert.deepEqual(ok(f.app.trusted.read({ semesterId: state.semester.id })), state);
  f.reopen();
  const history = ok(f.api.list({}));
  assert.equal(history.length, 2);
  assert.equal(history[0].status, 'undone');
  assert.equal(history[0].id, p.id);
});

test('concurrent workers with one approved migration produce a single commit and receipt', async t => {
  const f = fixture(t);
  const p = f.preview();
  ok(f.api.approve(binding(p)));
  const input = { ...binding(p), idempotencyKey: randomUUID() };
  const run = () => new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'migration-worker.cjs'), {
      workerData: { filename: f.filename, input, reply: true },
    });
    let message;
    worker.once('message', value => { message = value; });
    worker.once('error', reject);
    worker.once('exit', code => code === 0 ? resolve(message) : reject(new Error(`Worker exit ${code}`)));
  });
  const [a, b] = await Promise.all([run(), run()]);
  assert.deepEqual(ok(a), ok(b));
  const db = new DatabaseSync(f.filename);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='migration.apply' AND target_id=?").get(p.id).n, 1);
  db.close();
});

test('undo fault rolls back every restored semester and remains retryable', t => {
  const f = fixture(t);
  f.apply(f.preview());
  const before = f.exported();
  const p = f.preview();
  f.apply(p);
  const imported = f.exported();
  f.reopen(stage => { if (stage === 'migration-after-semester') throw new Error('synthetic undo fault'); });
  error(f.api.undo({ id: p.id }), 'INTERNAL');
  assert.deepEqual(f.exported(), imported);
  assert.equal(ok(f.api.get({ id: p.id })).status, 'applied');
  f.reopen();
  ok(f.api.undo({ id: p.id }));
  assert.deepEqual(f.exported(), before);
});

test('tampered ID maps are detected before any destination data changes', t => {
  const f = fixture(t);
  const p = f.preview();
  ok(f.api.approve(binding(p)));
  const db = new DatabaseSync(f.filename);
  db.prepare('UPDATE migration_id_map SET target_id=? WHERE batch_id=? AND entity_type=?').run(randomUUID(), p.id, 'todo');
  error(f.api.execute({ ...binding(p), idempotencyKey: randomUUID() }), 'VALIDATION_ERROR');
  assert.equal(ok(f.app.trusted.semesters.list()).length, 0);
  db.close();
});

test('independent SQLite backup retains migration approval, source snapshot and ID maps before import', async t => {
  const f = fixture(t);
  f.apply(f.preview());
  const before = f.exported();
  const p = f.preview();
  ok(f.api.approve(binding(p)));
  const filename = path.join(f.dir, 'independent-before-import.sqlite');
  ok(await f.app.backupTo(filename));
  f.apply(p);
  const restored = createTimeWorkbench({ filename });
  try {
    assert.deepEqual(ok(restored.trusted.migration.export({})).data, before);
    assert.equal(ok(restored.trusted.migration.get({ id: p.id })).status, 'approved');
    assert.equal(ok(restored.trusted.migration.execute({ ...binding(p), idempotencyKey: randomUUID() })).comparison.matched, true);
    ok(restored.trusted.migration.undo({ id: p.id }));
    assert.deepEqual(ok(restored.trusted.migration.export({})).data, before);
  } finally { restored.close(); }
});
