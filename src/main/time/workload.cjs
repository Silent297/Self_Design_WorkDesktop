const { localDate } = require('../../shared/calendar-clock.cjs');
const { timeRange } = require('./rules.cjs');

function elapsed(schedule, now) {
  const live = schedule.timerStartedAt ? Math.floor((now.getTime() - schedule.timerStartedAt) / 1000) : 0;
  return schedule.actualSeconds + Math.max(0, live);
}

// Count completed and failed attempts toward effort. Only pending minutes
// still available on the clock cover the remaining time budget.
function workload(state, today, now) {
  const totals = new Map();
  const deadlines = new Map(state.todos.map(t=>[t.id,t.dueDate]));
  const current = today === localDate(now) ? now.getHours()*60 + now.getMinutes() : 0;
  for (const s of state.schedules) {
    const row = totals.get(s.todoId) || { actualSeconds:0, plannedMinutes:0 };
    totals.set(s.todoId, row);
    const seconds = elapsed(s, now);
    row.actualSeconds += seconds;
    if (s.done || s.failed || s.date < today || (deadlines.get(s.todoId) && s.date > deadlines.get(s.todoId))) continue;
    const [start,end] = timeRange(s);
    const used = Math.max(Math.floor(seconds/60), s.date === today ? current-start : 0);
    row.plannedMinutes += Math.max(0, end-start-used);
  }
  return todo => {
    const { actualSeconds=0, plannedMinutes=0 } = totals.get(todo.id) || {};
    const remainingMinutes = todo.effectiveDone ? 0 : todo.estimatedMinutes == null ? null :
      Math.max(0, todo.estimatedMinutes - Math.floor(actualSeconds/60));
    const unplannedMinutes = remainingMinutes == null ? null : Math.max(0, remainingMinutes-plannedMinutes);
    return { actualSeconds, plannedMinutes, remainingMinutes, unplannedMinutes };
  };
}

module.exports = { elapsed, workload };
