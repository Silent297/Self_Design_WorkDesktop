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
