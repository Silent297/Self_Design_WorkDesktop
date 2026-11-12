const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createTimeWorkbench } = require(process.argv[2]);
const dir = path.resolve(process.argv[3]);
fs.mkdirSync(dir);
const files = { root: path.join(dir, 'vault'), privateRoot: path.join(dir, 'private') };
fs.mkdirSync(files.root);
fs.mkdirSync(files.privateRoot);
fs.mkdirSync(path.join(files.root, 'notes'));
const target = path.join(files.root, 'notes', 'synthetic.md');
fs.writeFileSync(target, 'before\n', { flag: 'wx' });
const filename = path.join(dir, 'business.sqlite');
let app = createTimeWorkbench({ filename, files });
const ok = r => { assert.equal(r.ok, true, JSON.stringify(r)); return r.data; };
const bind = p => ({ id: p.id, revision: p.revision, contentHash: p.contentHash });
try {
  const semesterId = ok(app.trusted.semesters.create({ name: 'Packaged file test' })).id;
  function propose() {
    const agent = app.createAgent({ sessionId: 'packaged-session', semesterIds: [semesterId], notePaths: ['notes'] });
    const read = ok(agent.notes.read({ path: 'notes/synthetic.md' }));
    return ok(agent.propose({ semesterId, changes: [
      { entityType: 'todo', op: 'create', after: { title: 'Packaged synthetic todo' } },
      { entityType: 'file', op: 'update', path: 'notes/synthetic.md', baseHash: read.sha256, after: 'after\n' },
    ] }));
  }
  const p = propose();
  assert.equal(fs.readFileSync(target, 'utf8'), 'before\n');
  ok(app.trusted.approve(bind(p)));
  const receipt = ok(app.trusted.execute({ ...bind(p), idempotencyKey: randomUUID() }));
  assert.equal(fs.readFileSync(target, 'utf8'), 'after\n');
  ok(app.trusted.undo({ executionId: receipt.executionId }));
  assert.equal(fs.readFileSync(target, 'utf8'), 'before\n');
  const q = propose();
  ok(app.trusted.approve(bind(q)));
  app.close();
  app = createTimeWorkbench({ filename, files, fault(stage) { if (stage === 'after-replace') throw new Error('synthetic interruption'); } });
  const interrupted = app.trusted.execute({ ...bind(q), idempotencyKey: randomUUID() });
  assert.equal(interrupted.error.code, 'NEEDS_RECOVERY');
  app.close();
  app = createTimeWorkbench({ filename, files });
  const pending = ok(app.trusted.recovery());
  assert.equal(pending.length, 1);
  ok(app.trusted.recover({ executionId: pending[0].executionId }));
  assert.equal(fs.readFileSync(target, 'utf8'), 'before\n');
  assert.equal(ok(app.trusted.read({ semesterId })).todos.length, 0);
  assert.equal(ok(app.trusted.recovery()).length, 0);
  console.log(JSON.stringify({ pass: true, module: process.argv[2], dir, runtime: process.versions,
    checks: ['preview', 'approval', 'mixed-apply', 'undo', 'interruption', 'reopen-compensation'] }));
} finally { app.close(); }
