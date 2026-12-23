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

test('MCP stdio → desktop time service → confirmed batch', async t => {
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
  add([['course', { name: 'Class', day: 0, startWeek: 1, endWeek: 3, startPeriod: 1, endPeriod: 2 }],
    ['todo', { title: 'A', dueDate: day, estimatedMinutes: 40 }], ['todo', { title: 'B' }],
    ['todo', { title: 'Late', dueDate: '2026-11-08' }], ['todo', { title: 'Done', done: true }]]);
  let approve = false, prompts = 0;
  const bridge = startBridge(dir, () => time, () => { prompts++; return approve; }, () => new Date(2026,10,9,8));
  const client = new Client({ name: 'synthetic', version: '1' });
  t.after(async () => { await client.close(); bridge.close(); time.close(); });
  await once(bridge.server, 'listening');
  assert.equal((await fetch('http://127.0.0.1:' + bridge.server.address().port, { method: 'POST' })).status, 403);
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [fileURLToPath(new URL('./server.mjs', import.meta.url))], env: { P3_USER_DATA: dir } }));
  assert.equal((await client.listTools()).tools.length, 4);
  async function call(name, args, error = false) {
    const r = await client.callTool({ name, arguments: args });
    assert.equal(Boolean(r.isError), error, r.content[0].text);
    return error ? r.content[0].text : JSON.parse(r.content[0].text);
  }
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
  approve = true;
  await call('apply_schedule', { planId: stale.planId }, true);
  assert.equal(prompts, 1);
  const { planId } = await preview();
  assert.equal((await call('apply_schedule', { planId })).count, 2);
  await call('apply_schedule', { planId }, true);
  assert.equal((await call('list_schedule', dates)).blocks.length, 3);
  assert.equal((await preview()).items.length, 0);
});
