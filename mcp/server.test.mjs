import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startBridge } from '../src/main/mcp-bridge.cjs';
import { createDesktopTime } from '../src/main/time/desktop.cjs';

async function setup(t) {
  const root = fileURLToPath(new URL('../_work/', import.meta.url));
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'mcp-test-'));
  const open = () => createDesktopTime(path.join(dir,'test.sqlite'),{now:()=>control.now});
  let time=open();
  function reopen() { time.close(); time=open(); }
  const day = '2026-11-09';
  const run = (method, args) => {
    const r = time.call(method, args);
    assert.ok(r.ok, JSON.stringify(r.error));
    return r.data;
  };
  run('semesters.create', { name: 'Synthetic', firstWeekMonday: day, totalWeeks: 18 });
  const snapshot = () => run('snapshot', { today: day, sortBy: 'priority' }).state;
  const add = entries => run('mutate', { semesterId: snapshot().semester.id, expectedRevision: snapshot().revision,
    idempotencyKey: randomUUID(), changes: entries.map(([entityType, after]) => ({
      entityType, entityId: randomUUID(), op: 'create', after,
    })) });
  const control = { approve: false, prompts: 0, now: new Date(2026,10,9,8) };
  const bridge = startBridge(dir, () => time, (items,options) => {
    control.options=options;
    control.prompts++;
    control.reviewed = items;
    control.duringReview?.();
    return control.approve;
  }, () => control.now);
  const client = new Client({ name: 'synthetic', version: '1' });
  t.after(async () => { await client.close(); bridge.close(); time.close(); });
  await once(bridge.server, 'listening');
  assert.equal((await fetch('http://127.0.0.1:' + bridge.server.address().port, { method: 'POST' })).status, 403);
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [process.env.WORKDESKTOP_TEST_SERVER || fileURLToPath(new URL('./server.mjs', import.meta.url))], env: { P3_USER_DATA: dir } }));
  assert.equal((await client.listTools()).tools.length, 12);
  async function call(name, args, error = false) {
    const r = await client.callTool({ name, arguments: args });
    assert.equal(Boolean(r.isError), error, r.content[0].text);
    return error ? r.content[0].text : JSON.parse(r.content[0].text);
  }
  return { run, add, call, day, snapshot, control, reopen };
}

test('MCP stdio → desktop time service → confirmed batch', async t => {
  const { day, add, call, snapshot, control } = await setup(t);
  add([['course', { name: 'Class', day: 0, startWeek: 1, endWeek: 3, startPeriod: 1, endPeriod: 2 }],
    ['todo', { title: 'A', dueDate: day, estimatedMinutes: 40 }], ['todo', { title: 'B' }],
    ['todo', { title: 'Late', dueDate: '2026-11-08' }], ['todo', { title: 'Done', done: true }]]);
  const dates = { from: day, to: day };
  const preview = () => call('preview_schedule', dates);
  assert.equal((await call('list_todos', {})).todos.length, 3);
  assert.equal((await call('list_schedule', dates)).blocks[0].title, 'Class');
  await call('preview_schedule', { ...dates, to: '2027-01-01' }, true);
  const p = await preview();
  assert.deepEqual(p.items.map(i => [i.start, i.end]), [['09:25','10:05'],['10:05','10:35']]);
  assert.equal(p.skipped[0].title, 'Late');
  assert.equal(snapshot().schedules.length, 0);
  assert.equal((await call('apply_schedule', { planId: p.planId })).applied, false);
  assert.equal(snapshot().schedules.length, 0);
  const stale = await preview();
  add([['todo', { title: 'Routine', todoType: 'routine' }]]);
  control.approve = true;
  await call('apply_schedule', { planId: stale.planId }, true);
  assert.equal(control.prompts, 1);
  const { planId } = await preview();
  assert.equal((await call('apply_schedule', { planId })).count, 2);
  await call('apply_schedule', { planId }, true);
  assert.equal((await call('list_schedule', dates)).blocks.length, 3);
  assert.equal((await preview()).items.length, 0);
});

