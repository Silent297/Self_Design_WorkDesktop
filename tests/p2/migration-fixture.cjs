const { randomUUID } = require('node:crypto');

function sample() {
  const a = randomUUID();
  const b = randomUUID();
  function semester(name, date) {
    const todoId = randomUUID();
    return {
      settings: { semesterName: name, firstWeekMonday: '2026-09-07', totalWeeks: 18,
        holidays: [{ start: '2026-10-01', end: '2026-10-07' }] },
      courses: [{ id: randomUUID(), name: 'Synthetic math', category: 'general', day: 0,
        startPeriod: 1, endPeriod: 2, startTime: '08:00', endTime: '09:00',
        startWeek: 1, endWeek: 18, doneDates: ['2026-11-09', '2026-11-02'] }],
      todos: [{ id: todoId, title: 'Synthetic study', category: 'review', todoType: 'normal',
        dueDate: '2026-11-22', done: false, important: true, importance: 4,
        pinned: true, order: 7, estimatedMinutes: 75, splittable: true },
      { id: randomUUID(), title: 'Routine', category: 'project', todoType: 'routine',
        dueDate: null, done: false, important: false, importance: 2, pinned: false, order: 3 },
      { id: randomUUID(), title: 'Undated', category: 'errand', todoType: 'undated',
        dueDate: null, done: true, important: false, importance: 1, pinned: false, order: 9 }],
      schedules: [{ id: randomUUID(), todoId, date, startPeriod: 6, endPeriod: 7,
        startTime: '14:05', endTime: '15:05', done: true, important: true, failed: false },
      { id: randomUUID(), todoId, date, startPeriod: 8, endPeriod: 9,
        startTime: '16:00', endTime: '17:00', done: false, important: false, failed: true }],
    };
  }
  return { version: 2, activeSemesterId: b, semesters: {
    [a]: semester('Synthetic term A', '2026-11-12'),
    [b]: semester('Synthetic term B', '2026-11-13'),
  } };
}

module.exports = { sample };
