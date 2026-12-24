const {test}=require('node:test');
const { removeTimeTracking } = require('../p2/legacy-time-schema.cjs');
const assert=require('node:assert/strict');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {testDirectory}=require('../p2/test-directory.cjs');
const {createDesktopTime}=require('../../src/main/time/desktop.cjs');
const good=result=>{assert.equal(result.ok,true,JSON.stringify(result));return result.data;};
function setup(t){const svc=createDesktopTime(path.join(testDirectory('desktop-time-'),'time.sqlite'));t.after(()=>svc.close());return svc;}
const read=svc=>good(svc.call('snapshot',{today:'2026-11-12',sortBy:'priority'}));
function seed(svc){return good(svc.call('semesters.create',{name:'合成学期',firstWeekMonday:'2026-11-09',totalWeeks:18}));}
function mutate(svc,changes,key=randomUUID(),state=read(svc).state){return svc.call('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:key,changes});}
test('desktop time: new database has no sample semester',t=>{const svc=setup(t);assert.equal(read(svc).state,null);});
test('desktop time: deny unlisted methods, unknown fields and bad dates',t=>{
 const svc=setup(t);seed(svc);
 for(const [method,input]of [['approve',{}],['__proto__',{}],['snapshot',{today:'2026-02-30',sortBy:'priority'}],['snapshot',{today:'2026-11-12',sortBy:'priority',filename:'no'}]])assert.equal(svc.call(method,input).ok,false);
});
test('desktop time: sorting projection and idempotent writes',t=>{
 const svc=setup(t);seed(svc);const id=randomUUID(),key=randomUUID(),state=read(svc).state;
 const changes=[{entityType:'todo',entityId:id,op:'create',after:{title:'合成任务',importance:5,dueDate:'2026-09-01'}}];
 good(mutate(svc,changes,key,state));good(mutate(svc,changes,key,state));
 const view=read(svc);assert.equal(view.todos.normal.length,1);assert.equal(view.todos.normal[0].scores.priority,115);
 assert.equal(mutate(svc,[{entityType:'todo',op:'create',after:{title:'stale'}}],randomUUID(),state).error.code,'STALE_VERSION');
});
test('desktop time: weekly course projection and instance completion',t=>{
 const svc=setup(t),semester=seed(svc),id=randomUUID();
 good(mutate(svc,[{entityType:'course',entityId:id,op:'create',after:{name:'合成课程',day:0,startPeriod:1,endPeriod:1,startTime:'09:00',endTime:'10:00',startWeek:1,endWeek:2}}]));
 let view=read(svc);assert.equal(view.blocks.length,1);assert.deepEqual(view.blocks[0].range,[540,600]);
 good(svc.call('markCourseDone',{semesterId:semester.id,courseId:id,date:'2026-11-09',done:true,expectedVersion:1,expectedRevision:view.state.revision,idempotencyKey:randomUUID()}));
 view=read(svc);assert.equal(view.blocks[0].effectiveDone,true);
 const next=good(svc.call('snapshot',{today:'2026-11-12',sortBy:'priority',week:2}));assert.equal(next.blocks[0].effectiveDone,false);
});
test('desktop time: conflicts reject entire batch and todo deletion cascades',t=>{
 const svc=setup(t);seed(svc);const todo=randomUUID();
 good(mutate(svc,[{entityType:'todo',entityId:todo,op:'create',after:{title:'合成待办'}}]));
 const schedule={todoId:todo,date:'2026-11-12',startPeriod:1,endPeriod:1,startTime:'10:00',endTime:'11:00'};
 good(mutate(svc,[{entityType:'schedule',op:'create',after:schedule}]));
 assert.equal(mutate(svc,[{entityType:'schedule',op:'create',after:schedule}]).error.code,'CONFLICT');
 assert.equal(read(svc).state.schedules.length,1);
 const item=read(svc).state.todos[0];good(mutate(svc,[{entityType:'todo',entityId:item.id,baseVersion:item.version,op:'delete'}]));
 assert.equal(read(svc).state.schedules.length,0);
});
test('desktop time: state is preserved after reopen',t=>{
 const filename=path.join(testDirectory('desktop-reopen-'),'time.sqlite');let svc=createDesktopTime(filename);seed(svc);svc.close();
 svc=createDesktopTime(filename);t.after(()=>svc.close());assert.equal(read(svc).semesters[0].name,'合成学期');
});
test('desktop time: reviewed semester deletion rejects newly added records',t=>{
 const svc=setup(t),first=seed(svc);good(svc.call('semesters.create',{name:'保留学期'}));
 const state=good(svc.call('snapshot',{semesterId:first.id,today:'2026-11-12',sortBy:'priority'})).state;
 good(mutate(svc,[{entityType:'todo',op:'create',after:{title:'审核后新增'}}],randomUUID(),state));
 const input={semesterId:first.id,expectedVersion:state.semester.version,expectedRevision:state.revision};
 assert.equal(svc.call('semesters.delete',input).error.code,'STALE_VERSION');
 assert.equal(svc.call('semesters.delete',{semesterId:first.id,expectedVersion:1}).ok,false);
 const current=good(svc.call('snapshot',{semesterId:first.id,today:'2026-11-12',sortBy:'priority'})).state;
 good(svc.call('semesters.delete',{...input,expectedRevision:current.revision}));assert.equal(read(svc).semesters.length,1);
 assert.equal(svc.call('semesters.delete',{semesterId:read(svc).state.semester.id,expectedVersion:1,expectedRevision:read(svc).state.revision}).ok,false);
});
test('desktop time: routine reorder is versioned, isolated and persistent',t=>{
 const svc=setup(t);seed(svc);const ids=[randomUUID(),randomUUID(),randomUUID()];
 good(mutate(svc,ids.map((id,i)=>({entityType:'todo',entityId:id,op:'create',after:{title:`任务${i}`,todoType:i===2?'normal':'routine'}}))));
 const state=read(svc).state,input={semesterId:state.semester.id,todoType:'routine',orderedIds:[ids[1],ids[0]],expectedRevision:state.revision,idempotencyKey:randomUUID()};
 good(svc.call('reorderTodos',input));good(svc.call('reorderTodos',input));
 assert.deepEqual(read(svc).todos.routine.map(t=>t.id),[ids[1],ids[0]]);assert.equal(read(svc).state.todos.find(t=>t.id===ids[2]).version,1);
 assert.equal(svc.call('reorderTodos',{...input,idempotencyKey:randomUUID()}).error.code,'STALE_VERSION');
 assert.equal(svc.call('reorderTodos',{...input,orderedIds:[ids[2]],expectedRevision:read(svc).state.revision,idempotencyKey:randomUUID()}).ok,false);
});
test('desktop time: selected-week badges and uncapped scores are derived, not persisted',t=>{
 const svc=setup(t);seed(svc);const id=randomUUID();
 good(mutate(svc,[{entityType:'todo',entityId:id,op:'create',after:{title:'旧截止',dueDate:'2026-01-01',importance:5}}]));
 good(mutate(svc,[{entityType:'schedule',op:'create',after:{todoId:id,date:'2026-11-10',startPeriod:1,endPeriod:1}}]));
 const a=read(svc),before=a.state.revision;
 assert.equal(a.todos.normal[0].scores.priority,115);assert.equal(a.todos.normal[0].scores.urgency,130);assert.equal(a.todos.normal[0].scheduledInWeek,true);
 const b=good(svc.call('snapshot',{semesterId:a.state.semester.id,today:'2026-11-12',sortBy:'priority',week:2}));
 assert.equal(b.todos.normal[0].scheduledInWeek,false);assert.equal(b.state.revision,before);assert.equal(Object.hasOwn(b.state.todos[0],'scheduledInWeek'),false);
});
test('todo recycle bin uses effective completion and keeps the weekly history', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 12, 12) });
  const svc = setup(t);
  seed(svc);
  const snapshot = day => good(svc.call('snapshot', { today: `2026-11-${day}`, sortBy: 'priority', week: 1 }));
  const [direct, scheduled, routine, incomplete, first, last, repeat] = Array.from({ length: 7 }, () => randomUUID());
  const todo = (entityId, after) => ({ entityType: 'todo', entityId, op: 'create', after });
  const schedule = (entityId, todoId, startPeriod, done) => ({ entityType: 'schedule', entityId, op: 'create',
    after: { todoId, date: '2026-11-12', startPeriod, endPeriod: startPeriod, done } });
  good(mutate(svc, [todo(direct, { title: '直接完成', done: true }), todo(scheduled, { title: '日程完成', todoType: 'undated' }),
    todo(routine, { title: '每日练习', todoType: 'routine' }), todo(incomplete, { title: '未完成', dueDate: '2026-10-01' }),
    schedule(first, scheduled, 1, true), schedule(last, scheduled, 2, false), schedule(repeat, routine, 3, true)]));
  assert.equal(snapshot('20').todos.undated[0].effectiveDone, false);
  const update = (entityType, entityId, baseVersion, after) => good(mutate(svc, [{ entityType, entityId, baseVersion, op: 'update', after }]));
  update('schedule', last, 1, { done: true });
  assert.equal(snapshot('19').todoTrash.length, 0);
  const aged = snapshot('20');
  assert.deepEqual(new Set(aged.todoTrash.map(item => item.id)), new Set([direct, scheduled]));
  assert.ok(aged.todoTrash.every(item => item.completion.date === '2026-11-12'));
  assert.deepEqual(aged.todos.normal.map(item => item.id), [incomplete]);
  assert.deepEqual(aged.todos.routine.map(item => item.id), [routine]);
  assert.deepEqual(aged.todos.undated, []);
  assert.equal(aged.blocks.length, 3);
  assert.equal(aged.state.todos.length, 4);

  t.mock.timers.setTime(new Date(2026, 10, 20, 12).getTime());
  update('todo', direct, 1, { pinned: true });
  assert.equal(snapshot('20').todoTrash.find(item => item.id === direct).completion.date, '2026-11-12');
  update('todo', direct, 2, { done: false });
  update('schedule', last, 2, { failed: true });
  assert.equal(snapshot('20').todoTrash.length, 0);
  update('todo', direct, 3, { done: true });
  update('schedule', last, 3, { done: true });
  assert.equal(snapshot('27').todoTrash.length, 0);
  assert.ok(snapshot('28').todoTrash.every(item => item.completion.date === '2026-11-20'));
  assert.equal(snapshot('28').todoTrash.length, 2);
});

