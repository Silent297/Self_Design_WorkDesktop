const { test } = require('node:test');
const { removeTimeTracking } = require('../p2/legacy-time-schema.cjs');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createDesktopTime } = require('../../src/main/time/desktop.cjs');
const { testDirectory } = require('../p2/test-directory.cjs');

const day = '2026-11-09', next = '2026-11-10';
function good(result) {
  assert.ok(result.ok, JSON.stringify(result.error));
  return result.data;
}
function setup(t) {
  t.mock.timers.enable({apis:['Date'], now:new Date(2026,10,9,8,0)});
  const file = path.join(testDirectory('work-session-'), 'time.sqlite');
  let time = createDesktopTime(file);
  t.after(()=>time.close());
  const call = (name, args) => time.call(name,args);
  const id = good(call('semesters.create',{name:'Synthetic', firstWeekMonday:day, totalWeeks:2,
    holidays:[{start:'2026-11-11',end:'2026-11-11'}]})).id;
  const read = () => good(call('snapshot',{today:day, sortBy:'priority'}));
  const context = () => ({semesterId:id, expectedRevision:read().state.revision});
  const mutate = changes => call('mutate',{...context(), idempotencyKey:randomUUID(), changes});
  const create = (entityType, after, entityId=randomUUID()) => ({entityType,entityId,op:'create',after});
  const todoId=randomUUID(), first=randomUUID(), second=randomUUID();
  const schedule = (startTime,endTime,extra={}) => ({todoId, date:day, startPeriod:1,endPeriod:1,startTime,endTime,...extra});
  good(mutate([
    create('todo',{title:'Long task',dueDate:'2026-11-12',estimatedMinutes:360,progressPercent:50},todoId),
    create('schedule',schedule('09:00','10:00'),first),
    create('schedule',schedule('14:00','16:00'),second),
  ]));
  function edit(entityType, entityId, after) {
    const current = read().state[entityType+'s'].find(row=>row.id===entityId);
    return mutate([{entityType,entityId,op:'update',baseVersion:current.version,after}]);
  }
  const timer = (scheduleId,action) => call('timer',{...context(),scheduleId,action,idempotencyKey:randomUUID()});
  const preview = (ids,options={})=>call('previewReschedule',{...context(),
    request:{scheduleIds:ids,from:next,to:next,...options}});
  const apply = planId => call('applyReschedule',{planId});
  function reopen(beforeOpen) { time.close(); beforeOpen?.(file); time=createDesktopTime(file); }
  return { call, read, context, edit, create, mutate, timer, preview, apply, reopen, todoId, first, second,
    get migration(){return time.migration;} };
}

test('elapsed seconds survive reopen, pause, resume and finish without completing the task', t => {
  const f=setup(t);
  good(f.timer(f.first,'start'));
  t.mock.timers.tick(65000);
  f.reopen();
  assert.equal(f.read().todos.normal[0].actualSeconds,65);
  assert.equal(f.timer(f.second,'start').ok,false);
  assert.equal(f.call('semesters.create',{name:'Other'}).ok,false);
  assert.equal(f.edit('schedule',f.first,{actualSeconds:0,timerStartedAt:null}).ok,false);
  const exported = good(f.migration.export({})).data;
  const frozen = Object.values(exported.semesters)[0].schedules.find(s=>s.id===f.first);
  assert.equal(frozen.actualSeconds,65);
  assert.equal(frozen.timerStartedAt,null);
  assert.equal(f.edit('schedule',f.first,{done:true}).ok,false);
  const pause={...f.context(),scheduleId:f.first,action:'pause',idempotencyKey:randomUUID()};
  const result=good(f.call('timer',pause));
  assert.deepEqual(good(f.call('timer',pause)),result);
  assert.equal(f.timer(f.first,'pause').ok,false);
  t.mock.timers.tick(60000);
  good(f.timer(f.first,'start'));
  t.mock.timers.tick((180*60-65)*1000);
  good(f.timer(f.first,'finish'));
  const summary = f.read().todos.normal[0];
  assert.deepEqual([summary.actualSeconds,summary.remainingMinutes,summary.plannedMinutes,summary.unplannedMinutes],
    [10800,180,120,60]);
  good(f.edit('schedule',f.second,{done:true}));
  assert.equal(f.read().todos.normal[0].effectiveDone,false);
  good(f.edit('todo',f.todoId,{progressPercent:100}));
  assert.equal(f.read().todos.normal[0].effectiveDone,true);
  good(f.edit('todo',f.todoId,{done:false}));
  assert.ok(f.read().state.schedules.every(s=>s.done));
  assert.equal(f.read().todos.normal[0].progressPercent,0);
  assert.equal(f.edit('todo',f.todoId,{progressPercent:101}).ok,false);
  assert.equal(f.edit('schedule',f.first,{actualSeconds:-1}).ok,false);
});

