const { localDate } = require('../../shared/calendar-clock.cjs');
const { adjustScheduleCounts, scheduleCounts, todoIsDone } = require('../time/todo-retention.cjs');

// A contiguous execution history can prove when a todo last became complete.
// An import, undo or other untracked revision ends that history. Start the
// retention period at upgrade for any completion we cannot date from it.
function backfillTodoCompletions(store, today) {
  const executions = store.db.prepare(`
    SELECT json_extract(e.result_json, '$.revision') AS revision, e.finished_at, e.changes_json
    FROM executions e WHERE e.semester_id=? AND e.status='applied' AND e.finished_at IS NOT NULL
      AND (e.changes_json<>'[]' OR NOT EXISTS (SELECT 1 FROM file_operations f WHERE f.execution_id=e.id))
    ORDER BY revision DESC
  `);
  const write = store.db.prepare('UPDATE todos SET completion_since=?, completion_date=? WHERE id=?');
  for (const { id } of store.db.prepare('SELECT id FROM semesters').all()) {
    const state = store.load(id);
    const todos = new Map(state.todos.map(todo => [todo.id, todo]));
    const counts = scheduleCounts(state.schedules);
    const pending = new Set(state.todos.filter(todo => todoIsDone(todo, counts.get(todo.id))).map(todo => todo.id));
    if (!pending.size) continue;

    let revision = state.revision;
    for (const execution of executions.iterate(id)) {
      if (execution.revision !== revision) break;
      revision--;
      const affected = new Set();
      for (const change of JSON.parse(execution.changes_json)) {
        if (change.type === 'todo') {
          if (change.before) todos.set(change.id, change.before);
          else todos.delete(change.id);
          affected.add(change.id);
        } else if (change.type === 'schedule') {
          if (change.after) {
            adjustScheduleCounts(counts, change.after, -1);
            affected.add(change.after.todoId);
          }
          if (change.before) {
            adjustScheduleCounts(counts, change.before, 1);
            affected.add(change.before.todoId);
          }
        }
      }
      for (const todoId of affected) {
        if (!pending.has(todoId) || todoIsDone(todos.get(todoId), counts.get(todoId))) continue;
        const date = localDate(new Date(execution.finished_at));
        write.run(date, date, todoId);
        pending.delete(todoId);
      }
      if (!pending.size) break;
    }
    for (const todoId of pending) write.run(today, null, todoId);
  }
}

module.exports = { backfillTodoCompletions };