test('explicit placements append five exact blocks in one revision or fail as a batch', async t => {
  const { run, add, call, snapshot, control } = await setup(t);
  const date = '2026-11-12';
  const ids = Array.from({ length: 7 }, () => randomUUID());
  const create = (entityType, after, entityId = randomUUID()) => ({ entityType, after, entityId, op: 'create' });
  const block = (startTime, endTime) => ({ startTime, endTime, startPeriod: 1, endPeriod: 1 });
  const changes = ids.map((id, i) => create('todo', { title: 'Synthetic ' + i,
    dueDate: i < 5 ? '2026-11-15' : null, todoType: i === 6 ? 'routine' : 'normal' }, id));
  for (const [i, count] of [8,2,3,4].entries()) {
    for (let j = 0; j < count; j++) changes.push(create('schedule', {
      todoId: ids[i], date: '2026-11-0' + (i+1), done: j < count-1, failed: j === count-1,
      ...block(String(10+j)+':00', String(11+j)+':00'),
    }));
  }
  changes.push(create('schedule', { todoId: ids[4], date, ...block('08:30','09:30') }));
  for (const [name, a, b] of [['Morning','09:45','12:10'],['Afternoon','15:55','18:20']]) {
    changes.push(create('course', { name, day: 3, startWeek: 1, endWeek: 2, ...block(a,b) }));
  }
  run('mutate', { semesterId: snapshot().semester.id, expectedRevision: snapshot().revision,
    idempotencyKey: randomUUID(), changes });
  const at = (i, start, end) => ({ todoId: ids[i], date, start, end });
  const items = [at(0,'14:00','15:00'), at(0,'19:00','20:00'), at(1,'20:00','21:00'),
    at(2,'21:30','22:30'), at(3,'22:30','23:00')];
  const preview = (batch = items, error = false) => call('preview_schedule_items', { items: batch }, error);
  const apply = (planId, error = false) => call('apply_schedule', { planId }, error);
  const before = snapshot();
  const auto = await call('preview_schedule', { from: date, to: date, todoIds: ids.slice(0,4) });
  assert.equal(auto.planId, undefined);
  assert.ok(auto.skipped.every(s => s.reason === '已有日程'));
  for (const [invalid, reason] of [
    [at(0,'10:00','11:00'), /Morning/], [at(1,'09:00','09:31'), /Synthetic 4/],
    [at(0,'14:59','15:30'), /冲突/], [at(1,'23:00','22:00'), /结束时间/],
    [at(5,'21:00','21:30'), /截止日期/], [at(6,'21:00','21:30'), /普通待办/],
    [{ ...items[1], date: '2026-11-16' }, /截止/], [{ ...items[1], date: '2026-11-08' }, /当前时间/],
    [{ ...items[1], todoId: randomUUID() }, /找不到/],
  ]) assert.match(await preview([items[0], invalid], true), reason);
  for (const batch of [[], Array(21).fill(items[0]), [at(0,'14:60','15:00')]]) await preview(batch, true);
  const declined = await preview();
  assert.deepEqual(await apply(declined.planId), { applied: false });
  await apply(declined.planId, true);
  control.approve = true;
  const expired = await preview();
  control.now.setMinutes(6);
  await apply(expired.planId, true);
  assert.deepEqual(snapshot(), before);
  const stale = await preview();
  add([['todo', { title: 'Revision change' }]]);
  const base = snapshot();
  await apply(stale.planId, true);
  assert.deepEqual(snapshot(), base);
  const p = await preview();
  const times = rows => rows.map(({todoId,date,start,end}) => ({todoId,date,start,end}));
  assert.deepEqual(times(p.items), items);
  assert.deepEqual(snapshot(), base);
  const receipt=await apply(p.planId);
  assert.equal(receipt.applied,true);
  assert.equal(receipt.count,5);
  assert.equal(receipt.revision,base.revision+1);
  assert.equal(receipt.changes.length,5);
  assert.ok(receipt.executionId);
  assert.equal(control.prompts, 2);
  assert.deepEqual(times(control.reviewed), items);
  await apply(p.planId, true);
  await preview(items, true);
  const after = snapshot();
  assert.deepEqual(after.courses, before.courses);
  assert.deepEqual(after.todos, base.todos);
  for (const s of before.schedules) assert.deepEqual(after.schedules.find(x => x.id === s.id), s);
  const { blocks } = await call('list_schedule', { from: date, to: date });
  assert.deepEqual(blocks.map(b => b.start), ['08:30','09:45','14:00','15:55','19:00','20:00','21:30','22:30']);
  assert.deepEqual(times(blocks.filter(b => ids.slice(0,4).includes(b.todoId))), items);
  const { todos } = await call('list_todos', {});
  assert.deepEqual(ids.slice(0,5).map(id => todos.find(t => t.id === id).totalSchedules), [10,3,4,5,1]);
});