test('reschedule moves by ID and retries only missing minutes, avoiding classes and temporary occupancy',t=>{
  const f=setup(t);
  good(f.edit('schedule',f.first,{failed:true,actualSeconds:1200}));
  good(f.mutate([f.create('course',{name:'Class',day:1,startPeriod:1,endPeriod:1,
    startTime:'09:00',endTime:'10:00',startWeek:1,endWeek:1})]));
  const before=f.read().state;
  const p=good(f.preview([f.first,f.second],{blocked:[{date:next,start:'11:00',end:'13:00'}]}));
  assert.deepEqual(f.read().state,before);
  const retry=p.items.find(i=>i.action==='retry'), move=p.items.find(i=>i.action==='move');
  assert.deepEqual([retry.start,retry.end,move.start,move.end],['10:00','10:40','13:00','15:00']);
  p.items[0].date='2026-11-20';
  assert.equal(good(f.apply(p.planId)).revision,before.revision+1);
  assert.equal(f.apply(p.planId).ok,false);
  f.reopen();
  const after=f.read().state;
  assert.equal(after.schedules.length,3);
  assert.deepEqual(after.schedules.find(s=>s.id===f.first),before.schedules.find(s=>s.id===f.first));
  assert.equal(after.schedules.find(s=>s.id===f.second).date,next);
  assert.equal(after.schedules.find(s=>s.retryOf===f.first).actualSeconds,0);
  assert.match(f.preview([f.first]).error.message,/已补排/);
  const sourceText=good(f.migration.export({})).text;
  const report=good(f.migration.preview({sourceName:'copy.json',sourceText, mode:'as-new'}));
  const binding={id:report.id,revision:report.revision,contentHash:report.contentHash};
  good(f.migration.approve(binding));
  good(f.migration.execute({...binding,idempotencyKey:randomUUID()}));
  const copy=f.read().state;
  assert.notEqual(copy.semester.id,after.semester.id);
  assert.equal(copy.schedules.find(s=>s.retryOf).retryOf,copy.schedules.find(s=>s.failed).id);
  assert.equal(copy.todos[0].progressPercent,50);
});

test('no partial rescheduling on locks, stale preview, current clock, holidays or deadline overflow',t=>{
  const f=setup(t);
  const ids=[f.first,f.second];
  const stale=good(f.preview(ids));
  good(f.edit('schedule',f.second,{locked:true}));
  const locked=f.read().state;
  assert.equal(f.apply(stale.planId).ok,false);
  assert.match(f.preview(ids).error.message,/锁定/);
  assert.deepEqual(f.read().state,locked);
  good(f.edit('schedule',f.second,{locked:false}));
  const before=f.read().state;
  assert.equal(f.preview(ids,{start:'10:00',end:'12:30'}).ok,false);
  for (const from of ['2026-11-11','2026-11-13']) assert.equal(f.preview(ids,{from,to:from}).ok,false);
  const expired=good(f.preview(ids));
  t.mock.timers.tick(300000);
  assert.equal(f.apply(expired.planId).ok,false);
  t.mock.timers.setTime(new Date(2026,10,9,8,59).getTime());
  const starting=good(f.preview(ids));
  t.mock.timers.tick(61000);
  assert.equal(f.apply(starting.planId).ok,false);
  assert.deepEqual(f.read().state,before);
  t.mock.timers.setTime(new Date(2026,10,9,10,0).getTime());
  assert.equal(good(f.preview([f.first])).items[0].action,'retry');
});

test('v6 upgrade retains legacy completion rules, estimates and versions',t=>{
  const f=setup(t);
  good(f.edit('todo',f.todoId,{progressPercent:null}));
  const before=f.read().state;
  f.reopen(file=>{
    const db=new DatabaseSync(file);
    removeTimeTracking(db);
    db.close();
  });
  assert.deepEqual(f.read().state,before);
  for (const id of [f.first,f.second]) good(f.edit('schedule',id,{done:true}));
  assert.equal(f.read().todos.normal[0].effectiveDone,true);
});

