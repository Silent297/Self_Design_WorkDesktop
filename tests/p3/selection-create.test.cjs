const {test}=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),{randomUUID}=require('node:crypto');
const {testDirectory}=require('../p2/test-directory.cjs');
const {createDesktopTime}=require('../../src/main/time/desktop.cjs');
const {createSelectedTodo}=require('../../src/shared/selection-create.cjs');
function setup(t){
 const svc=createDesktopTime(path.join(testDirectory('selection-create-'),'time.sqlite'));t.after(()=>svc.close());
 const api=async(method,input)=>{const result=svc.call(method,input);if(!result.ok)throw Object.assign(Error(result.error.message),{code:result.error.code});return result.data;};
 const read=async()=>(await api('snapshot',{today:'2026-11-12',sortBy:'priority'})).state;
 return {svc,api,read};
}
async function intent(t){
 const ctx=setup(t);await ctx.api('semesters.create',{name:'合成学期',firstWeekMonday:'2026-11-09',totalWeeks:18});
 return {...ctx,binding:await ctx.read(),patch:{title:'框选待办',important:true},parentId:randomUUID(),scheduleId:randomUUID(),parentKey:randomUUID(),scheduleKey:randomUUID(),schedule:{date:'2026-11-12',startPeriod:2,endPeriod:3,startTime:'09:00',endTime:'10:00'}};
}
test('selection create: success and lost parent receipt are idempotent',async t=>{
 const ctx=await intent(t);let once=true;
 const api=async(method,input)=>{const result=await ctx.api(method,input);if(input.idempotencyKey===ctx.parentKey&&once){once=false;throw Error('synthetic lost receipt');}return result;};
 await assert.rejects(createSelectedTodo({...ctx,api}));assert.equal((await ctx.read()).todos.length,1);
 const result=await createSelectedTodo({...ctx,api});assert.equal(result.scheduled,true);assert.equal((await ctx.read()).todos.length,1);assert.equal((await ctx.read()).schedules.length,1);
 assert.equal((await ctx.read()).schedules[0].important,true);
});
test('selection create: schedule collision retains only one parent',async t=>{
 const ctx=await intent(t);
 await ctx.api('mutate',{semesterId:ctx.binding.semester.id,expectedRevision:ctx.binding.revision,idempotencyKey:randomUUID(),changes:[{entityType:'course',op:'create',after:{name:'冲突课程',day:3,startPeriod:2,endPeriod:3,startTime:'09:00',endTime:'10:00',startWeek:1,endWeek:18}}]});ctx.binding=await ctx.read();
 const result=await createSelectedTodo(ctx);assert.equal(result.scheduled,false);assert.equal(result.error.code,'CONFLICT');assert.equal((await ctx.read()).todos.length,1);assert.equal((await ctx.read()).schedules.length,0);
});
test('selection create: schedule receipt loss is reconciled by stable ID',async t=>{
 const ctx=await intent(t);
 const api=async(method,input)=>{const result=await ctx.api(method,input);if(input.idempotencyKey===ctx.scheduleKey)throw Error('synthetic lost child receipt');return result;};
 const result=await createSelectedTodo({...ctx,api});assert.equal(result.scheduled,true);assert.equal((await ctx.read()).todos.length,1);assert.equal((await ctx.read()).schedules.length,1);
});
test('selection create: intervening write rejects child and never rebases',async t=>{
 const ctx=await intent(t);
 const api=async(method,input)=>{
  const result=await ctx.api(method,input);
  if(input.idempotencyKey===ctx.parentKey)await ctx.api('mutate',{semesterId:ctx.binding.semester.id,expectedRevision:result.revision,idempotencyKey:randomUUID(),changes:[{entityType:'todo',op:'create',after:{title:'并发'}}]});
  return result;
 };
 const result=await createSelectedTodo({...ctx,api});assert.equal(result.scheduled,false);assert.equal(result.error.code,'STALE_VERSION');assert.equal((await ctx.read()).todos.length,2);assert.equal((await ctx.read()).schedules.length,0);
});
test('selection create: unreadable outcome is marked uncertain',async t=>{
 const ctx=await intent(t);const api=async(method,input)=>{if(input.idempotencyKey===ctx.scheduleKey)throw Error('transport');return ctx.api(method,input);};
 const result=await createSelectedTodo({...ctx,api,read:async()=>{throw Error('unavailable');}});assert.equal(result.uncertain,true);assert.equal(result.scheduled,false);
});
