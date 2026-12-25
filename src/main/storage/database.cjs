const { original } = require('../../shared/todo-category.cjs');
const { DatabaseSync, backup } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { canonical, fail, check, hash } = require('../time/rules.cjs');
const { localDate } = require('../../shared/calendar-clock.cjs');
const { scheduleCounts, todoIsDone } = require('../time/todo-retention.cjs');
const { backfillTodoCompletions } = require('./todo-completions.cjs');

// Preserve SQLite special names and non-string filename forms.
const sqlitePath = filename => typeof filename === 'string' && filename !== ':memory:' && filename !== ''
  ? path.toNamespacedPath(filename) : filename;

const TABLES = Object.freeze({ semester: 'semesters', course: 'courses', todo: 'todos', schedule: 'schedules' });
const COLUMNS = Object.freeze({
  semester: { name: 'name', firstWeekMonday: 'first_week_monday', totalWeeks: 'total_weeks' },
  course: { name: 'name', category: 'category', day: 'day', startPeriod: 'start_period',
    endPeriod: 'end_period', startTime: 'start_time', endTime: 'end_time', startWeek: 'start_week', endWeek: 'end_week' },
  todo: { title: 'title', category: 'category', todoType: 'todo_type', dueDate: 'due_date',
    done: 'done', important: 'important', importance: 'importance', pinned: 'pinned', order: 'order_index',
    estimatedMinutes: 'estimated_minutes', splittable: 'splittable', progressPercent: 'progress_percent' },
  schedule: { todoId: 'todo_id', date: 'date', startPeriod: 'start_period', endPeriod: 'end_period',
    startTime: 'start_time', endTime: 'end_time', done: 'done', important: 'important', failed: 'failed',
    actualSeconds: 'actual_seconds', timerStartedAt: 'timer_started_at', locked: 'locked', retryOf: 'retry_of' },
});
const BOOLEAN_FIELDS = new Set(['done', 'important', 'pinned', 'failed', 'splittable', 'locked']);
const SCHEMA = `
CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
CREATE TABLE app_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE entity_versions(id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0));
CREATE TABLE semesters(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, first_week_monday TEXT,
  total_weeks INTEGER NOT NULL CHECK(total_weeks BETWEEN 1 AND 30),
  version INTEGER NOT NULL CHECK(version>0), business_revision INTEGER NOT NULL CHECK(business_revision>0)
);
CREATE TABLE holidays(
  id TEXT PRIMARY KEY, semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL CHECK(length(start_date)=10),
  end_date TEXT NOT NULL CHECK(length(end_date)=10 AND start_date<=end_date)
);
CREATE TABLE courses(
  id TEXT PRIMARY KEY, semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 50),
  category TEXT NOT NULL CHECK(category IN ('major','general')),
  day INTEGER NOT NULL CHECK(day BETWEEN 0 AND 6),
  start_period INTEGER NOT NULL CHECK(start_period BETWEEN 1 AND 13),
  end_period INTEGER NOT NULL CHECK(end_period BETWEEN start_period AND 13),
  start_time TEXT, end_time TEXT,
  start_week INTEGER NOT NULL CHECK(start_week BETWEEN 1 AND 30),
  end_week INTEGER NOT NULL CHECK(end_week BETWEEN start_week AND 30),
  version INTEGER NOT NULL CHECK(version>0),
  CHECK(start_time IS NULL OR length(start_time)=5),
  CHECK(end_time IS NULL OR length(end_time)=5),
  CHECK(start_time IS NULL OR end_time IS NULL OR start_time<end_time)
);
CREATE TABLE course_completions(
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  date TEXT NOT NULL CHECK(length(date)=10), PRIMARY KEY(course_id,date)
);
CREATE TABLE todos(
  id TEXT PRIMARY KEY, semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 100),
  category TEXT NOT NULL CHECK(category IN ('homework','project','leisure','review','errand')),
  todo_type TEXT NOT NULL CHECK(todo_type IN ('normal','routine','undated')),
  due_date TEXT CHECK(due_date IS NULL OR length(due_date)=10),
  done INTEGER NOT NULL CHECK(done IN (0,1)), important INTEGER NOT NULL CHECK(important IN (0,1)),
  importance INTEGER NOT NULL CHECK(importance BETWEEN 1 AND 5), pinned INTEGER NOT NULL CHECK(pinned IN (0,1)),
  order_index INTEGER NOT NULL CHECK(order_index>=0),
  estimated_minutes INTEGER CHECK(estimated_minutes IS NULL OR estimated_minutes>=0),
  splittable INTEGER CHECK(splittable IS NULL OR splittable IN (0,1)),
  version INTEGER NOT NULL CHECK(version>0), UNIQUE(id,semester_id),
  CHECK(todo_type='normal' OR due_date IS NULL), CHECK(todo_type!='routine' OR done=0)
);
CREATE TABLE schedules(
  id TEXT PRIMARY KEY, semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
  todo_id TEXT NOT NULL, date TEXT NOT NULL CHECK(length(date)=10),
  start_period INTEGER NOT NULL CHECK(start_period BETWEEN 1 AND 13),
  end_period INTEGER NOT NULL CHECK(end_period BETWEEN start_period AND 13),
  start_time TEXT, end_time TEXT, done INTEGER NOT NULL CHECK(done IN (0,1)),
  important INTEGER NOT NULL CHECK(important IN (0,1)), failed INTEGER NOT NULL CHECK(failed IN (0,1)),
  version INTEGER NOT NULL CHECK(version>0),
  FOREIGN KEY(todo_id,semester_id) REFERENCES todos(id,semester_id) ON DELETE CASCADE,
  CHECK(NOT(done=1 AND failed=1)),
  CHECK(start_time IS NULL OR length(start_time)=5),
  CHECK(end_time IS NULL OR length(end_time)=5),
  CHECK(start_time IS NULL OR end_time IS NULL OR start_time<end_time)
);
CREATE INDEX courses_semester ON courses(semester_id);
CREATE INDEX todos_semester ON todos(semester_id);
CREATE INDEX schedules_semester_date ON schedules(semester_id,date);
CREATE INDEX schedules_todo ON schedules(todo_id);
CREATE INDEX holidays_semester ON holidays(semester_id);
CREATE TABLE proposals(
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, semester_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0), content_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','invalidated','executing','applied','failed','undone','undo_conflict')),
  base_revision INTEGER NOT NULL, base_versions_json TEXT NOT NULL, changes_json TEXT NOT NULL,
  preview_json TEXT NOT NULL, created_at TEXT NOT NULL, approved_at TEXT, approved_by TEXT,
  execution_id TEXT, version INTEGER NOT NULL CHECK(version>0)
);
CREATE INDEX proposals_status ON proposals(status);
CREATE TABLE proposal_revisions(
  proposal_id TEXT NOT NULL REFERENCES proposals(id), revision INTEGER NOT NULL,
  content_hash TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY(proposal_id,revision)
);
CREATE TABLE proposal_changes(
  proposal_id TEXT NOT NULL, revision INTEGER NOT NULL, seq INTEGER NOT NULL,
  entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK(op IN ('create','update','delete')), before_json TEXT, after_json TEXT, base_version INTEGER,
  PRIMARY KEY(proposal_id,revision,seq),
  FOREIGN KEY(proposal_id,revision) REFERENCES proposal_revisions(proposal_id,revision)
);
CREATE TABLE executions(
  id TEXT PRIMARY KEY, proposal_id TEXT REFERENCES proposals(id), semester_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('executing','applied','failed','undone')),
  started_at TEXT NOT NULL, finished_at TEXT, result_json TEXT, error_json TEXT,
  changes_json TEXT NOT NULL, undo_result_json TEXT
);
CREATE TABLE audit_log(
  id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target_type TEXT NOT NULL,
  target_id TEXT NOT NULL, before_hash TEXT, after_hash TEXT, ts TEXT NOT NULL
);
`;
const FILE_SCHEMA = `
CREATE TABLE file_operations(
  execution_id TEXT PRIMARY KEY REFERENCES executions(id),
  direction TEXT NOT NULL CHECK(direction IN ('apply','undo')),
  status TEXT NOT NULL CHECK(status IN ('active','needs_recovery','applied','undone','recovered')),
  roots_json TEXT NOT NULL, files_json TEXT NOT NULL, error_json TEXT, updated_at TEXT NOT NULL
);
CREATE TABLE file_snapshots(
  id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES file_operations(execution_id),
  path TEXT NOT NULL, sha256 TEXT, backup_path TEXT, created_at TEXT NOT NULL
);
CREATE INDEX file_operations_status ON file_operations(status);
`;
const APPROVAL_SCHEMA = `
CREATE TABLE proposal_sources(
  proposal_id TEXT PRIMARY KEY REFERENCES proposals(id) ON DELETE CASCADE,
  origin_mode TEXT NOT NULL CHECK(origin_mode IN ('synthetic-validation','real-chat')),
  origin_host_id TEXT NOT NULL, origin_generation INTEGER NOT NULL CHECK(origin_generation>0),
  origin_service_epoch INTEGER NOT NULL, origin_session_id TEXT NOT NULL,
  last_mode TEXT NOT NULL CHECK(last_mode IN ('synthetic-validation','real-chat')),
  last_host_id TEXT NOT NULL, last_generation INTEGER NOT NULL CHECK(last_generation>0),
  last_service_epoch INTEGER NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE approvals(
  id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL REFERENCES proposals(id),
  revision INTEGER NOT NULL CHECK(revision>0),
  content_hash TEXT NOT NULL,
  review_digest TEXT NOT NULL,
  review_version INTEGER NOT NULL CHECK(review_version>0),
  source_mode TEXT NOT NULL CHECK(source_mode IN ('synthetic-validation','real-chat')),
  source_host_id TEXT NOT NULL, source_session_id TEXT NOT NULL, source_semester_id TEXT NOT NULL,
  grant_generation INTEGER NOT NULL CHECK(grant_generation>0), service_epoch INTEGER NOT NULL,
  approval_source TEXT NOT NULL, approved_at TEXT NOT NULL, execution_id TEXT
);
CREATE INDEX approvals_proposal ON approvals(proposal_id,revision,content_hash);
ALTER TABLE executions ADD COLUMN approval_id TEXT;
`;
const MIGRATION_SCHEMA = `
CREATE TABLE migration_batches(
  id TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision>0), content_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('blocked','pending','approved','applied','undone')),
  source_hash TEXT NOT NULL, business_hash TEXT NOT NULL, source_name TEXT NOT NULL,
  plan_json TEXT NOT NULL, report_json TEXT NOT NULL, snapshot_json TEXT NOT NULL,
  approved_at TEXT, applied_at TEXT, idempotency_key TEXT UNIQUE, request_hash TEXT,
  result_json TEXT, after_hash TEXT, undo_json TEXT, created_at TEXT NOT NULL
);
CREATE INDEX migration_source ON migration_batches(business_hash,status);
CREATE TABLE migration_id_map(
  batch_id TEXT NOT NULL REFERENCES migration_batches(id),
  source_semester_id TEXT NOT NULL, entity_type TEXT NOT NULL, source_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  PRIMARY KEY(batch_id,source_semester_id,entity_type,source_id)
);
`;