const prefs={start:'09:00',end:'12:00',breakStart:'10:10',breakEnd:'11:00',buffer:10,reserve:15};
function settings(f,preferences=prefs) {
  const s=f.read().state.semester;
  return f.call('semesters.updateSettings',{semesterId:s.id,expectedVersion:s.version,patch:{preferences}});
}
function auto(f,ids,options={}) {
  return good(f.call('previewAuto',{...f.context(),request:{from:next,to:next,todoIds:ids,...options}}));
}

test('checklist and dependency graph survive reopen and portable remapping, refusing cycles and dangling references',t=>{
  const f=setup(t);
  const id=randomUUID(),steps=[{title:'Draft',done:true},{title:'Review',done:false}];
  good(settings(f));
  good(f.mutate([f.create('todo',{title:'Prepare',steps,progressPercent:0},id)]));
  good(f.edit('todo',f.todoId,{dependsOn:[id]}));
  f.reopen();
  assert.deepEqual(f.read().state.semester.preferences,prefs);
  const task=()=>f.read().todos.normal.find(item=>item.id===f.todoId);
  assert.deepEqual(task().blockedBy,['Prepare']);
  assert.match(f.preview([f.first]).error.message,/等待完成/);
  assert.match(auto(f,[f.todoId]).skipped[0].reason,/等待完成/);
  assert.match(f.edit('todo',id,{dependsOn:[f.todoId]}).error.message,/循环/);
  assert.equal(f.edit('todo',id,{dependsOn:[id]}).ok,false);
  assert.equal(f.edit('todo',id,{steps:[{title:' ',done:false}]}).ok,false);
  assert.equal(f.mutate([{op:'delete',entityType:'todo',entityId:id,baseVersion:1}]).ok,false);
  good(f.edit('todo',id,{done:true}));
  assert.deepEqual(task().blockedBy,[]);
  const sourceText=good(f.migration.export({})).text;
  const report=good(f.migration.preview({sourceName:'tasks.json',sourceText,mode:'as-new'}));
  const binding={id:report.id,revision:report.revision,contentHash:report.contentHash};
  good(f.migration.approve(binding));
  good(f.migration.execute({...binding,idempotencyKey:randomUUID()}));
  const copy=f.read().state;
  const parent=copy.todos.find(t=>t.title==='Prepare');
  assert.notEqual(parent.id,id);
  assert.deepEqual(parent.steps,steps);
  assert.deepEqual(copy.todos.find(t=>t.title==='Long task').dependsOn,[parent.id]);
  assert.deepEqual(copy.semester.preferences,prefs);
});

test('capacity, lunch, buffer and reserve match split previews without partially committing a task',t=>{
  const f=setup(t);
  good(settings(f));
  assert.equal(settings(f,{...prefs,buffer:-1}).ok,false);
  assert.equal(settings(f,{...prefs,breakEnd:null}).ok,false);
  const id=randomUUID(), small=randomUUID();
  good(f.mutate([f.create('todo',{title:'Split',dueDate:next,splittable:true,chunkMinutes:30,estimatedMinutes:200,important:true},id),
    f.create('todo',{title:'Small',estimatedMinutes:20},small)]));
  const task=()=>f.read().todos.normal.find(row=>row.id===id);
  // Today has a 09:00–10:00 schedule. 11:00–11:45 fits 30+5. Tomorrow fits 30+30+30+5.
  assert.equal(task().availableMinutes,130);
  assert.match(task().deadlineRisk,/70 分钟/);
  const partial=auto(f,[id,small]);
  assert.equal(partial.items.length,1);
  assert.equal(partial.items[0].start,'09:00');
  assert.equal(partial.items[0].todoId,small);
  assert.equal(partial.skipped[0].todoId,id);
  good(f.edit('todo',id,{estimatedMinutes:95}));
  const plan=auto(f,[id],{start:'07:00',end:'22:00'});
  assert.deepEqual(plan.items.map(s=>[s.start,s.end]),[['09:00','09:30'],['09:40','10:10'],['11:00','11:30'],['11:40','11:45']]);
  good(settings(f,{...prefs,reserve:20}));
  assert.equal(f.apply(plan.planId).ok,false);
  assert.equal(auto(f,[id]).planId,null);
  good(settings(f));
  good(f.apply(auto(f,[id]).planId));
  assert.equal(task().unplannedMinutes,0);
  assert.equal(auto(f,[id]).items.length,0);
  assert.equal(f.preview([f.first]).ok,false);
});

