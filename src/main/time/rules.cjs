const { describe: describeCategory } = require('../../shared/todo-category.cjs');
const { createHash } = require('node:crypto');
// Legacy period/scoring semantics: time_manage v1.4.3 (MIT, Silent297).

class ServiceError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
const fail = (code, message, details) => { throw new ServiceError(code, message, details); };
const check = (condition, message) => {
  if (!condition) fail('VALIDATION_ERROR', message);
};
function object(value, allowed, label = 'input') {
  check(value !== null && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`);
  for (const key of Object.keys(value)) check(allowed.includes(key), `Unknown ${label} field: ${key}`);
}
function text(value, max, label, empty = false) {
  check(typeof value === 'string' && value.length <= max && (empty || value.trim().length > 0), `Invalid ${label}`);
  return value.trim();
}
function integer(value, min, max, label) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, `Invalid ${label}`);
  return value;
}
function bool(value, label) {
  check(typeof value === 'boolean', `Invalid ${label}`);
  return value;
}
function uuid(value) {
  check(typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value), 'Invalid entity ID');
  return value;
}
function date(value) {
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), 'Invalid date');
  const stamp = Date.parse(`${value}T00:00:00Z`);
  check(Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value, 'Invalid calendar date');
  return value;
}
// UTC arithmetic represents calendar days only; stored dates remain local YYYY-MM-DD.
const dayNumber = value => Date.parse(`${date(value)}T00:00:00Z`) / 86400000;
const addDays = (value, days) => new Date((dayNumber(value) + days) * 86400000).toISOString().slice(0, 10);
const weekday = value => (new Date(dayNumber(value) * 86400000).getUTCDay() + 6) % 7;
function minute(value) {
  check(typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(value), 'Invalid time');
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}
const clock = value => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
const PERIODS = Object.freeze([
  ['07:50', '08:35'], ['08:40', '09:25'], ['09:45', '10:30'],
  ['10:35', '11:20'], ['11:25', '12:10'], ['14:00', '14:45'],
  ['14:50', '15:35'], ['15:55', '16:40'], ['16:45', '17:30'],
  ['17:35', '18:20'], ['19:30', '20:15'], ['20:20', '21:05'],
  ['21:10', '21:55'],
].map(pair => Object.freeze(pair)));
const FIELDS = Object.freeze({
  semester: ['name', 'firstWeekMonday', 'totalWeeks', 'holidays', 'preferences', 'projects'],
  course: ['name', 'category', 'day', 'startPeriod', 'endPeriod', 'startTime', 'endTime', 'startWeek', 'endWeek', 'doneDates'],
  todo: ['title', 'category', 'todoType', 'dueDate', 'done', 'important', 'importance', 'pinned', 'order', 'estimatedMinutes', 'splittable', 'progressPercent', 'steps', 'dependsOn', 'chunkMinutes', 'projectId', 'milestoneId'],
  schedule: ['todoId', 'date', 'startPeriod', 'endPeriod', 'startTime', 'endTime', 'done', 'important', 'failed', 'actualSeconds', 'timerStartedAt', 'locked', 'retryOf'],
});
function timeRange(item) {
  integer(item.startPeriod, 1, 13, 'startPeriod');
  integer(item.endPeriod, item.startPeriod, 13, 'endPeriod');
  if (item.startTime != null) minute(item.startTime);
  if (item.endTime != null) minute(item.endTime);
  const custom = item.startTime != null && item.endTime != null;
  const start = minute(custom ? item.startTime : PERIODS[item.startPeriod - 1][0]);
  const end = minute(custom ? item.endTime : PERIODS[item.endPeriod - 1][1]);
  check(start < end, 'Time range must be increasing');
  return [start, end];
}
const overlap = (a, b) => a[0] < b[1] && b[0] < a[1];
const weekNumber = (day, semester) => semester.firstWeekMonday == null ? null
  : Math.floor((dayNumber(day) - dayNumber(semester.firstWeekMonday)) / 7) + 1;
const holiday = (day, semester) => semester.holidays.some(h => h.start <= day && day <= h.end);
function courseOccurs(course, day, semester) {
  const week = weekNumber(day, semester);
  return !holiday(day, semester) && weekday(day) === course.day
    && week !== null && week >= course.startWeek && week <= course.endWeek;
}
function normalize(type, input, old = null) {
  object(input, FIELDS[type], `${type} patch`);
  const defaults = {
    semester: { name: '', firstWeekMonday: null, totalWeeks: 18, holidays: [], preferences:null, projects:[] },
    course: { category: 'major', startTime: null, endTime: null, doneDates: [] },
    todo: { category: 'homework', todoType: 'normal', dueDate: null, done: false, important: false,
      importance: 3, pinned: false, order: 0, estimatedMinutes: null, splittable: null, progressPercent: null, steps:[], dependsOn:[], chunkMinutes:null, projectId:null, milestoneId:null },
    schedule: { startTime: null, endTime: null, done: false, important: false, failed: false,
      actualSeconds: 0, timerStartedAt: null, locked: false, retryOf: null },
  };
  const item = { ...(old || defaults[type]), ...input };
  if (type === 'semester') {
    if (item.preferences != null) {
      const p = item.preferences;
      object(p, ['start','end','breakStart','breakEnd','buffer','reserve'], 'preferences');
      check(minute(p.start) >= 420 && minute(p.start) < minute(p.end), '作息须在 07:00 至 24:00 内，结束晚于开始');
      if (p.breakStart != null || p.breakEnd != null) {
        check(p.breakStart && p.breakEnd && minute(p.breakStart) < minute(p.breakEnd), '请补全午休的起止时间');
      }
      integer(p.buffer,0,120,'任务缓冲分钟');
      integer(p.reserve,0,720,'每日留白分钟');
    }
    check(Array.isArray(item.projects) && item.projects.length<=100,'每学期最多 100 个项目');
    const ids=new Set();
    function unique(id) {
      check(!ids.has(uuid(id)),'项目或里程碑编号重复');
      ids.add(id);
      return id;
    }
    item.projects=item.projects.map(p=>{
      object(p,['id','name','courseId','milestones','links'],'project');
      check(Array.isArray(p.milestones) && p.milestones.length<=50,'项目最多 50 个里程碑');
      check(Array.isArray(p.links) && p.links.length<=50,'项目最多 50 条关联资料');
      const links=p.links.map(link=>{
        object(link,['libraryId','path','kind'],'project link');
        check(typeof link.libraryId==='string' && /^[a-f0-9]{64}$/.test(link.libraryId),'笔记库标识无效');
        check(['note','file','folder'].includes(link.kind),'未知资料类型');
        check(typeof link.path==='string' && link.path.length<=1024 &&
          !/[\\:\x00-\x1f]/.test(link.path) && link.path.split('/').every(part=>part && part!=='.' && part!=='..'),'仅支持库内相对路径');
        check(link.kind!=='note'||/\.md$/i.test(link.path),'笔记需为 Markdown 文件');
        return {...link};
      });
      check(new Set(links.map(l=>l.libraryId+'/'+l.path.toLowerCase())).size===links.length,'资料已关联');
      return {id:unique(p.id),name:text(p.name,80,'项目名称'),courseId:p.courseId==null?null:uuid(p.courseId),links,
        milestones:p.milestones.map(m=>{
          object(m,['id','name','dueDate'],'milestone');
          return {id:unique(m.id),name:text(m.name,80,'里程碑名称'),dueDate:m.dueDate==null?null:date(m.dueDate)};
        })};
    });
    item.name = text(item.name, 100, 'semester name', true);
    integer(item.totalWeeks, 1, 30, 'totalWeeks');
    if (item.firstWeekMonday != null) check(weekday(date(item.firstWeekMonday)) === 0, 'firstWeekMonday must be Monday');
    check(Array.isArray(item.holidays) && item.holidays.length <= 100, 'Invalid holidays');
    item.holidays = item.holidays.map(h => {
      object(h, ['start', 'end'], 'holiday');
      check(date(h.start) <= date(h.end), 'Invalid holiday range');
      return { start: h.start, end: h.end };
    });
  } else if (type === 'todo') {
    if(item.projectId!=null) uuid(item.projectId);
    if(item.milestoneId!=null) uuid(item.milestoneId);
    check(Array.isArray(item.steps) && item.steps.length <= 50, '子任务上限为 50 项');
    item.steps = item.steps.map(step => {
      object(step,['title','done'],'step');
      return { title:text(step.title,100,'子任务名称'), done:bool(step.done,'子任务完成状态') };
    });
    check(Array.isArray(item.dependsOn) && item.dependsOn.length <= 20 &&
      new Set(item.dependsOn).size === item.dependsOn.length, '最多选择 20 项不同的前置任务');
    item.dependsOn.forEach(uuid);
    if (item.chunkMinutes != null) {
      check(item.splittable === true, '请先允许拆分');
      integer(item.chunkMinutes,1,720,'每段分钟数');
    }
    item.title = text(item.title, 100, 'todo title');
    check(describeCategory(item.category), 'Invalid category');
    check(['normal', 'routine', 'undated'].includes(item.todoType), 'Invalid todoType');
    if (item.dueDate != null) date(item.dueDate);
    check(item.todoType === 'normal' || item.dueDate === null, 'Only normal todos may have a due date');
    check(item.todoType !== 'routine' || item.done === false, 'Routine todos cannot be completed');
    integer(item.importance, 1, 5, 'importance');
    integer(item.order, 0, Number.MAX_SAFE_INTEGER, 'order');
    for (const key of ['done', 'important', 'pinned']) bool(item[key], key);
    if (item.estimatedMinutes !== null) integer(item.estimatedMinutes, 0, Number.MAX_SAFE_INTEGER, 'estimatedMinutes');
    if (item.splittable !== null) bool(item.splittable, 'splittable');
    if (item.progressPercent != null) {
      integer(item.progressPercent, 0, 100, 'progressPercent');
      check(item.todoType !== 'routine', '日常项目按次完成，不支持整体进度');
      if (Object.hasOwn(input, 'progressPercent')) item.done = item.progressPercent === 100;
      else if (input.done === true) item.progressPercent = 100;
      else if (input.done === false && item.progressPercent === 100) item.progressPercent = 0;
    }
  } else {
    timeRange(item);
    if (type === 'course') {
      item.name = text(item.name, 50, 'course name');
      check(['major', 'general'].includes(item.category), 'Invalid course category');
      integer(item.day, 0, 6, 'day');
      integer(item.startWeek, 1, 30, 'startWeek');
      integer(item.endWeek, item.startWeek, 30, 'endWeek');
      check(Array.isArray(item.doneDates) && item.doneDates.length <= 210, 'Invalid doneDates');
      item.doneDates = [...new Set(item.doneDates.map(date))].sort();
    } else {
      uuid(item.todoId);
      integer(item.actualSeconds, 0, Number.MAX_SAFE_INTEGER, 'actualSeconds');
      if (item.timerStartedAt !== null) integer(item.timerStartedAt, 1, Number.MAX_SAFE_INTEGER, 'timerStartedAt');
      if (item.retryOf !== null) uuid(item.retryOf);
      bool(item.locked, 'locked');
      date(item.date);
      for (const key of ['done', 'important', 'failed']) bool(item[key], key);
      // Match the old single-update rule consistently for single and batch operations.
      if (input.failed === true) item.done = false;
      else if (input.done === true) item.failed = false;
      check(!item.timerStartedAt || !(item.done || item.failed), '请先暂停计时再修改日程状态');
    }
  }
  return item;
}
function validateState(state) {
  const semester = state.semester;
  normalize('semester', pick(semester, FIELDS.semester));
  for (const type of ['course', 'todo', 'schedule']) {
    for (const item of state[`${type}s`]) normalize(type, pick(item, FIELDS[type]));
  }
  for (let i = 0; i < state.courses.length; i++) {
    const a = state.courses[i];
    for (const b of state.courses.slice(i + 1)) {
      if (a.day === b.day && a.startWeek <= b.endWeek && b.startWeek <= a.endWeek && overlap(timeRange(a), timeRange(b))) {
        fail('CONFLICT', 'Courses overlap', { kind: 'course', courseId: b.id });
      }
    }
  }
  const projects=new Map((semester.projects??[]).map(p=>[p.id,p]));
  for (const p of projects.values()) {
    check(!p.courseId || state.courses.some(c=>c.id===p.courseId),'请先解除项目「'+p.name+'」关联的课程');
  }
  for (const t of state.todos) {
    const project=projects.get(t.projectId);
    check(!t.projectId || project,'「'+t.title+'」仍关联此项目，请先移出待办');
    check(!t.milestoneId || project?.milestones.some(m=>m.id===t.milestoneId),'请先调整「'+t.title+'」的里程碑');
  }
  // Topological validation also covers multi-edit batches and imported graphs.
  const todos = new Map(state.todos.map(t=>[t.id,t]));
  const successors = new Map(state.todos.map(t=>[t.id,[]]));
  const degree = new Map();
  const ready = [];
  for (const t of state.todos) {
    const deps = t.dependsOn || [];
    degree.set(t.id,deps.length);
    if (!deps.length) ready.push(t.id);
    for (const id of deps) {
      check(todos.has(id), '「'+t.title+'」仍引用前置任务，请先解除依赖');
      check(todos.get(id).todoType !== 'routine', '日常项目不能作为前置任务');
      successors.get(id).push(t.id);
    }
  }
  for (const id of ready) for (const next of successors.get(id)) {
    degree.set(next,degree.get(next)-1);
    if (degree.get(next) === 0) ready.push(next);
  }
  check(ready.length === state.todos.length,'前置任务不能依赖自己或形成循环');
  check(state.schedules.filter(s => s.timerStartedAt).length <= 1, '请先暂停当前计时');
  const retried = new Set();
  for (const s of state.schedules) {
    if (!s.retryOf) continue;
    check(!retried.has(s.retryOf) && s.retryOf !== s.id &&
      state.schedules.some(source => source.id === s.retryOf && source.todoId === s.todoId), '补排来源无效或已补排');
    retried.add(s.retryOf);
  }
  for (let i = 0; i < state.schedules.length; i++) {
    validateSchedule(state, state.schedules[i], i + 1);
  }
}

// Full validation checks each pair once. A new candidate checks all prior blocks.
function validateSchedule(state, s, firstOther = 0) {
  const { semester } = state;
  check(state.todos.some(t => t.id === s.todoId), 'Schedule todo must belong to the same semester');
  if (holiday(s.date, semester)) fail('CONFLICT', 'Schedule falls on a holiday', { kind: 'holiday', date: s.date });
  // An unset anchor cannot safely prove that a schedule is free of course conflicts.
  if (state.courses.length && semester.firstWeekMonday === null) {
    fail('VALIDATION_ERROR', 'Set firstWeekMonday before scheduling with courses');
  }
  for (const c of state.courses) {
    if (courseOccurs(c, s.date, semester) && overlap(timeRange(c), timeRange(s))) {
      fail('CONFLICT', 'Schedule overlaps a course', { kind: 'course', courseId: c.id });
    }
  }
  for (const other of state.schedules.slice(firstOther)) {
    if (s.date === other.date && overlap(timeRange(s), timeRange(other))) {
      fail('CONFLICT', 'Schedules overlap', { kind: 'schedule', scheduleId: other.id });
    }
  }
}
function freeSlots(state, input, buffer = 0) {
  object(input, ['from', 'to', 'granularityMinutes', 'extraOccupied']);
  const startDay = dayNumber(input.from);
  const endDay = dayNumber(input.to);
  check(endDay >= startDay && endDay - startDay <= 365, 'Date range must cover at most 366 days');
  const step = input.granularityMinutes ?? 30;
  integer(step, 1, 1440, 'granularityMinutes');
  const extra = input.extraOccupied ?? [];
  check(Array.isArray(extra) && extra.length <= 1000, 'Invalid extraOccupied');
  for (const item of extra) {
    object(item, ['date', 'start', 'end'], 'extraOccupied');
    date(item.date);
    check(minute(item.start) < minute(item.end), 'Invalid occupied range');
  }
  check(state.semester.firstWeekMonday !== null || !state.courses.length, 'Set firstWeekMonday before computing availability');
  const result = [];
  for (let n = startDay; n <= endDay; n++) {
    const day = new Date(n * 86400000).toISOString().slice(0, 10);
    if (holiday(day, state.semester)) continue;
    const padded = item => {
      const [start,end] = timeRange(item);
      return [start-buffer,end+buffer];
    };
    const occupied = [
      ...state.courses.filter(c => courseOccurs(c, day, state.semester)).map(padded),
      ...state.schedules.filter(s => s.date === day).map(padded),
      ...extra.filter(e => e.date === day).map(e => [minute(e.start), minute(e.end)]),
    ].sort((a, b) => a[0] - b[0]);
    let cursor = 420;
    for (const [a, b] of [...occupied, [1440, 1440]]) {
      const start = Math.ceil(cursor / step) * step;
      const end = Math.floor(Math.min(a, 1440) / step) * step;
      if (end > start) result.push({ date: day, start: clock(start), end: clock(end) });
      cursor = Math.max(cursor, b);
    }
  }
  return result;
}
function score(todo, today) {
  date(today);
  const sortable = todo.todoType !== 'routine';
  const diff = todo.dueDate == null ? null : dayNumber(todo.dueDate) - dayNumber(today);
  const urgency = !sortable || diff === null ? 0 : diff < 0 ? 100 + Math.min(-diff, 30)
    : Math.max(0, 100 - diff * 100 / 14);
  const importance = Number.isInteger(todo.importance) ? Math.min(5, Math.max(1, todo.importance)) : 3;
  return { urgency, priority: sortable ? (importance - 1) * 25 * 0.5 + urgency * 0.5 : 0, importance, sortable };
}
const pick = (value, keys) => Object.fromEntries(keys.map(key => [key, value[key]]));
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
const hash = value => `sha256:${createHash('sha256').update(canonical(value)).digest('hex')}`;

module.exports = { ServiceError, fail, check, object, text, integer, uuid, date, dayNumber,
  addDays, weekday, minute, clock, PERIODS, FIELDS, timeRange, weekNumber, courseOccurs, holiday,
  normalize, validateState, validateSchedule, freeSlots, score, pick, canonical, hash };
