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