test('continuous tasks see fragmentation and replan uses course buffers with semester constraints',t=>{
  const f=setup(t);
  good(settings(f));
  const id=randomUUID();
  good(f.mutate([f.create('todo',{title:'Unsplittable',dueDate:next,estimatedMinutes:80},id),
    f.create('course',{name:'Workshop',day:1,startPeriod:1,endPeriod:1,startTime:'08:00',endTime:'09:00',startWeek:1,endWeek:1})]));
  const task=f.read().todos.normal.find(row=>row.id===id);
  assert.match(task.deadlineRisk,/连续空档只有 60/);
  assert.equal(auto(f,[id]).items.length,0);
  const move=good(f.preview([f.first])).items[0];
  assert.deepEqual([move.start,move.end],['09:10','10:10']);
  assert.equal(f.edit('todo',id,{chunkMinutes:30}).ok,false);
  good(f.edit('todo',id,{splittable:true,chunkMinutes:1}));
  good(settings(f,{...prefs,buffer:0}));
  assert.match(auto(f,[id]).skipped[0].reason,/20 个时段/);
});

test('v7 upgrade preserves manual progress and seconds, explicit split planning only fills the unscheduled balance',t=>{
  const f=setup(t);
  good(f.edit('schedule',f.first,{actualSeconds:1200,failed:true}));
  const before=f.read().state;
  f.reopen(file=>{
    const db=new DatabaseSync(file);
    db.exec(`ALTER TABLE semesters DROP COLUMN projects_json;
      DELETE FROM schema_migrations WHERE version=9;
      ALTER TABLE semesters DROP COLUMN preferences_json;
      ALTER TABLE todos DROP COLUMN planning_json;
      DELETE FROM schema_migrations WHERE version=8;
      PRAGMA user_version=7;`);
    db.close();
  });
  assert.deepEqual(f.read().state,before);
  good(f.edit('todo',f.todoId,{splittable:true,chunkMinutes:60}));
  const plan=auto(f,[f.todoId]);
  assert.deepEqual(plan.items.map(s=>[s.start,s.end]),[['09:00','10:00'],['10:00','11:00'],['11:00','12:00'],['12:00','12:40']]);
  good(f.apply(plan.planId));
  assert.equal(f.read().todos.normal[0].unplannedMinutes,0);
  assert.equal(auto(f,[f.todoId]).planId,null);
  assert.match(f.preview([f.first]).error.message,/已无待排时间/);
});

test('a short break does not erase the inter-task buffer in capacity, auto or retry previews',t=>{
  const f=setup(t);
  good(settings(f,{...prefs,breakStart:'09:30',breakEnd:'09:35',end:'10:10',reserve:0}));
  const id=randomUUID();
  good(f.mutate([f.create('todo',{title:'Short break',dueDate:next,estimatedMinutes:60,splittable:true,chunkMinutes:30},id)]));
  assert.equal(f.read().todos.normal.find(t=>t.id===id).availableMinutes,60);
  assert.deepEqual(auto(f,[id]).items.map(s=>s.start),['09:00','09:40']);
  good(f.edit('schedule',f.first,{failed:true,actualSeconds:1800}));
  good(f.edit('schedule',f.second,{failed:true,actualSeconds:5400}));
  assert.deepEqual(good(f.preview([f.first,f.second])).items.map(i=>i.start),['09:00','09:40']);
});

test('a distant semester only evaluates the term itself and ignores bookings after the deadline',t=>{
  const f=setup(t);
  const s=f.read().state.semester;
  good(f.call('semesters.updateSettings',{semesterId:s.id,expectedVersion:s.version,
    patch:{firstWeekMonday:'2030-01-07',totalWeeks:1}}));
  good(f.edit('todo',f.todoId,{dueDate:'2030-01-07'}));
  good(f.edit('schedule',f.second,{date:'2030-01-08'}));
  const task=f.read().todos.normal[0];
  assert.equal(task.plannedMinutes,60);
  assert.equal(task.availableMinutes,720);
});