test('MCP reschedule exposes workload, distinguishes move and retry, and rechecks after confirmation',async t=>{
  const {day,call,add,control,snapshot}=await setup(t);
  const date='2026-11-10';
  add([['todo',{title:'Reading',dueDate:date,estimatedMinutes:150,progressPercent:25}]]);
  const todoId=snapshot().todos[0].id;
  const segment=(startTime,endTime)=>({todoId,startTime,endTime,startPeriod:1,endPeriod:1,date:day});
  add([['schedule',{...segment('06:00','07:00'),actualSeconds:1200,failed:true}],
    ['schedule',segment('13:00','14:00')]]);
  const [task]=(await call('list_todos',{})).todos;
  assert.deepEqual([task.progressPercent,task.actualSeconds,task.remainingMinutes,task.plannedMinutes,task.unplannedMinutes],
    [25,1200,130,60,70]);
  const list=async d=>(await call('list_schedule',{from:d,to:d})).blocks;
  const [failed,planned]=await list(day);
  const request={scheduleIds:[failed.scheduleId,planned.scheduleId],from:date,to:date,
    blocked:[{date,start:'09:00',end:'10:00'}]};
  const preview=()=>call('preview_reschedule',request);
  const apply=(planId,error=false)=>call('apply_schedule',{planId},error);
  const before=snapshot();
  const p=await preview();
  assert.deepEqual(p.items.map(i=>[i.action,i.start,i.end]),[['move','10:00','11:00'],['retry','11:00','11:40']]);
  assert.equal((await apply(p.planId)).applied,false);
  assert.deepEqual(snapshot(),before);
  control.approve=true;
  const stale=await preview();
  control.duringReview=()=>add([['todo',{title:'changed'}]]);
  await apply(stale.planId,true);
  assert.deepEqual(snapshot().schedules,before.schedules);
  control.duringReview=null;
  const current=await preview();
  const receipt=await apply(current.planId);
  assert.equal(receipt.count,2);
  assert.deepEqual(await list(day),[failed]);
  const [moved,retry]=await list(date);
  assert.equal(moved.scheduleId,planned.scheduleId);
  assert.equal(retry.retryOf,failed.scheduleId);
  assert.equal(retry.actualSeconds,0);
  await apply(current.planId,true);
  await call('preview_reschedule',request,true);
  const undo=await call('preview_undo',{executionId:receipt.executionId});
  assert.deepEqual(undo.items.map(i=>i.op).sort(),['delete','update']);
  await call('apply_undo',{planId:undo.planId});
  assert.deepEqual(await list(day),[failed,planned]);
  assert.deepEqual(await list(date),[]);
});

