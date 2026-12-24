const { addDays } = require('./rules.cjs');

const emptyScheduleCounts = Object.freeze({ totalSchedules: 0, completedSchedules: 0, failedSchedules: 0 });

function adjustScheduleCounts(counts, schedule, delta) {
  const item = counts.get(schedule.todoId) ?? { ...emptyScheduleCounts };
  item.totalSchedules += delta;
  item.completedSchedules += Number(schedule.done) * delta;
  item.failedSchedules += Number(schedule.failed) * delta;
  counts.set(schedule.todoId, item);
}

function scheduleCounts(schedules) {
  const counts = new Map();
  for (const schedule of schedules) adjustScheduleCounts(counts, schedule, 1);
  return counts;
}

function todoIsDone(todo, counts = emptyScheduleCounts) {
  if (!todo || todo.todoType === 'routine') return false;
  if (todo.progressPercent != null) return todo.progressPercent === 100;
  return counts.totalSchedules > 0 ? counts.completedSchedules === counts.totalSchedules : todo.done;
}

function todoArchive(completions, today) {
  const cutoff = addDays(today, -7);
  return new Map(Object.entries(completions).filter(([, completion]) => completion.since < cutoff));
}

module.exports = { adjustScheduleCounts, emptyScheduleCounts, scheduleCounts, todoArchive, todoIsDone };
