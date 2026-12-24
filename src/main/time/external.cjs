const { createPlans, reschedule, changesFor } = require('./reschedule.cjs');
const { todoChanges, reviewChanges, confirmation } = require('./mcp-review.cjs');
const { automatic, available } = require('./planning.cjs');
const { elapsed } = require('./workload.cjs');
const { randomUUID } = require('node:crypto');
const { check, object, integer, uuid, dayNumber, addDays, minute, clock, PERIODS,
  courseOccurs, timeRange, pick, date, validateSchedule } = require('./rules.cjs');
const { localDate } = require('../../shared/calendar-clock.cjs');
const { toTimePatch } = require('../../shared/time-entry.cjs');

function unwrap(result) {
  if (!result.ok) {
    if (result.error.code==='VALIDATION_ERROR') check(false,result.error.message);
    if (result.error.code==='STALE_VERSION') check(false,'版本已变化，请重新查询和预览');
    throw Error(result.error.code);
  }
  return result.data;
}

function range({ from, to }) {
  const days = dayNumber(to) - dayNumber(from);
  check(days >= 0 && days < 31, '日期范围须为 1 至 31 天');
  return Array.from({ length: days + 1 }, (_, i) => addDays(from, i));
}

function calendar(state, dates, now) {
  const titles = new Map(state.todos.map(t => [t.id, t.title]));
  function block(item, date, title, done) {
    const [start, end] = timeRange(item).map(clock);
    return { date, title, start, end, done, type: item.todoId ? 'schedule' : 'course',
      todoId: item.todoId, failed: item.failed, ...(item.todoId ? { scheduleId:item.id, locked:item.locked,
        actualSeconds:elapsed(item, now), running:!!item.timerStartedAt, retryOf:item.retryOf } : {}) };
  }
  return dates.flatMap(day => [
    ...state.courses.filter(c => courseOccurs(c, day, state.semester))
      .map(c => block(c, day, c.name, c.doneDates.includes(day))),
    ...state.schedules.filter(s => s.date === day)
      .map(s => block(s, day, titles.get(s.todoId), s.done)),
  ].sort((a, b) => a.start.localeCompare(b.start)));
}

function scheduleFields(item) {
  return { todoId: item.todoId, important: item.important, date: item.date,
    ...toTimePatch({ startTime: item.start, endTime: item.end }, PERIODS) };
}

function exactPlan(state, todos, input, current) {
  object(input, ['items']);
  check(Array.isArray(input.items) && input.items.length >= 1 && input.items.length <= 20, '每次请指定 1 至 20 个时段');
  const today = localDate(current);
  const available = new Map(todos.map(t => [t.id, t]));
  const draft = { ...state, schedules: [...state.schedules] };
  const items = input.items.map((entry, index) => {
    const label = '第 ' + (index + 1) + ' 项';
    object(entry, ['todoId', 'date', 'start', 'end']);
    const todo = available.get(uuid(entry.todoId));
    check(todo, label + '：当前学期找不到此待办或已归档');
    check(todo.todoType === 'normal' && todo.dueDate, label + '：仅支持有截止日期的普通待办');
    check(!todo.blockedBy.length,label+' 等待完成「'+todo.blockedBy.join('、')+'」');
    const day = date(entry.date);
    const start = minute(entry.start);
    check(start < minute(entry.end), label + '：结束时间必须晚于开始时间');
    check(day > today || (day === today && start > current.getHours()*60 + current.getMinutes()),
      label + '：开始时间必须晚于当前时间');
    check(day <= todo.dueDate, label + '：超出待办截止日期');
    const item = { ...entry, title: todo.title, important: todo.important };
    const candidate = { ...scheduleFields(item), id: randomUUID() };
    try {
      validateSchedule(draft, candidate);
    } catch (error) {
      const where = label + ' ' + day + ' ' + entry.start + '–' + entry.end;
      const details = error.details || {};
      if (details.kind === 'holiday') check(false, where + ' 是节假日');
      if (details.kind === 'course') {
        const course = state.courses.find(c => c.id === details.courseId);
        check(false, where + ' 与课程「' + course.name + '」冲突');
      }
      if (details.kind === 'schedule') {
        const other = draft.schedules.find(s => s.id === details.scheduleId);
        const title = state.todos.find(t => t.id === other.todoId)?.title;
        check(false, where + ' 与日程「' + title + '」' + timeRange(other).map(clock).join('–') + ' 冲突');
      }
      throw error;
    }
    draft.schedules.push(candidate);
    return item;
  });
  return { items, skipped: [] };
}