test('MCP reads steps and constraints, refuses blocked dependencies and commits a complete split preview',async t=>{
  const {run,add,call,snapshot,day,control}=await setup(t);
  const s=snapshot().semester;
  const preferences={start:'10:00',end:'13:00',breakStart:'11:00',breakEnd:'12:00',buffer:5,reserve:15};
  run('semesters.updateSettings',{semesterId:s.id,expectedVersion:s.version,patch:{preferences}});
  add([['todo',{title:'Prepare',progressPercent:0}]]);
  const parent=snapshot().todos[0];
  add([['todo',{title:'Read',steps:[{title:'Review',done:false}],dependsOn:[parent.id],
    splittable:true,chunkMinutes:45,dueDate:day,estimatedMinutes:90}]]);
  const listing=await call('list_todos',{});
  assert.deepEqual(listing.preferences,preferences);
  const task=listing.todos.find(t=>t.title==='Read');
  assert.deepEqual(task.blockedBy,['Prepare']);
  assert.equal(task.steps[0].title,'Review');
  const args={from:day,to:day,todoIds:[task.id]};
  assert.match((await call('preview_schedule',args)).skipped[0].reason,/等待完成/);
  await call('preview_schedule_items',{items:[{todoId:task.id,date:day,start:'10:00',end:'10:45'}]},true);
  run('mutate',{semesterId:s.id,expectedRevision:snapshot().revision,idempotencyKey:randomUUID(),
    changes:[{entityType:'todo',entityId:parent.id,baseVersion:parent.version,op:'update',after:{done:true}}]});
  const plan=await call('preview_schedule',args);
  assert.deepEqual(plan.items.map(i=>[i.start,i.end]),[['10:00','10:45'],['12:00','12:45']]);
  assert.equal(snapshot().schedules.length,0);
  control.approve=true;
  assert.equal((await call('apply_schedule',{planId:plan.planId})).count,2);
  assert.equal((await call('preview_schedule',args)).items.length,0);
});

const createTodo=fields=>({op:'create',fields});
const updateTodo=(t,fields)=>({op:'update',todoId:t.id,version:t.version,fields});

test('MCP todo batches support progress, editing, completion, review, receipts and persistent undo',async t=>{
  const {call,control,day,reopen,snapshot}=await setup(t);
  const list=async()=> (await call('list_todos',{includeDone:true})).todos;
  const items=[createTodo({title:'Prepare',estimatedMinutes:90,category:'research',dueDate:day,
    steps:[{title:'Inspect',done:false}]}),createTodo({title:'Follow',todoType:'undated'})];
  const before=snapshot();
  const preview=()=>call('preview_todos',{items});
  const declined=await preview();
  assert.deepEqual(snapshot(),before);
  await call('apply_schedule',{planId:declined.planId},true);
  assert.deepEqual(await call('apply_todos',{planId:declined.planId}),{applied:false});
  assert.equal(control.options.defaultId,0);
  assert.match(control.options.detail,/科研实验/);
  assert.match(control.options.detail,/Inspect/);
  assert.deepEqual(snapshot(),before);
  await call('apply_todos',{planId:declined.planId},true);
  control.approve=true;
  const p=await preview();
  const first=await call('apply_todos',{planId:p.planId});
  assert.equal(first.count,2);
  assert.equal(first.revision,before.revision+1);
  const [a,b]=['Prepare','Follow'].map(name=>snapshot().todos.find(t=>t.title===name));
  assert.ok(p.items.some(i=>i.entityId===a.id));
  assert.equal(a.progressPercent,0);
  const patch={items:[updateTodo(a,{progressPercent:65,steps:[{title:'Inspect',done:true}]}),
    updateTodo(b,{title:'Submit',dependsOn:[a.id]})]};
  const edit=await call('preview_todos',patch);
  assert.equal(edit.items.find(i=>i.entityId===a.id).before.progressPercent,0);
  const receipt=await call('apply_todos',{planId:edit.planId});
  assert.match(control.options.detail,/0% → 65%/);
  await call('preview_todos',patch,true);
  const after=await list();
  const current=after.find(t=>t.id===a.id);
  assert.equal(current.version,a.version+1);
  assert.equal(current.steps[0].done,true);
  assert.deepEqual(after.find(t=>t.id===b.id).blockedBy,['Prepare']);
  const done=await call('preview_todos',{items:[updateTodo(current,{done:true})]});
  const completed=await call('apply_todos',{planId:done.planId});
  const pending=(await call('list_todos',{})).todos;
  assert.equal(pending.length,1);
  assert.deepEqual(pending[0].blockedBy,[]);
  reopen();
  const history=async planId=>(await call('list_mcp_batches',{planId})).batches[0];
  assert.equal((await history(done.planId)).executionId,completed.executionId);
  assert.equal((await call('list_mcp_batches',{limit:1})).batches[0].status,'applied');
  await call('preview_undo',{executionId:receipt.executionId},true);
  const undo=await call('preview_undo',{executionId:completed.executionId});
  assert.equal(undo.items[0].after.progressPercent,65);
  const reversed=await call('apply_undo',{planId:undo.planId});
  assert.equal(reversed.status,'undone');
  assert.equal((await list()).find(t=>t.id===a.id).progressPercent,65);
  assert.equal((await history(done.planId)).status,'undone');
  assert.equal((await history(undo.planId)).executionId,completed.executionId);
  await call('apply_undo',{planId:undo.planId},true);
  await call('preview_undo',{executionId:completed.executionId},true);
});

