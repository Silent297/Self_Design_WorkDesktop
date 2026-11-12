const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const root = path.resolve(__dirname, '..', '..');
const runDir = path.join(root, '_work', 'p3',
  `p3-01-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
fs.mkdirSync(runDir, { recursive: true });

// Only source files are allowed here; never import the legacy app or store.
const files = [
  '../time_manage/package.json', '../time_manage/renderer/app.js',
  '../time_manage/renderer/calendar.js', '../time_manage/renderer/index.html',
  '../time_manage/renderer/styles.css', '../time_manage/src/todoScore.js',
  '../time_manage/src/store.js', '../time_manage/preload.js', '../time_manage/main.js',
  'src/main/time/rules.cjs', 'src/main/time/workbench.cjs',
  'src/main/storage/database.cjs', 'src/main/files/notes.cjs',
  'src/main/migration/format.cjs', 'src/main/migration/service.cjs',
  'src/main/main.cjs', 'src/preload/preload.cjs',
  'src/renderer/index.js', 'src/renderer/index.html', 'src/renderer/styles.css',
];
const snapshots = files.map(file => {
  const bytes = fs.readFileSync(path.resolve(root, file));
  return { file, bytes: bytes.length, lines: bytes.toString('utf8').split('\n').length,
    sha256: createHash('sha256').update(bytes).digest('hex') };
});
const records = [];
const anchors = [];
let failure = null;
function test(name, body) {
  body();
  records.push({ name, pass: true });
}
try {
  const legacyScore = require('../../../time_manage/src/todoScore.js');
  const legacyCalendar = require('../../../time_manage/renderer/calendar.js');
  const rules = require('../../src/main/time/rules.cjs');
  const { sortedTodos } = require('../../src/main/time/workbench.cjs');
  const today = '2026-11-11';
  for (let importance = 1; importance <= 5; importance++) {
    for (let offset = -45; offset <= 45; offset++) {
      const todo = { todoType: 'normal', importance, dueDate: rules.addDays(today, offset) };
      test(`score:normal:${importance}:${offset}`, () => {
        const old = legacyScore.scoreTodo(todo, today);
        const current = rules.score(todo, today);
        assert.ok(Math.abs(old.urgency - current.urgency) < 1e-10);
        assert.ok(Math.abs(old.priority - current.priority) < 1e-10);
        assert.equal(current.importance, old.importance);
        assert.equal(current.sortable, old.sortable);
      });
    }
    for (const todoType of ['normal', 'routine', 'undated']) {
      test(`score:null-date:${todoType}:${importance}`, () => {
        const todo = { todoType, importance, dueDate: null };
        assert.deepEqual(rules.score(todo, today), legacyScore.scoreTodo(todo, today));
      });
    }
  }
  for (const item of legacyCalendar.PERIODS) {
    test(`period:${item.period}`, () => {
      assert.deepEqual(rules.PERIODS[item.period - 1], [item.start, item.end]);
    });
  }
  const semester = { firstWeekMonday: '2026-09-07',
    holidays: [{ start: '2026-10-01', end: '2026-10-07' }] };
  for (let offset = -7; offset <= 210; offset++) {
    test(`week:${offset}`, () => {
      const day = rules.addDays(semester.firstWeekMonday, offset);
      assert.equal(rules.weekNumber(day, semester),
        legacyCalendar.weekNumberFor(day, semester.firstWeekMonday));
    });
  }
  for (const day of ['2026-09-30', '2026-10-01', '2026-10-04', '2026-10-07', '2026-10-08']) {
    test(`holiday:${day}`, () => {
      assert.equal(rules.holiday(day, semester), legacyCalendar.isHoliday(day, semester.holidays));
    });
  }
  const todo = (id, extra = {}) => ({ id, title: id, todoType: 'normal',
    dueDate: null, importance: 3, done: false, pinned: false, order: 0, ...extra });
  test('priority:maximum-is-115', () => {
    assert.equal(rules.score(todo('a', { importance: 5, dueDate: '2026-09-01' }), today).priority, 115);
  });
  test('sort:pinned-before-completion', () => {
    const state = { todos: [todo('b'), todo('a', { pinned: true, done: true })], schedules: [] };
    assert.deepEqual(sortedTodos(state, today).map(t => t.id), ['a', 'b']);
  });
  test('sort:completion-before-score', () => {
    const state = { todos: [todo('done', { done: true, importance: 5 }), todo('open', { importance: 1 })],
      schedules: [] };
    assert.deepEqual(sortedTodos(state, today).map(t => t.id), ['open', 'done']);
  });
  test('sort:score-date-title-ties', () => {
    const state = { todos: [todo('b'), todo('z', { dueDate: '2026-12-02' }),
      todo('a'), todo('y', { dueDate: '2026-12-01' })], schedules: [] };
    assert.deepEqual(sortedTodos(state, today).map(t => t.id), ['y', 'z', 'a', 'b']);
    assert.deepEqual(sortedTodos(state, today, 'importance').map(t => t.id), ['y', 'z', 'a', 'b']);
  });
  test('completion:schedules-override-parent-and-failure-is-incomplete', () => {
    const state = { todos: [todo('partial', { done: true }), todo('all'), todo('manual', { done: true })],
      schedules: [{ todoId: 'partial', done: true, failed: false },
        { todoId: 'partial', done: false, failed: true }, { todoId: 'all', done: true, failed: false }] };
    const result = Object.fromEntries(sortedTodos(state, today).map(t => [t.id, t]));
    assert.equal(result.partial.effectiveDone, false);
    assert.equal(result.partial.completedSchedules, 1);
    assert.equal(result.partial.failedSchedules, 1);
    assert.equal(result.partial.totalSchedules, 2);
    assert.equal(result.all.effectiveDone, true);
    assert.equal(result.manual.effectiveDone, true);
  });
  test('sort:routine-pinned-order-title-and-type-isolation', () => {
    const state = { todos: [todo('ordinary'), todo('b', { todoType: 'routine', order: 1 }),
      todo('a', { todoType: 'routine', order: 1 }), todo('p', { todoType: 'routine', pinned: true, order: 10 })],
    schedules: [] };
    assert.deepEqual(sortedTodos(state, today, 'priority', 'routine').map(t => t.id), ['p', 'a', 'b']);
  });
  const oldApp = fs.readFileSync(path.resolve(root, '../time_manage/renderer/app.js'), 'utf8');
  const symbols = ['setGridView', 'clampWeek', 'renderWeekInfo', 'renderGrid', 'renderPeriodLines',
    'renderNowLine', 'scrollToCurrentTime', 'handleGridMouseDown', 'handleGridMouseMove',
    'handleGridMouseUp', 'snapCourseRange', 'openCourseModal', 'saveCourse',
    'handleContextMenuAction', 'openQuickTodoModal', 'saveTodoForm',
    'openTodoForm', 'startTodoEdit', 'setQtType', 'parseTodoDate', 'parseTodoText',
    'handleTodoFormQuickInput', 'renderTodoList', 'todoCompleted', 'handleTodoListClick',
    'handleTodoDrop', 'enterScheduleMode', 'finishScheduleSelection', 'startScheduleDrag',
    'finishScheduleDrag', 'startCopySchedule', 'placeCopySchedule', 'openScheduleModal',
    'saveScheduleModal', 'openRepeatModal', 'generateRepeatPlan', 'updateRepeatPreview',
    'saveRepeat', 'onSemesterSelectChange', 'onCreateSemester', 'openSettings', 'saveSettings',
    'onDeleteSemester', 'importData', 'exportData', 'openDialog', 'openContextMenu', 'bindEvents'];
  for (const symbol of symbols) {
    test(`source-anchor:${symbol}`, () => {
      const match = new RegExp(`^(?:async )?function ${symbol}\\(`, 'm').exec(oldApp);
      assert.ok(match, `Missing legacy function: ${symbol}`);
      anchors.push({ file: '../time_manage/renderer/app.js', symbol,
        line: oldApp.slice(0, match.index).split('\n').length });
    });
  }
  test('source:stale-title-reference-is-not-a-real-form-control', () => {
    const html = fs.readFileSync(path.resolve(root, '../time_manage/renderer/index.html'), 'utf8');
    assert.ok(oldApp.includes("const titleInput = document.getElementById('todo-preview-title');"));
    assert.ok(oldApp.includes('titleInput.focus();'));
    assert.ok(!html.includes('id="todo-preview-title"'));
    assert.ok(html.includes('id="qt-title"'));
  });
  test('source:new-entry-has-no-legacy-ai-proxy', () => {
    for (const file of ['src/main/main.cjs', 'src/preload/preload.cjs']) {
      assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /ai:(?:chat|get-config|update-config)/);
    }
  });
  test('documentation:40-distinct-operation-ids', () => {
    const doc = fs.readFileSync(path.join(root, 'docs', '\u65e7\u529f\u80fd\u884c\u4e3a\u5bf9\u7167.md'), 'utf8');
    const ids = [...doc.matchAll(/^\| (A\d{2}) /gm)].map(match => match[1]);
    assert.deepEqual(ids, Array.from({ length: 40 }, (_, i) => `A${String(i + 1).padStart(2, '0')}`));
  });
  test('source:allowlisted-files-unchanged-during-audit', () => {
    for (const source of snapshots) {
      const bytes = fs.readFileSync(path.resolve(root, source.file));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), source.sha256);
    }
  });
} catch (error) {
  failure = String(error.stack || error);
}
const summary = {
  observedAt: new Date().toISOString(), scope: 'P3-01 static source and synthetic pure rules only',
  node: process.versions.node, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  pass: failure === null, failure, checks: records.length, records, anchors, sources: snapshots,
  limitations: ['No legacy renderer execution or GUI interaction',
    'No createTimeWorkbench call or database open', 'No real data, notes, DSH sessions or credentials',
    'A01-A40 UI regression remains pending'],
};
fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ pass: summary.pass, checks: summary.checks,
  summary: path.join(runDir, 'summary.json'), failure }, null, 2));
process.exitCode = summary.pass ? 0 : 1;
