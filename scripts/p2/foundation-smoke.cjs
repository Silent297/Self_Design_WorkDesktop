const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

async function main() {
  const [modulePath, outDir] = process.argv.slice(2);
  assert.ok(path.isAbsolute(modulePath) && path.isAbsolute(outDir));
  fs.mkdirSync(outDir, { recursive: true });
  const { createTimeWorkbench } = require(modulePath);
  const filename = path.join(outDir, 'synthetic.sqlite');
  assert.equal(fs.existsSync(filename), false);
  const app = createTimeWorkbench({ filename });
  const ok = result => { assert.equal(result.ok, true, JSON.stringify(result)); return result.data; };
  try {
    const semesterId = ok(app.trusted.semesters.create({ name: 'Synthetic only', firstWeekMonday: '2026-09-07' })).id;
    const agent = app.createAgent({ sessionId: 'synthetic-only', semesterIds: [semesterId] });
    const todoId = randomUUID();
    ok(app.trusted.mutate({ semesterId, expectedRevision: 1, idempotencyKey: randomUUID(),
      changes: [{ entityType: 'todo', entityId: todoId, op: 'create', after: { title: 'Synthetic learning', estimatedMinutes: 60 } }] }));
    const proposal = ok(agent.propose({ semesterId, changes: [{
      entityType: 'schedule', op: 'create',
      after: { todoId, date: '2026-11-12', startPeriod: 6, endPeriod: 7, startTime: '14:00', endTime: '15:00' },
    }] }));
    assert.equal(ok(agent.read({ semesterId })).schedules.length, 0);
    assert.equal(agent.approve, undefined);
    const binding = { id: proposal.id, revision: proposal.revision, contentHash: proposal.contentHash };
    ok(app.trusted.approve(binding));
    const request = { ...binding, idempotencyKey: randomUUID() };
    const execution = ok(app.trusted.execute(request));
    assert.deepEqual(ok(app.trusted.execute(request)), execution);
    assert.equal(ok(agent.read({ semesterId })).schedules.length, 1);
    const backupPath = path.join(outDir, 'consistent-backup.sqlite');
    ok(await app.backupTo(backupPath));
    const restored = createTimeWorkbench({ filename: backupPath });
    try { assert.equal(ok(restored.trusted.read({ semesterId })).schedules.length, 1); }
    finally { restored.close(); }
    ok(app.trusted.undo({ executionId: execution.executionId }));
    assert.equal(ok(agent.read({ semesterId })).schedules.length, 0);
    const db = new DatabaseSync(filename);
    let database;
    try {
      database = {
        sqlite: db.prepare('SELECT sqlite_version() version').get().version,
        foreignKeyViolations: db.prepare('PRAGMA foreign_key_check').all().length,
        executions: db.prepare('SELECT COUNT(*) count FROM executions').get().count,
        auditEntries: db.prepare('SELECT COUNT(*) count FROM audit_log').get().count,
      };
    } finally { db.close(); }
    console.log(JSON.stringify({ pass: true, modulePath, filename, backupPath, versions: process.versions,
      checks: { previewZeroBusinessWrites: true, approvedApply: true, idempotency: true, undo: true, backup: true },
      database }, null, 2));
  } finally { app.close(); }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
