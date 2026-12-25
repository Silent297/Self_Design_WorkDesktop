const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync, backup } = require('node:sqlite');
const { _electron } = require('playwright');

const [phase, executablePath, scratch, expectedVersion, baseline = '4'] = process.argv.slice(2);
const baselineSchema = Number(baseline);
assert.ok([4, 6].includes(baselineSchema));
const profile = path.join(scratch, 'upgrade-profile');
const database = path.join(profile, 'time-workbench.sqlite');
const beforeFile = path.join(scratch, 'before-upgrade.json');
const backupFile = path.join(scratch, 'before-upgrade.sqlite');
const today = '2026-11-14';

function openDatabase(file, expectedSchema) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, expectedSchema);
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

async function seed(call, snapshot) {
  const semester = await call('semesters.create', { name: 'Upgrade fixture', firstWeekMonday: '2026-11-09', totalWeeks: 18 });
  const [course, todo, completed, schedule] = Array.from({ length: 4 }, () => randomUUID());
  const initial = await snapshot();
  await call('mutate', { semesterId: semester.id, expectedRevision: initial.state.revision, idempotencyKey: randomUUID(), changes: [
    { entityType: 'course', entityId: course, op: 'create', after: { name: 'Fixture course', day: 0, startPeriod: 1, endPeriod: 1, startWeek: 1, endWeek: 2 } },
    { entityType: 'todo', entityId: todo, op: 'create', after: { title: 'Fixture todo' } },
    { entityType: 'todo', entityId: completed, op: 'create', after: { title: 'Fixture completed todo', done: true } },
    { entityType: 'schedule', entityId: schedule, op: 'create', after: { todoId: todo, date: today, startPeriod: 2, endPeriod: 2 } },
  ] });
  const { state } = await snapshot();
  assert.equal(state.courses[0].id, course);
  assert.deepEqual(new Set(state.todos.map(item => item.id)), new Set([todo, completed]));
  assert.equal(state.schedules[0].id, schedule);
  fs.writeFileSync(beforeFile, JSON.stringify(state), { flag: 'wx' });
}

async function main() {
  assert.ok(phase === 'seed' || phase === 'verify');
  if (phase === 'seed') fs.mkdirSync(profile);
  const env = { ...process.env, P3_USER_DATA: profile, DSH_HOME: path.join(scratch, 'empty-dsh') };
  for (const name of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'P2_SMOKE_OUT', 'WORKBENCH_STARTUP_REPORT']) delete env[name];

  const app = await _electron.launch({ executablePath, env, timeout: 25000 });
  try {
    const identity = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, profile: app.getPath('userData'), version: app.getVersion() }));
    assert.deepEqual(identity, { packaged: true, profile, version: expectedVersion });
    const page = await app.firstWindow();
    await page.waitForFunction(() => !document.querySelector('#app').inert);
    async function call(method, input) {
      const result = await page.evaluate(([name, data]) => window.workbench.time(name, data), [method, input]);
      assert.equal(result.ok, true, JSON.stringify(result));
      return result.data;
    }
    const snapshot = () => call('snapshot', { today, sortBy: 'priority' });
    if (phase === 'seed') await seed(call, snapshot);
    else {
      const expected = JSON.parse(fs.readFileSync(beforeFile, 'utf8'));
      expected.semester.preferences = null;
      expected.semester.projects = [];
      for (const todo of expected.todos) Object.assign(todo,{progressPercent:null,steps:[],dependsOn:[],chunkMinutes:null,projectId:null,milestoneId:null});
      for (const s of expected.schedules) Object.assign(s, { actualSeconds: 0, timerStartedAt: null, locked: false, retryOf: null });
      assert.deepEqual((await snapshot()).state, expected);
    }
  } finally {
    await app.close();
  }

  if (phase === 'seed') {
    const db = openDatabase(database, baselineSchema);
    try { await backup(db, backupFile); }
    finally { db.close(); }
  } else {
    openDatabase(database, 9).close();
    openDatabase(backupFile, baselineSchema).close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
