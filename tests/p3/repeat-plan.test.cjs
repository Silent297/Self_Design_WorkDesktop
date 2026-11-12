const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {testDirectory}=require('../p2/test-directory.cjs');
const {repeatPlan}=require('../../src/main/time/repeat.cjs');
const {createDesktopTime}=require('../../src/main/time/desktop.cjs');
const base={title:'重复学习',category:'homework',important:false,startDate:'2026-11-12',startTime:'09:00',durationMinutes:60,weeks:4,mode:'daily',weekdays:[0,1,2,3,4]};
const good=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
function setup(t,settings={}){const file=path.join(testDirectory('repeat-'),'time.sqlite'),svc=createDesktopTime(file);t.after(()=>svc.close());const semester=good(svc.call('semesters.create',{name:'重复合成学期',firstWeekMonday:'2026-11-09',...settings}));return {svc,file,id:semester.id};}
const state=(svc,id)=>good(svc.call('snapshot',{semesterId:id,today:'2026-11-12',sortBy:'priority'})).state;
const preview=(svc,id,plan={})=>svc.call('repeatPreview',{semesterId:id,plan:{...base,...plan}});
const submit=(svc,p,key=randomUUID())=>svc.call('mutate',{semesterId:p.semesterId,expectedRevision:p.revision,idempotencyKey:key,changes:p.changes});
test('repeat: complete N weeks and weekdays use an inclusive calendar window',()=>{
 const p=repeatPlan(base);assert.equal(p.dates.length,28);assert.equal(p.from,'2026-11-12');assert.equal(p.to,'2026-12-09');
 assert.equal(repeatPlan({...base,weeks:1}).dates.length,7);const weekly=repeatPlan({...base,mode:'weekly',weekdays:[0,3]});assert.equal(weekly.dates.length,8);assert.equal(weekly.dates[0],'2026-11-12');assert.equal(weekly.dates.at(-1),'2026-12-07');
 const leap=repeatPlan({...base,startDate:'2028-02-27',weeks:1});assert.ok(leap.dates.includes('2028-02-29'));assert.equal(leap.to,'2028-03-04');assert.equal(repeatPlan({...base,startDate:'2026-12-30',weeks:1}).to,'2027-01-05');
 assert.equal(repeatPlan({...base,weeks:30}).dates.length,210);
});
test('repeat: malformed dates, numbers, weekdays and midnight overflow are rejected',()=>{
 for(const patch of [{startDate:'2026-02-30'},{startDate:'9999-12-31'},{weeks:0},{weeks:31},{weeks:1.5},{durationMinutes:0},{durationMinutes:1.5},{startTime:'24:00'},{startTime:'23:30',durationMinutes:31},{mode:'bad'},{mode:'weekly',weekdays:[]},{weekdays:[7]},{weekdays:[1,1]},{important:'yes'},{title:''},{category:'bad'},{unknown:true}])assert.throws(()=>repeatPlan({...base,...patch}),undefined,JSON.stringify(patch));
 const midnight=repeatPlan({...base,startTime:'23:30',durationMinutes:30});assert.equal(midnight.time.endTime,'24:00');assert.equal(midnight.time.startTime,'23:30');
});
test('repeat: preview is zero-write; partial holiday/course/schedule conflicts keep exact times',t=>{
 const {svc,id}=setup(t,{holidays:[{start:'2026-11-13',end:'2026-11-13'}]});
 good(submit(svc,{semesterId:id,revision:state(svc,id).revision,changes:[{entityType:'todo',entityId:randomUUID(),op:'create',after:{title:'占用父项'}}]}));
 const before=state(svc,id);good(submit(svc,{semesterId:id,revision:before.revision,changes:[{entityType:'course',op:'create',after:{name:'周一课',day:0,startPeriod:2,endPeriod:3,startWeek:1,endWeek:18}},{entityType:'schedule',op:'create',after:{todoId:before.todos[0].id,date:'2026-11-14',startPeriod:2,endPeriod:3,startTime:'09:00',endTime:'10:00'}}]}));
 const unchanged=state(svc,id),p=good(preview(svc,id,{weeks:1}));assert.equal(p.available,4);assert.equal(p.skipped,3);assert.deepEqual(p.items.filter(i=>i.conflict).map(i=>i.conflict.kind),['holiday','schedule','course']);assert.deepEqual(state(svc,id),unchanged);
 good(submit(svc,p));const after=state(svc,id);assert.equal(after.todos.length,2);assert.equal(after.schedules.length,5);const parent=after.todos.find(t=>t.title===base.title);assert.equal(parent.todoType,'routine');assert.equal(parent.dueDate,null);assert.equal(after.schedules.filter(s=>s.todoId===parent.id).length,4);
});
test('repeat: all conflicts has no changes or parent; validation errors are not skipped',t=>{
 const {svc,id}=setup(t,{holidays:[{start:'2026-11-01',end:'2026-12-31'}]});const before=state(svc,id),p=good(preview(svc,id));assert.equal(p.available,0);assert.equal(p.skipped,28);assert.deepEqual(p.changes,[]);assert.equal(submit(svc,p).ok,false);assert.deepEqual(state(svc,id),before);
 const other=setup(t,{firstWeekMonday:null});good(submit(other.svc,{semesterId:other.id,revision:state(other.svc,other.id).revision,changes:[{entityType:'course',op:'create',after:{name:'无锚点课',day:0,startPeriod:1,endPeriod:1,startWeek:1,endWeek:18}}]}));assert.equal(preview(other.svc,other.id).error.code,'VALIDATION_ERROR');assert.equal(state(other.svc,other.id).todos.length,0);
});
test('repeat: stale review rejects all writes, repreview succeeds, exact retry is idempotent',t=>{
 const {svc,id}=setup(t),p=good(preview(svc,id,{weeks:1,important:true}));
 good(submit(svc,{semesterId:id,revision:p.revision,changes:[{entityType:'todo',op:'create',after:{title:'并发'}}]}));assert.equal(submit(svc,p).error.code,'STALE_VERSION');assert.equal(state(svc,id).schedules.length,0);
 const fresh=good(preview(svc,id,{weeks:1,important:true})),key=randomUUID(),first=good(submit(svc,fresh,key));assert.deepEqual(good(submit(svc,fresh,key)),first);assert.equal(state(svc,id).schedules.length,7);assert.ok(state(svc,id).schedules.every(s=>s.important&&!s.done&&!s.failed));assert.equal(state(svc,id).todos.find(t=>t.title===base.title).importance,5);
});
test('repeat: invalid final batch rolls back parent and valid siblings; semester isolation and reopen',t=>{
 const {svc,id,file}=setup(t),p=good(preview(svc,id,{weeks:1}));p.changes.at(-1).after.todoId=randomUUID();assert.equal(submit(svc,p).ok,false);assert.equal(state(svc,id).todos.length,0);assert.equal(state(svc,id).schedules.length,0);
 const other=good(svc.call('semesters.create',{name:'另一学期'}));const goodPlan=good(preview(svc,id,{weeks:1,startTime:'23:30',durationMinutes:30}));good(submit(svc,goodPlan));assert.equal(state(svc,other.id).schedules.length,0);
 const reopened=createDesktopTime(file);try {assert.equal(state(reopened,id).schedules.length,7);assert.ok(state(reopened,id).schedules.every(s=>s.endTime==='24:00'));}finally{reopened.close();}
});
test('repeat: maximum 30 weeks fits desktop limits and new routines append in order',t=>{
 const {svc,id}=setup(t);good(submit(svc,{semesterId:id,revision:state(svc,id).revision,changes:[{entityType:'todo',op:'create',after:{title:'原有日常',todoType:'routine',order:8}}]}));
 const p=good(preview(svc,id,{weeks:30}));assert.equal(p.total,210);assert.equal(p.changes.length,211);good(submit(svc,p));const after=state(svc,id);assert.equal(after.schedules.length,210);assert.equal(after.todos.find(t=>t.title===base.title).order,9);
});