test('todo edits cannot change schedules, bypass versions, inject extra fields or apply stale previews',async t=>{
  const {add,call,control,day,snapshot}=await setup(t);
  add([['todo',{title:'Legacy',dueDate:day}],['todo',{title:'Routine',todoType:'routine'}]]);
  const a=snapshot().todos.find(t=>t.title==='Legacy'),b=snapshot().todos.find(t=>t.id!==a.id);
  add([['schedule',{todoId:a.id,date:day,startPeriod:1,endPeriod:1}]]);
  const before=snapshot();
  const change=updateTodo(a,{done:true});
  for (const bad of [
    updateTodo(b,{done:true}),updateTodo(b,{title:''}),updateTodo(b,{order:99}),updateTodo(b,{dependsOn:[b.id]}),
    createTodo({title:'Y',dependsOn:[randomUUID()]}),createTodo({title:'Y',progressPercent:101}),
    createTodo({title:'Y',done:false,progressPercent:30}),change,
  ]) await call('preview_todos',{items:[change,bad]},true);
  assert.deepEqual(snapshot(),before);
  const preview=()=>call('preview_todos',{items:[change]});
  const expired=await preview();
  control.now.setMinutes(6);
  control.approve=true;
  await call('apply_todos',{planId:expired.planId},true);
  assert.equal(control.prompts,0);
  const stale=await preview();
  control.duringReview=()=>add([['todo',{title:'Concurrent'}]]);
  await call('apply_todos',{planId:stale.planId},true);
  control.duringReview=null;
  assert.equal(snapshot().todos.find(t=>t.id===a.id).done,false);
  const p=await preview();
  await call('apply_todos',{planId:p.planId});
  assert.equal(snapshot().todos.find(t=>t.id===a.id).progressPercent,100);
  assert.deepEqual(snapshot().schedules,before.schedules);
});