class Storage {
  constructor(filename) {
    this.db = new DatabaseSync(sqlitePath(filename), { timeout: 1000 });
    try {
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
      check(this.db.prepare('PRAGMA foreign_keys').get().foreign_keys === 1, 'Foreign keys must be enabled');
      this.transaction(() => {
        const exists = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
        if (!exists) {
          const other = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
          check(other.length === 0, 'Refusing to initialize an unrecognized database');
          this.db.exec(SCHEMA);
          this.db.prepare('INSERT INTO schema_migrations VALUES(1,?)').run(new Date().toISOString());
          this.db.exec('PRAGMA user_version=1');
        }
        const versions = this.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all();
        const version = this.db.prepare('PRAGMA user_version').get().user_version;
        check([1, 2, 3, 4, 5, 6, 7, 8, 9].includes(version) && versions.length === version
          && versions.every((row, index) => row.version === index + 1), 'Unsupported database schema');
        if (version === 1) {
          this.db.exec(FILE_SCHEMA);
          this.db.prepare('INSERT INTO schema_migrations VALUES(2,?)').run(new Date().toISOString());
          this.db.exec('PRAGMA user_version=2');
        }
        if (version <= 2) {
          this.db.exec(MIGRATION_SCHEMA);
          this.db.prepare('INSERT INTO schema_migrations VALUES(3,?)').run(new Date().toISOString());
          this.db.exec('PRAGMA user_version=3');
        }
        if (version <= 3) {
          this.db.exec(APPROVAL_SCHEMA);
          this.db.prepare('INSERT INTO schema_migrations VALUES(4,?)').run(new Date().toISOString());
          this.db.exec('PRAGMA user_version=4');
        }
        if (version <= 4) {
          const now = new Date();
          this.db.exec('ALTER TABLE todos ADD COLUMN completion_since TEXT; ALTER TABLE todos ADD COLUMN completion_date TEXT;');
          backfillTodoCompletions(this, localDate(now));
          this.db.prepare('INSERT INTO schema_migrations VALUES(5,?)').run(now.toISOString());
          this.db.exec('PRAGMA user_version=5');
        }
        if (version <= 5) {
          // Preserve the original constrained category and existing foreign keys.
          this.db.exec('ALTER TABLE todos ADD COLUMN category_detail TEXT;');
          this.db.prepare('INSERT INTO schema_migrations VALUES(6,?)').run(new Date().toISOString());
          this.db.exec('PRAGMA user_version=6');
        }
        if (version <= 6) {
          this.db.exec(`
            ALTER TABLE todos ADD COLUMN progress_percent INTEGER CHECK(progress_percent BETWEEN 0 AND 100);
            ALTER TABLE schedules ADD COLUMN actual_seconds INTEGER NOT NULL DEFAULT 0 CHECK(actual_seconds>=0);
            ALTER TABLE schedules ADD COLUMN timer_started_at INTEGER;
            ALTER TABLE schedules ADD COLUMN locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0,1));
            ALTER TABLE schedules ADD COLUMN retry_of TEXT;
            PRAGMA user_version=7;
          `);
          this.db.prepare('INSERT INTO schema_migrations VALUES(7,?)').run(new Date().toISOString());
        }
        if (version <= 7) {
          this.db.exec(`
            ALTER TABLE semesters ADD COLUMN preferences_json TEXT;
            ALTER TABLE todos ADD COLUMN planning_json TEXT;
            PRAGMA user_version=8;
          `);
          this.db.prepare('INSERT INTO schema_migrations VALUES(8,?)').run(new Date().toISOString());
        }
        if (version <= 8) {
          this.db.exec('ALTER TABLE semesters ADD COLUMN projects_json TEXT; PRAGMA user_version=9;');
          this.db.prepare('INSERT INTO schema_migrations VALUES(9,?)').run(new Date().toISOString());
        }
      });
      const integrity = this.db.prepare('PRAGMA quick_check').get().quick_check;
      check(integrity === 'ok' && this.db.prepare('PRAGMA foreign_key_check').all().length === 0, 'Database integrity check failed');
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  transaction(fn, rollback = false) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      if (result && typeof result.then === 'function') fail('INTERNAL', 'Transactions must be synchronous');
      this.db.exec(rollback ? 'ROLLBACK' : 'COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  clock(id) {
    return this.db.prepare('SELECT * FROM entity_versions WHERE id=?').get(id);
  }
  assertWritable() {
    const row = this.db.prepare("SELECT execution_id FROM file_operations WHERE status IN ('active','needs_recovery') LIMIT 1").get();
    if (row) fail('NEEDS_RECOVERY', 'Resolve the interrupted file operation before writing', { executionId: row.execution_id });
  }

  load(semesterId, includeTodoCompletions = false) {
    const row = this.db.prepare('SELECT * FROM semesters WHERE id=?').get(semesterId);
    if (!row) fail('NOT_FOUND', 'Semester not found');
    const convert = (type, record) => {
      const item = { id: record.id, ...(type === 'semester' ? {} : { semesterId: record.semester_id }), version: record.version };
      for (const [field, column] of Object.entries(COLUMNS[type])) {
        item[field] = BOOLEAN_FIELDS.has(field) && record[column] !== null ? Boolean(record[column]) : record[column];
      }
      if (type === 'todo') {
        const plan = JSON.parse(record.planning_json ?? '{}');
        item.steps = plan.steps ?? [];
        item.dependsOn = plan.dependsOn ?? [];
        item.chunkMinutes = plan.chunkMinutes ?? null;
        item.projectId = plan.projectId ?? null;
        item.milestoneId = plan.milestoneId ?? null;
      }
      if (type === 'semester') item.preferences = JSON.parse(record.preferences_json ?? 'null');
      if (type === 'todo' && record.category_detail != null) item.category = record.category_detail;
      if (type === 'semester') {
        item.projects = JSON.parse(record.projects_json ?? '[]');
        item.holidays = this.db.prepare('SELECT start_date AS start, end_date AS end FROM holidays WHERE semester_id=? ORDER BY start_date,end_date').all(record.id).map(h => ({ ...h }));
      }
      if (type === 'course') {
        item.doneDates = this.db.prepare('SELECT date FROM course_completions WHERE course_id=? ORDER BY date').all(record.id).map(d => d.date);
      }
      return item;
    };
    const todos = this.db.prepare('SELECT * FROM todos WHERE semester_id=? ORDER BY id').all(semesterId);
    return {
      semester: convert('semester', row), revision: row.business_revision,
      courses: this.db.prepare('SELECT * FROM courses WHERE semester_id=? ORDER BY id').all(semesterId).map(c => convert('course', c)),
      todos: todos.map(t => convert('todo', t)),
      schedules: this.db.prepare('SELECT * FROM schedules WHERE semester_id=? ORDER BY id').all(semesterId).map(s => convert('schedule', s)),
      ...(includeTodoCompletions ? { todoCompletions: Object.fromEntries(todos.filter(t => t.completion_since)
        .map(t => [t.id, { since: t.completion_since, date: t.completion_date }])) } : {}),
    };
  }

  active() {
    return this.db.prepare("SELECT value FROM app_settings WHERE key='active_semester_id'").get()?.value ?? null;
  }
  setActive(id) {
    check(!this.db.prepare('SELECT 1 FROM schedules WHERE semester_id<>? AND timer_started_at IS NOT NULL LIMIT 1').get(id),
      '请先暂停计时再切换学期');
    this.db.prepare("INSERT INTO app_settings VALUES('active_semester_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(id);
  }
  semesters() {
    return this.db.prepare('SELECT id FROM semesters ORDER BY rowid').all().map(row => this.load(row.id));
  }

  writeEntity(type, item, revision) {
    const columns = ['id', ...(type === 'semester' ? [] : ['semester_id']), ...Object.values(COLUMNS[type]), 'version',
      ...(type === 'semester' ? ['business_revision'] : [])];
    const values = [item.id, ...(type === 'semester' ? [] : [item.semesterId]),
      ...Object.keys(COLUMNS[type]).map(field => BOOLEAN_FIELDS.has(field) && item[field] !== null ? Number(item[field]) : item[field]),
      item.version, ...(type === 'semester' ? [revision] : [])];
    if (type === 'todo') {
      columns.push('planning_json');
      values.push(JSON.stringify({steps:item.steps, dependsOn:item.dependsOn, chunkMinutes:item.chunkMinutes,
        projectId:item.projectId,milestoneId:item.milestoneId}));
      const extended = !Object.hasOwn(original, item.category);
      columns.push('category_detail');
      values.push(extended ? item.category : null);
      if (extended) values[columns.indexOf('category')] = 'homework';
    }
    if (type === 'semester') {
      columns.push('projects_json');
      values.push(JSON.stringify(item.projects??[]));
      columns.push('preferences_json');
      values.push(JSON.stringify(item.preferences ?? null));
    }
    this.db.prepare(`INSERT INTO ${TABLES[type]} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})
      ON CONFLICT(id) DO UPDATE SET ${columns.slice(1).map(c => `${c}=excluded.${c}`).join(',')}`).run(...values);
    if (type === 'semester') {
      this.db.prepare('DELETE FROM holidays WHERE semester_id=?').run(item.id);
      for (const h of item.holidays) this.db.prepare('INSERT INTO holidays VALUES(?,?,?,?)').run(randomUUID(), item.id, h.start, h.end);
    }
    if (type === 'course') {
      this.db.prepare('DELETE FROM course_completions WHERE course_id=?').run(item.id);
      for (const day of item.doneDates) this.db.prepare('INSERT INTO course_completions VALUES(?,?)').run(item.id, day);
    }
  }

  // Only trusted services own this connection. All callers enter a write transaction first.
  persist(before, next, { knownCompletion = true } = {}) {
    const changes = [];
    for (const type of Object.keys(TABLES)) {
      const left = type === 'semester' ? (before ? [before.semester] : []) : (before?.[`${type}s`] ?? []);
      const right = type === 'semester' ? (next ? [next.semester] : []) : (next?.[`${type}s`] ?? []);
      const ids = new Set([...left, ...right].map(i => i.id));
      for (const id of ids) {
        const a = left.find(i => i.id === id) ?? null;
        const b = right.find(i => i.id === id) ?? null;
        if (canonical(a) === canonical(b)) continue;
        const oldClock = this.clock(id);
        if (oldClock && oldClock.entity_type !== type) fail('CONFLICT', 'Entity ID belongs to another type');
        const version = (oldClock?.version ?? 0) + 1;
        if (b) b.version = version;
        this.db.prepare(`INSERT INTO entity_versions VALUES(?,?,?)
          ON CONFLICT(id) DO UPDATE SET version=excluded.version`).run(id, type, version);
        changes.push({ type, id, before: a, after: b, beforeClock: oldClock?.version ?? 0, afterClock: version });
      }
    }
    for (const type of ['schedule', 'todo', 'course', 'semester']) {
      for (const c of changes.filter(c => c.type === type && !c.after)) {
        this.db.prepare(`DELETE FROM ${TABLES[type]} WHERE id=?`).run(c.id);
      }
    }
    const revision = (before?.revision ?? 0) + 1;
    for (const type of ['semester', 'todo', 'course', 'schedule']) {
      for (const c of changes.filter(c => c.type === type && c.after)) this.writeEntity(type, c.after, revision);
    }
    if (next) {
      if (changes.some(c => c.type === 'todo' || c.type === 'schedule')) {
        const previousCounts = scheduleCounts(before?.schedules ?? []);
        const nextCounts = scheduleCounts(next.schedules);
        const previouslyDone = new Set(before?.todos.filter(t => todoIsDone(t, previousCounts.get(t.id))).map(t => t.id));
        const today = localDate(new Date());
        const writeCompletion = this.db.prepare('UPDATE todos SET completion_since=?, completion_date=? WHERE id=?');
        for (const todo of next.todos) {
          const done = todoIsDone(todo, nextCounts.get(todo.id));
          if (done === previouslyDone.has(todo.id)) continue;
          writeCompletion.run(done ? today : null, done && knownCompletion ? today : null, todo.id);
        }
      }
      this.db.prepare('UPDATE semesters SET business_revision=? WHERE id=?').run(revision, next.semester.id);
      next.revision = revision;
    }
    return JSON.parse(JSON.stringify(changes));
  }

  audit(actor, action, type, id, before = null, after = null) {
    this.db.prepare('INSERT INTO audit_log VALUES(?,?,?,?,?,?,?,?)')
      .run(randomUUID(), actor, action, type, id, before === null ? null : hash(before),
        after === null ? null : hash(after), new Date().toISOString());
  }

  async backupTo(filename) {
    check(typeof filename === 'string' && filename.length > 0, 'An explicit backup filename is required');
    check(!fs.existsSync(filename), 'Backup target must be a new file');
    // Native SQLite needs the extended Windows form beyond MAX_PATH; Node fs
    // already accepts these paths. This is the same checked destination.
    return backup(this.db, sqlitePath(filename));
  }
  close() { this.db.close(); }
}

module.exports = { Storage, TABLES, COLUMNS };