function createExternalTime(getTime, confirm, now = () => new Date()) {
  const plans = createPlans(now);
  let reviewing = false;
  function snapshot() {
    const data = unwrap(getTime().call('snapshot', { today: localDate(now()), sortBy: 'priority' }));
    check(data.state, '请先在工作台选择学期');
    return data;
  }
  return async function call(name, input, connected = () => true) {
    const { state, todos } = snapshot();
    const context = { semester: state.semester.name, semesterId:state.semester.id, today: localDate(now()), revision: state.revision };
    const binding={semesterId:state.semester.id,revision:state.revision};
    const mcp=getTime().mcp;
    const names=new Map(state.todos.map(t=>[t.id,t.title]));
    function options(items,kind) {
      return confirmation(items,kind,state.semester.name,names);
    }
    function save(items,kind,payload) {
      options(items,kind);
      return plans.save(state,items,kind,payload);
    }
    if (['apply_schedule','apply_todos','apply_undo'].includes(name)) {
      object(input, ['planId']);
      check(!reviewing, '有确认正在进行');
      const kind=name.slice(6);
      const p=plans.take(input.planId,state,kind);
      reviewing=true;
      try {
        if (!connected() || !await confirm(structuredClone(p.items),options(p.items,kind)) || !connected()) return {applied:false};
        plans.verify(p,snapshot().state);
        const result=kind==='undo' ?
          unwrap(mcp.undo({...binding,executionId:p.payload.executionId,planId:input.planId})) :
          unwrap(mcp.commit({...binding,planId:input.planId,changes:kind==='todos'?p.payload.changes:changesFor(p.items)}));
        return {applied:true,executionId:result.executionId,revision:result.revision,status:result.status??'applied',
          count:result.changes.length,changes:result.changes};
      } finally { reviewing=false; }
    }
    if (name==='list_free_slots') {
      object(input,['from','to','start','end','blocked','minMinutes']);
      range(input);
      check(input.from>=context.today,'空档查询请从今天或以后开始');
      const min=integer(input.minMinutes??1,1,1440,'minMinutes');
      check(input.blocked===undefined || (Array.isArray(input.blocked) && input.blocked.length<=20),'临时占用最多 20 段');
      const slots=available(state,input,now()).filter(s=>s.end-s.start>=min)
        .map(s=>({date:s.date,start:clock(s.start),end:clock(s.end),minutes:s.end-s.start}));
      return {...context,preferences:state.semester.preferences,slots,totalMinutes:slots.reduce((n,s)=>n+s.minutes,0)};
    }
    if (name==='list_mcp_batches') {
      object(input,['limit','planId']);
      return {...context,batches:unwrap(mcp.history({semesterId:state.semester.id,limit:input.limit??10,planId:input.planId}))};
    }
    if (name==='preview_undo') {
      object(input,['executionId']);
      const executionId=uuid(input.executionId);
      const items=reviewChanges(unwrap(mcp.previewUndo({...binding,executionId})),state);
      return {...context,executionId,items,planId:save(items,'undo',{executionId})};
    }
    if (name === 'list_schedule') {
      object(input, ['from', 'to']);
      return { ...context, blocks: calendar(state, range(input), now()) };
    }
    const all = Object.values(todos).flat().sort((a,b) => Number(b.pinned)-Number(a.pinned) ||
      b.scores.priority-a.scores.priority || (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
    if (name==='preview_todos') {
      const changes=todoChanges(input,all);
      const items=reviewChanges(unwrap(mcp.preview({...binding,changes})),state);
      return {...context,items,planId:save(items,'todos',{changes})};
    }
    if (name === 'list_todos') {
      object(input, ['includeDone']);
      return { ...context, preferences:state.semester.preferences, todos: all.filter(t => !t.effectiveDone || input.includeDone === true)
        .map(t => pick(t, ['id','version','category','title','todoType','dueDate','estimatedMinutes','important','pinned',
          'importance','effectiveDone','totalSchedules','progressPercent','steps','dependsOn','blockedBy',
          'chunkMinutes','splittable','deadlineRisk','availableMinutes',
          'actualSeconds','remainingMinutes','plannedMinutes','unplannedMinutes'])) };
    }
    let result;
    if (name === 'preview_reschedule') {
      result = reschedule(state, input, now());
    } else if (name === 'preview_schedule_items') {
      result = exactPlan(state, all, input, now());
    } else {
      check(name === 'preview_schedule', '未知工具');
      result = automatic(state, all, input, now());
    }
    if (!result.items.length) return { ...context, ...result };
    const planId = save(result.items,'schedule');
    return { ...context, ...result, planId };
  };
}

module.exports = { createExternalTime };
