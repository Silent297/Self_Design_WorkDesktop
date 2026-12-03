const { createTimeWorkbench, sortedTodos } = require('./workbench.cjs');
const { todoArchive } = require('./todo-retention.cjs');
const { object, date, check, addDays, weekNumber, timeRange, courseOccurs, PERIODS } = require('./rules.cjs');
function createDesktopTime(filename, options = {}) {
  const service = createTimeWorkbench({ filename, notesProvider: options.getNotes ?? null });
  const trusted = service.trusted;
  const methods = {
    'semesters.create': input => trusted.semesters.create(input),
    'semesters.switch': input => trusted.semesters.switch(input),
    'semesters.updateSettings': input => trusted.semesters.updateSettings(input),
    'semesters.delete': input => {
      check(Number.isSafeInteger(input?.expectedRevision), 'Deletion requires the reviewed business revision');
      return trusted.semesters.delete(input);
    },
    mutate: input => trusted.mutate(input),
    reorderTodos: input => trusted.reorderTodos(input),
    updateSchedulesByTodo: input => trusted.updateSchedulesByTodo(input),
    markCourseDone: input => trusted.markCourseDone(input),
    conflicts: input => trusted.conflicts(input),
    repeatPreview: input => trusted.repeatPreview(input),
    snapshot(input) {
      object(input, ['semesterId', 'today', 'sortBy', 'week']); date(input.today);
      check(['priority','urgency','importance'].includes(input.sortBy), 'Invalid sort mode');
      const semesters = trusted.semesters.list(); if (!semesters.ok) return semesters;
      const selected = input.semesterId || semesters.data.find(s => s.active)?.id;
      if (!selected) return { ok: true, data: { semesters: semesters.data, state: null } };
      const result = trusted.readWithTodoCompletions({ semesterId: selected }); if (!result.ok) return result;
      const { todoCompletions, ...state } = result.data;
      const archived = todoArchive(todoCompletions, input.today);
      check(input.week === undefined || Number.isSafeInteger(input.week), 'Invalid week');
      const week = Math.max(1, Math.min(state.semester.totalWeeks, input.week ?? weekNumber(input.today, state.semester) ?? 1));
      const dates = state.semester.firstWeekMonday ? Array.from({length:7},(_,i)=>addDays(state.semester.firstWeekMonday,(week-1)*7+i)) : [];
      const occurrences = dates.flatMap(day => state.courses.filter(c => courseOccurs(c,day,state.semester)).map(c=>({
        ...c, date:day, range:timeRange(c), effectiveDone:c.doneDates.includes(day), entityType:'course',
      })));
      const scheduledIds = new Set(state.schedules.filter(s=>dates.includes(s.date)).map(s=>s.todoId));
      const todos = Object.fromEntries(['normal','routine','undated'].map(type=>[type,sortedTodos(state,input.today,input.sortBy,type)
        .filter(todo=>!archived.has(todo.id))
        .map(todo=>({...todo,scheduledInWeek:scheduledIds.has(todo.id)}))]));
      const todoTrash = state.todos.filter(todo=>archived.has(todo.id)).map(todo=>({ ...todo, completion:archived.get(todo.id) }))
        .sort((a,b)=>b.completion.since.localeCompare(a.completion.since) || a.title.localeCompare(b.title,'zh-CN'));
      return { ok:true, data:{ semesters:semesters.data, state, week, dates, todos, todoTrash, periods:PERIODS,
        blocks:[...occurrences,...state.schedules.filter(s=>dates.includes(s.date)).map(s=>({...s,range:timeRange(s),entityType:'schedule'}))] } };
    },
  };
  // Main-process-only approval surface. It is deliberately not part of the
  // renderer `time:call` whitelist; only the fixed approval controller uses it.
  const approval = Object.freeze({
    review: input => trusted.reviewProposal(input),
    approve: input => trusted.approve(input),
    approveWithSource: input => trusted.approveWithSource(input),
    proposalSource: input => trusted.proposalSource(input),
    proposalMetadata: input => trusted.proposalMetadata(input),
    read: input => trusted.read(input),
    execute: input => trusted.execute(input),
    withdraw: input => trusted.withdraw(input),
    getProposal: input => trusted.getProposal(input),
    sessionProposals: input => trusted.sessionProposals(input),
    execution: input => trusted.execution(input),
    executionByKey: input => trusted.executionByKey(input),
    undoPreview: input => trusted.undoPreview(input),
    undo: input => trusted.undo(input),
    recoveryPreview: input => trusted.recoveryPreview(input),
    recover: input => trusted.recover(input),
  });
  return {
    approval,
    call(method,input) {
      try {
        check(typeof method === 'string' && Object.hasOwn(methods,method),'Unsupported desktop method');
        check(Buffer.byteLength(JSON.stringify(input) ?? '') <= 128*1024,'Payload too large');
        return methods[method](input);
      } catch(error) { return {ok:false,error:{code:error.code || 'INTERNAL',message:error.code ? error.message : 'Desktop time service failed'}}; }
    },
    state: input => trusted.read(input),
    createAgent: input => service.createAgent(input),
    subscribe: listener => service.subscribe(listener),
    migration: trusted.migration,
    backupTo: filename => service.backupTo(filename),
    close: () => service.close(),
  };
}
module.exports = { createDesktopTime };