test('todo recycle bin backfills dated legacy completions and gives uncertain ones a grace period', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 10, 12) });
  const filename = path.join(testDirectory('legacy-todo-completion-'), 'time.sqlite');
  let svc = createDesktopTime(filename);
  const first = seed(svc);
  const [direct, dated, schedule, undated] = Array.from({ length: 4 }, () => randomUUID());
  good(mutate(svc, [
    { entityType: 'todo', entityId: direct, op: 'create', after: { title: '已知完成', done: true } },
    { entityType: 'todo', entityId: dated, op: 'create', after: { title: '已知日程完成' } },
    { entityType: 'schedule', entityId: schedule, op: 'create', after: {
      todoId: dated, date: '2026-11-12', startPeriod: 1, endPeriod: 1, done: true } },
  ]));
  t.mock.timers.setTime(new Date(2026, 10, 18, 12).getTime());
  good(mutate(svc, [{ entityType: 'todo', entityId: direct, baseVersion: 1, op: 'update', after: { title: '编辑标题不重置完成日期' } }]));
  const second = seed(svc);
  good(mutate(svc, [{ entityType: 'todo', entityId: undated, op: 'create', after: { title: '无可靠历史', done: true } }]));
  const revisions = [first, second].map(s => good(svc.state({ semesterId: s.id })).revision);
  svc.close();

  const db = new DatabaseSync(filename);
  removeTimeTracking(db);
  db.exec(`ALTER TABLE todos DROP COLUMN category_detail; ALTER TABLE todos DROP COLUMN completion_since; ALTER TABLE todos DROP COLUMN completion_date;
    DELETE FROM schema_migrations WHERE version>=5; PRAGMA user_version=4;`);
  db.prepare('DELETE FROM executions WHERE semester_id=?').run(second.id);
  db.close();
  t.mock.timers.setTime(new Date(2026, 10, 20, 12).getTime());
  svc = createDesktopTime(filename);
  t.after(() => svc.close());
  const snapshot = (semesterId, day) => good(svc.call('snapshot', { semesterId, today: `2026-11-${day}`, sortBy: 'priority' }));
  const upgraded = snapshot(first.id, '20');
  assert.deepEqual(new Set(upgraded.todoTrash.map(item => item.id)), new Set([direct, dated]));
  assert.ok(upgraded.todoTrash.every(item => item.completion.date === '2026-11-10'));
  assert.equal(upgraded.state.revision, revisions[0]);
  assert.equal(snapshot(second.id, '27').todoTrash.length, 0);
  const graceExpired = snapshot(second.id, '28');
  assert.equal(graceExpired.todoTrash[0].id, undated);
  assert.deepEqual(graceExpired.todoTrash[0].completion, { since: '2026-11-20', date: null });
  assert.equal(graceExpired.state.revision, revisions[1]);
});
test('desktop time: conflict preview is read-only and excludes the moved record itself',t=>{
 const svc=setup(t);seed(svc);const todoId=randomUUID(),scheduleId=randomUUID();
 good(mutate(svc,[{entityType:'todo',entityId:todoId,op:'create',after:{title:'预览目标'}},{entityType:'schedule',entityId:scheduleId,op:'create',after:{todoId,date:'2026-11-12',startPeriod:1,endPeriod:1,startTime:'09:00',endTime:'10:00'}}]));
 const state=read(svc).state,input={semesterId:state.semester.id,candidate:{entityType:'schedule',entityId:scheduleId,baseVersion:1,op:'update',after:{startTime:'09:30',endTime:'10:30'}}};
 good(svc.call('conflicts',input));assert.deepEqual(read(svc).state,state);
 assert.equal(svc.call('conflicts',{...input,candidate:{entityType:'schedule',op:'create',after:{todoId,date:'2026-11-12',startPeriod:1,endPeriod:1,startTime:'09:30',endTime:'10:30'}}}).error.code,'CONFLICT');assert.deepEqual(read(svc).state,state);
});