test('free slots honor available hours, exceptions, lunch, course buffer and day reserve',async t=>{
  const {day,add,run,call,snapshot}=await setup(t);
  const s=snapshot().semester;
  const preferences={start:'09:00',end:'15:00',buffer:10,reserve:20,breakStart:'12:00',breakEnd:'13:00'};
  run('semesters.updateSettings',{semesterId:s.id,expectedVersion:s.version,patch:{preferences,
    holidays:[{start:'2026-11-10',end:'2026-11-10'}]}});
  add([['course',{day:0,name:'Private',startPeriod:1,endPeriod:1,startTime:'09:10',endTime:'10:00',startWeek:1,endWeek:1}]]);
  const before=snapshot();
  const args={from:day,to:'2026-11-10',blocked:[{date:day,start:'11:00',end:'11:50'}],minMinutes:30};
  const result=await call('list_free_slots',args);
  assert.deepEqual(result.slots.map(s=>[s.start,s.end]),[['10:10','11:00'],['13:00','14:40']]);
  assert.equal(result.totalMinutes,150);
  assert.deepEqual(result.preferences,preferences);
  assert.ok(!JSON.stringify(result).includes('Private'));
  await call('list_free_slots',{...args,to:'2027-11-10'},true);
  assert.deepEqual(snapshot(),before);
});

test('only MCP-origin batches in the active semester are reversible and undo is atomic',async t=>{
  const {day,add,run,call,snapshot,control}=await setup(t);
  const manual=add([['todo',{title:'Manual',dueDate:day}]]);
  const {id}=snapshot().semester;
  const task=snapshot().todos[0];
  const local=run('mutate',{semesterId:id,expectedRevision:snapshot().revision,idempotencyKey:'mcp-'+randomUUID(),
    changes:[{entityType:'todo',entityId:task.id,op:'update',baseVersion:task.version,after:{important:true}}]});
  for(const {executionId} of [manual,local]) await call('preview_undo',{executionId},true);
  assert.deepEqual((await call('list_mcp_batches',{})).batches,[]);
  control.approve=true;
  async function schedule(){
    const p=await call('preview_schedule_items',{items:['10','11'].map(h=>({date:day,start:h+':00',end:h+':30',todoId:task.id}))});
    return call('apply_schedule',{planId:p.planId});
  }
  const {executionId}=await schedule();
  const undo=()=>call('preview_undo',{executionId});
  const declined=await undo();
  control.approve=false;
  assert.deepEqual(await call('apply_undo',{planId:declined.planId}),{applied:false});
  assert.equal(snapshot().schedules.length,2);
  control.approve=true;
  const stale=await undo();
  run('semesters.create',{name:'Other'});
  assert.deepEqual((await call('list_mcp_batches',{})).batches,[]);
  await call('preview_undo',{executionId},true);
  await call('apply_undo',{planId:stale.planId},true);
  run('semesters.switch',{semesterId:id});
  const p=await undo();
  assert.ok(p.items.every(i=>i.op==='delete'));
  const result=await call('apply_undo',{planId:p.planId});
  assert.equal(result.count,2);
  assert.equal(snapshot().schedules.length,0);
  const next=await schedule();
  const preview=await call('preview_undo',{executionId:next.executionId});
  const first=snapshot().schedules[0];
  control.duringReview=()=>run('mutate',{semesterId:id,expectedRevision:snapshot().revision,idempotencyKey:randomUUID(),
    changes:[{entityType:'schedule',entityId:first.id,op:'update',baseVersion:first.version,after:{locked:true}}]});
  await call('apply_undo',{planId:preview.planId},true);
  await call('preview_undo',{executionId:next.executionId},true);
  assert.equal(snapshot().schedules.length,2);
});

test('undo cannot cascade to a later manual booking or silently remove other new todos',async t=>{
  const {day,call,add,snapshot,control}=await setup(t);
  control.approve=true;
  const p=await call('preview_todos',{items:[createTodo({title:'Plan'}),createTodo({title:'Read'})]});
  const batch=await call('apply_todos',{planId:p.planId});
  add([['schedule',{todoId:batch.changes[0].entityId,date:day,startPeriod:2,endPeriod:2}]]);
  const before=snapshot();
  await call('preview_undo',{executionId:batch.executionId},true);
  assert.deepEqual(snapshot(),before);
  assert.equal(control.prompts,1);
});
