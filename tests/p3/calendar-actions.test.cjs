const {test}=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),{randomUUID}=require('node:crypto');
const {testDirectory}=require('../p2/test-directory.cjs');
const {createDesktopTime}=require('../../src/main/time/desktop.cjs');
const {scheduleStatusPatch,copyScheduleChange}=require('../../src/shared/calendar-actions.cjs');
const {PERIODS}=require('../../src/main/time/rules.cjs');
test('calendar actions: setting done or failed explicitly clears the opposite status',()=>{
 assert.deepEqual(scheduleStatusPatch({done:false,failed:true},'done'),{done:true,failed:false});
 assert.deepEqual(scheduleStatusPatch({done:true,failed:false},'failed'),{failed:true,done:false});
 assert.deepEqual(scheduleStatusPatch({done:true,failed:false},'done'),{done:false});
 assert.throws(()=>scheduleStatusPatch({},'important'));
});
test('calendar actions: copy keeps only parent, exact time, done and important',()=>{
 const source={id:'source',todoId:'parent',date:'2026-11-12',done:true,failed:true,important:true,version:8,unexpected:'ignored'};
 const change=copyScheduleChange(source,{start:1373,end:1440},'2026-11-13',PERIODS,'new-id');
 assert.deepEqual(Object.keys(change.after).sort(),['todoId','date','startPeriod','endPeriod','startTime','endTime','done','important','failed'].sort());
 assert.equal(change.entityId,'new-id');assert.equal(change.after.todoId,'parent');assert.equal(change.after.startTime,'22:53');assert.equal(change.after.endTime,'24:00');
 assert.equal(change.after.done,true);assert.equal(change.after.failed,false);assert.equal(change.after.important,true);assert.equal(source.failed,true);
});
function fixture(t){
 const svc=createDesktopTime(path.join(testDirectory('calendar-actions-'),'time.sqlite'));t.after(()=>svc.close());
 const good=result=>{assert.equal(result.ok,true,JSON.stringify(result));return result.data;};
 const call=(method,input)=>good(svc.call(method,input));
 call('semesters.create',{name:'合成菜单',firstWeekMonday:'2026-11-09',totalWeeks:18});
 const read=()=>call('snapshot',{today:'2026-11-12',sortBy:'priority'});
 const write=(binding,changes,key=randomUUID())=>svc.call('mutate',{semesterId:binding.semester.id,expectedRevision:binding.revision,idempotencyKey:key,changes});
 const todoId=randomUUID(),scheduleId=randomUUID();
 good(write(read().state,[{entityType:'todo',entityId:todoId,op:'create',after:{title:'合成学习'}},{entityType:'schedule',entityId:scheduleId,op:'create',after:{todoId,date:'2026-11-12',startPeriod:2,endPeriod:3,startTime:'09:10',endTime:'10:17',failed:true,important:true}}]));
 const data=read(),source=data.blocks.find(b=>b.id===scheduleId);
 return {svc,good,read,write,data,source};
}
test('calendar actions: copy commits once, retains original failure and clears failure on child',t=>{
 const f=fixture(t),id=randomUUID(),change=copyScheduleChange(f.source,{start:600,end:667},'2026-11-13',PERIODS,id),key=randomUUID();
 f.good(f.write(f.data.state,[change],key));f.good(f.write(f.data.state,[change],key));
 const state=f.read().state;assert.equal(state.todos.length,1);assert.equal(state.schedules.length,2);
 assert.deepEqual(state.schedules.find(s=>s.id===f.source.id),f.data.state.schedules[0]);
 const child=state.schedules.find(s=>s.id===id);assert.equal(child.startTime,'10:00');assert.equal(child.endTime,'11:07');assert.equal(child.failed,false);assert.equal(child.important,true);assert.equal(child.done,false);
});
test('calendar actions: original schedule conflicts with its copy and preview is read-only',t=>{
 const f=fixture(t),change=copyScheduleChange(f.source,{start:550,end:617},'2026-11-12',PERIODS,randomUUID());
 assert.equal(f.svc.call('conflicts',{semesterId:f.data.state.semester.id,candidate:change}).error.code,'CONFLICT');
 assert.equal(f.write(f.data.state,[change]).error.code,'CONFLICT');assert.deepEqual(f.read().state,f.data.state);
});
test('calendar actions: a source change invalidates a captured copy intent',t=>{
 const f=fixture(t),change=copyScheduleChange(f.source,{start:600,end:667},'2026-11-13',PERIODS,randomUUID());
 f.good(f.write(f.data.state,[{entityType:'schedule',entityId:f.source.id,baseVersion:f.source.version,op:'update',after:scheduleStatusPatch(f.source,'done')}]));
 const updated=f.read().state;assert.equal(updated.schedules[0].done,true);assert.equal(updated.schedules[0].failed,false);
 assert.equal(f.write(f.data.state,[change]).error.code,'STALE_VERSION');assert.deepEqual(f.read().state,updated);
});