test('desktop time: v5 categories and linked schedules survive v7, custom colors round-trip and reset', t => {
  const file = path.join(testDirectory('category-v5-'), 'time.sqlite');
  const initial = createDesktopTime(file);
  seed(initial);
  const id = randomUUID();
  good(mutate(initial, [
    { entityType:'todo', entityId:id, op:'create', after:{title:'Synthetic',category:'review'} },
    { entityType:'schedule', entityId:randomUUID(), op:'create',
      after:{todoId:id,date:'2026-11-10',startPeriod:1,endPeriod:2} },
  ]));
  const before = read(initial).state;
  initial.close();
  const db = new DatabaseSync(file);
  removeTimeTracking(db);
  db.exec('ALTER TABLE todos DROP COLUMN category_detail; DELETE FROM schema_migrations WHERE version=6; PRAGMA user_version=5;');
  db.close();
  const svc = createDesktopTime(file);
  t.after(() => svc.close());
  assert.deepEqual(read(svc).state, before);
  const change = category => mutate(svc, [{ entityType:'todo', entityId:id, op:'update',
    baseVersion:read(svc).state.todos[0].version, after:{category} }]);
  for (const invalid of ['new','custom:red:测试','custom:#ffffff: ','custom:#ffffff:'+'X'.repeat(21),'__proto__']) {
    assert.equal(change(invalid).error.code, 'VALIDATION_ERROR');
  }
  for (const category of ['research','custom:#a033ef:周末阅读','review']) {
    good(change(category));
    assert.equal(read(svc).state.todos[0].category, category);
    assert.deepEqual(read(svc).state.schedules, before.schedules);
  }
});
