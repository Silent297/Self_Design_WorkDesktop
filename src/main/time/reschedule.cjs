const { randomUUID } = require('node:crypto');
const { object, uuid, check, dayNumber, minute, clock, timeRange, score, freeSlots, PERIODS, weekNumber } = require('./rules.cjs');
const { localDate } = require('../../shared/calendar-clock.cjs');
const { toTimePatch } = require('../../shared/time-entry.cjs');
const { scheduleCounts, todoIsDone } = require('./todo-retention.cjs');

function future(day, time, now) {
  const today = localDate(now);
  return day > today || (day === today && time > now.getHours() * 60 + now.getMinutes());
}

// Reserve the original slots too: a replacement must actually leave its old time free.
function reschedule(state, input, now) {
  object(input, ['scheduleIds','from','to','start','end','blocked']);
  const { scheduleIds, from, to, start = '09:00', end = '21:00', blocked = [] } = input;
  check(Array.isArray(scheduleIds) && scheduleIds.length && scheduleIds.length <= 20 &&
    new Set(scheduleIds).size === scheduleIds.length, '请选择 1 至 20 条不同的日程');
  const span = dayNumber(to) - dayNumber(from);
  const today = localDate(now);
  check(from >= today && span >= 0 && span < 31, '从今天起选择 1 至 31 天的目标范围');
  const lower = minute(start), upper = minute(end);
  check(lower >= 420 && lower < upper, '可用时段须在 07:00 至 24:00 之间，结束晚于开始');
  check(Array.isArray(blocked) && blocked.length <= 20, '临时占用最多 20 段');
  const counts = scheduleCounts(state.schedules);
  const requests = scheduleIds.map(id => {
    uuid(id);
    const source = state.schedules.find(s => s.id === id);
    check(source, '当前学期找不到所选日程');
    const todo = state.todos.find(t => t.id === source.todoId);
    const [a,b] = timeRange(source);
    const label = todo.title + ' ' + source.date + ' ' + clock(a);
    check(!source.locked, label + ' 已锁定');
    check(!source.done && !todoIsDone(todo, counts.get(todo.id)), label + ' 已完成');
    check(!source.timerStartedAt, label + ' 正在计时，请先暂停');
    check(!state.schedules.some(s => s.retryOf === id), label + ' 已补排');
    const retry = source.failed || !future(source.date, b, now);
    check(retry || (future(source.date, a, now) && !source.actualSeconds),
      label + ' 已开始，请先记录执行结果再补排');
    const duration = b - a - (retry ? Math.floor(source.actualSeconds / 60) : 0);
    check(duration > 0, label + ' 的实际投入已达到计划时长，请另行安排');
    return { source, todo, retry, duration, label,
      original: { date: source.date, start: clock(a), end: clock(b) },
      priority: score(todo, today).priority };
  }).sort((a,b) => (a.todo.dueDate || '9999').localeCompare(b.todo.dueDate || '9999') ||
    b.priority - a.priority || b.duration - a.duration);

  const slots = freeSlots(state, { from, to, granularityMinutes: 1, extraOccupied: blocked })
    .filter(s => {
      const week = weekNumber(s.date, state.semester);
      return week === null || (week >= 1 && week <= state.semester.totalWeeks);
    })
    .map(s => ({
      date: s.date,
      start: Math.max(minute(s.start), lower, s.date === today ? now.getHours()*60 + now.getMinutes()+1 : 0),
      end: Math.min(minute(s.end), upper),
    }));
  const items = requests.map(({ source, todo, retry, duration, label, original }) => {
    const slot = slots.find(s => (!todo.dueDate || s.date <= todo.dueDate) && s.end - s.start >= duration);
    check(slot, label + ' 在学期、截止日和指定范围内未找到 ' + duration + ' 分钟连续空档，请放宽范围或减少选择');
    const start = clock(slot.start);
    slot.start += duration;
    return { action: retry ? 'retry' : 'move', scheduleId: source.id, baseVersion: source.version,
      todoId: todo.id, title: todo.title, important: source.important, original,
      date: slot.date, start, end: clock(slot.start) };
  });
  return { items, skipped: [] };
}

function changesFor(items) {
  return items.map(i => {
    const after = { date: i.date, ...toTimePatch({startTime:i.start, endTime:i.end}, PERIODS) };
    if (i.action === 'move') return { entityType:'schedule', entityId:i.scheduleId, op:'update',
      baseVersion:i.baseVersion, after };
    return { entityType:'schedule', entityId:randomUUID(), op:'create',
      after:{ ...after, todoId:i.todoId, important:i.important, ...(i.action === 'retry' ? { retryOf:i.scheduleId } : {}) } };
  });
}

// Desktop and external clients use independent queues. Only the original caller's
// preview may be consumed, once, without accepting any edits at confirmation.
function createPlans(now) {
  const pending = new Map();
  function verify(plan, state) {
    const current = now();
    check(state && plan.expires > current.getTime() && plan.semesterId === state.semester.id &&
      plan.revision === state.revision && plan.items.every(i =>
        future(i.date, minute(i.start), current) &&
        (i.action !== 'move' || future(i.original.date, minute(i.original.start), current))),
    '方案已过期或数据已变化，请重新预览');
  }
  return {
    save(state, items) {
      const planId = randomUUID();
      if (pending.size >= 16) pending.delete(pending.keys().next().value);
      pending.set(planId, { semesterId: state.semester.id, revision: state.revision,
        items: structuredClone(items), expires: now().getTime()+300000 });
      return planId;
    },
    take(planId, state) {
      const plan = pending.get(uuid(planId));
      check(plan, '方案不存在或已使用，请重新预览');
      pending.delete(planId);
      verify(plan, state);
      return plan;
    },
    verify,
  };
}

module.exports = { createPlans, changesFor, reschedule };
