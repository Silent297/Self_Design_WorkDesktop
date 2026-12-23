const { randomUUID } = require('node:crypto');
const { check, object, uuid, integer, dayNumber, addDays, minute, clock, PERIODS,
  courseOccurs, timeRange, freeSlots, pick } = require('./rules.cjs');
const { localDate } = require('../../shared/calendar-clock.cjs');
const { toTimePatch } = require('../../shared/time-entry.cjs');

function unwrap(result) {
  if (!result.ok) throw Error(result.error.code);
  return result.data;
}

function range({ from, to }) {
  const days = dayNumber(to) - dayNumber(from);
  check(days >= 0 && days < 31, '日期范围须为 1 至 31 天');
  return Array.from({ length: days + 1 }, (_, i) => addDays(from, i));
}

function calendar(state, dates) {
  const titles = new Map(state.todos.map(t => [t.id, t.title]));
  function block(item, date, title, done) {
    const [start, end] = timeRange(item).map(clock);
    return { date, title, start, end, done, type: item.todoId ? 'schedule' : 'course',
      todoId: item.todoId, failed: item.failed };
  }
  return dates.flatMap(day => [
    ...state.courses.filter(c => courseOccurs(c, day, state.semester))
      .map(c => block(c, day, c.name, c.doneDates.includes(day))),
    ...state.schedules.filter(s => s.date === day)
      .map(s => block(s, day, titles.get(s.todoId), s.done)),
  ].sort((a, b) => a.start.localeCompare(b.start)));
}

function plan(state, todos, input, now) {
  const { from, to, start = '09:00', end = '21:00', defaultMinutes = 30, todoIds } = input;
  range(input);
  const today = localDate(now);
  check(from >= today && minute(start) < minute(end), '请指定今天或以后的日期和递增的时间窗口');
  integer(defaultMinutes, 1, 720, 'defaultMinutes');
  if (todoIds !== undefined) {
    check(Array.isArray(todoIds) && todoIds.length > 0 && todoIds.length <= 20, '请选择 1 至 20 项');
    todoIds.forEach(uuid);
    check(todoIds.every(id => todos.some(t => t.id === id)), '待办不存在或已归档');
  }
  const slots = freeSlots(state, { from, to, granularityMinutes: 1 }).map(s => ({
    date: s.date, end: Math.min(minute(s.end), minute(end)),
    start: Math.max(minute(s.start), minute(start), s.date === today ? now.getHours()*60 + now.getMinutes()+1 : 0),
  }));
  const items = [], skipped = [];
  for (const t of todos) {
    if (todoIds ? !todoIds.includes(t.id) : t.effectiveDone || t.todoType === 'routine' || t.totalSchedules) continue;
    const duration = t.estimatedMinutes || defaultMinutes;
    const slot = slots.find(s => (!t.dueDate || s.date <= t.dueDate) && s.end - s.start >= duration);
    const reason = t.effectiveDone ? '已完成' : t.todoType === 'routine' ? '例行任务' :
      t.totalSchedules ? '已有日程' : items.length >= 20 ? '每批最多 20 项' :
      !slot ? '截止日及窗口内无连续空档' : null;
    if (reason) {
      skipped.push({ todoId: t.id, title: t.title, reason });
      continue;
    }
    items.push({ todoId: t.id, title: t.title, important: t.important, date: slot.date,
      start: clock(slot.start), end: clock(slot.start + duration) });
    slot.start += duration;
  }
  return { items, skipped };
}

function createExternalTime(getTime, confirm, now = () => new Date()) {
  const pending = new Map();
  let reviewing = false;
  function snapshot() {
    const data = unwrap(getTime().call('snapshot', { today: localDate(now()), sortBy: 'priority' }));
    check(data.state, '请先在工作台选择学期');
    return data;
  }
  function verify(p) {
    const { state } = snapshot();
    const current = now();
    check(p.expires > current.getTime() && p.semesterId === state.semester.id && p.revision === state.revision &&
      p.items.every(i => i.date > localDate(current) || (i.date === localDate(current) &&
        minute(i.start) > current.getHours()*60 + current.getMinutes())), '方案已过期或数据已变化，请重新预览');
  }
  return async function call(name, input) {
    if (name === 'apply_schedule') {
      object(input, ['planId']);
      const p = pending.get(uuid(input.planId));
      check(p && !reviewing, '方案不存在或有确认正在进行');
      pending.delete(input.planId);
      verify(p);
      reviewing = true;
      try {
        if (!await confirm(p.items)) return { applied: false };
        verify(p);
        const changes = p.items.map(i => ({ entityType: 'schedule', entityId: randomUUID(), op: 'create',
          after: { todoId: i.todoId, important: i.important, date: i.date,
            ...toTimePatch({ startTime: i.start, endTime: i.end }, PERIODS) } }));
        const result = unwrap(getTime().call('mutate', { semesterId: p.semesterId, changes,
          expectedRevision: p.revision, idempotencyKey: 'mcp-' + input.planId }));
        return { applied: true, count: changes.length, revision: result.revision };
      } finally { reviewing = false; }
    }
    const { state, todos } = snapshot();
    const context = { semester: state.semester.name, today: localDate(now()), revision: state.revision };
    if (name === 'list_schedule') {
      object(input, ['from', 'to']);
      return { ...context, blocks: calendar(state, range(input)) };
    }
    const all = Object.values(todos).flat().sort((a,b) => Number(b.pinned)-Number(a.pinned) ||
      b.scores.priority-a.scores.priority || (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
    if (name === 'list_todos') {
      object(input, ['includeDone']);
      return { ...context, todos: all.filter(t => !t.effectiveDone || input.includeDone === true)
        .map(t => pick(t, ['id','title','todoType','dueDate','estimatedMinutes','important','pinned',
          'importance','effectiveDone','totalSchedules'])) };
    }
    check(name === 'preview_schedule', '未知工具');
    object(input, ['from','to','start','end','todoIds','defaultMinutes']);
    const result = plan(state, all, input, now());
    if (!result.items.length) return { ...context, ...result };
    const planId = randomUUID();
    if (pending.size >= 16) pending.delete(pending.keys().next().value);
    pending.set(planId, { semesterId: state.semester.id, revision: state.revision,
      items: result.items, expires: now().getTime() + 300000 });
    return { ...context, ...result, planId };
  };
}

module.exports = { createExternalTime };
