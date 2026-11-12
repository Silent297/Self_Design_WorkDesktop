const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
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
test('desktop time: conflict preview is read-only and excludes the moved record itself',t=>{
 const svc=setup(t);seed(svc);const todoId=randomUUID(),scheduleId=randomUUID();
 good(mutate(svc,[{entityType:'todo',entityId:todoId,op:'create',after:{title:'预览目标'}},{entityType:'schedule',entityId:scheduleId,op:'create',after:{todoId,date:'2026-11-12',startPeriod:1,endPeriod:1,startTime:'09:00',endTime:'10:00'}}]));
 const state=read(svc).state,input={semesterId:state.semester.id,candidate:{entityType:'schedule',entityId:scheduleId,baseVersion:1,op:'update',after:{startTime:'09:30',endTime:'10:30'}}};
 good(svc.call('conflicts',input));assert.deepEqual(read(svc).state,state);
 assert.equal(svc.call('conflicts',{...input,candidate:{entityType:'schedule',op:'create',after:{todoId,date:'2026-11-12',startPeriod:1,endPeriod:1,startTime:'09:30',endTime:'10:30'}}}).error.code,'CONFLICT');assert.deepEqual(read(svc).state,state);
});
