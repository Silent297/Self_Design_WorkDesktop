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
  const time = createDesktopTime(path.join(dir, 'test.sqlite'));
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
  const bridge = startBridge(dir, () => time, items => {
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
  assert.equal((await client.listTools()).tools.length, 6);
  async function call(name, args, error = false) {
    const r = await client.callTool({ name, arguments: args });
    assert.equal(Boolean(r.isError), error, r.content[0].text);
    return error ? r.content[0].text : JSON.parse(r.content[0].text);
  }
  return { run, add, call, day, snapshot, control };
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
  assert.deepEqual(await apply(p.planId), { applied: true, count: 5, revision: base.revision+1 });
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
  assert.equal((await apply(current.planId)).count,2);
  assert.deepEqual(await list(day),[failed]);
  const [moved,retry]=await list(date);
  assert.equal(moved.scheduleId,planned.scheduleId);
  assert.equal(retry.retryOf,failed.scheduleId);
  assert.equal(retry.actualSeconds,0);
  await apply(current.planId,true);
  await call('preview_reschedule',request,true);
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
