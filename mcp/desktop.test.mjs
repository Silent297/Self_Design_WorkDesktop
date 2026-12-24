import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepare } from '../scripts/p3/runtime.cjs';
import { _electron } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createDesktopTime } from '../src/main/time/desktop.cjs';

test('Electron with isolated userData accepts MCP and removes the session on exit', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  fs.mkdirSync(path.join(root, '_work'), { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, '_work', 'mcp-electron-'));
  const session = path.join(dir, 'mcp-session.json');
  const time = createDesktopTime(path.join(dir, 'time-workbench.sqlite'));
  assert.ok(time.call('semesters.create', { name: 'Synthetic MCP' }).ok);
  const { state } = time.call('snapshot', { today: '2030-01-01', sortBy: 'priority' }).data;
  const todoId = crypto.randomUUID();
  assert.ok(time.call('mutate', { semesterId: state.semester.id, expectedRevision: state.revision,
    idempotencyKey: crypto.randomUUID(), changes: [
      { op: 'create', entityType: 'todo', entityId: todoId, after: { title: 'Synthetic', dueDate: '2099-01-01' } },
      { op: 'create', entityType: 'schedule', entityId: crypto.randomUUID(),
        after: { todoId, date: '2026-01-01', startPeriod: 1, endPeriod: 1 } },
    ] }).ok);
  time.close();
  const env = { ...process.env, P3_USER_DATA: dir };
  delete env.WORKDESKTOP_MCP;
  delete env.ELECTRON_RUN_AS_NODE;
  const packaged = process.env.WORKDESKTOP_TEST_EXE;
  const runtime = packaged ? { executablePath: packaged } : prepare();
  const server = packaged ? path.join(path.dirname(packaged), 'resources/mcp/server.mjs') : path.join(root, 'mcp/server.mjs');
  const app = await _electron.launch({ executablePath: runtime.executablePath,
    args: [...(packaged ? [] : [runtime.application]), '--workdesktop-mcp'], env, timeout: 30000 });
  const client = new Client({ name: 'desktop-test', version: '1' });
  try {
    const page=await app.firstWindow({ timeout: 20000 });
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: [server], env: { P3_USER_DATA: dir } }));
    const {tools}=await client.listTools();
    assert.equal(tools.length,12);
    assert.deepEqual(tools.filter(t=>!t.annotations.readOnlyHint).map(t=>t.name).sort(),
      ['apply_schedule','apply_todos','apply_undo']);
    assert.ok(tools.find(t=>t.name==='apply_undo').annotations.destructiveHint);
    const r = await client.callTool({ name: 'list_todos', arguments: {} });
    assert.equal(JSON.parse(r.content[0].text).semester, 'Synthetic MCP');
    const items = ['14:00','19:00'].map(start => ({ todoId, date: '2099-01-01', start, end: start.slice(0,3)+'30' }));
    const preview = await client.callTool({ name: 'preview_schedule_items', arguments: { items } });
    assert.ok(!preview.isError, preview.content[0].text);
    const plan = JSON.parse(preview.content[0].text);
    assert.ok(plan.planId);
    assert.deepEqual(plan.items.map(({start,end}) => [start,end]), [['14:00','14:30'],['19:00','19:30']]);
    // Isolated profile only. Capture the native dialog options and simulate responses.
    await app.evaluate(({dialog})=>{
      globalThis.testPrompts=[];
      dialog.showMessageBox=async (_win,options)=>{
        globalThis.testPrompts.push(options);
        return {response:globalThis.testPrompts.length===1?0:1};
      };
    });
    await page.locator('#home [data-action="preset"][data-id="time"]').click();
    const call=async(name,args)=>{
      const out=await client.callTool({name,arguments:args});
      assert.ok(!out.isError,out.content[0].text);
      return JSON.parse(out.content[0].text);
    };
    const draft=()=>call('preview_todos',{items:[{op:'create',fields:{title:'实验报告复核',progressPercent:35}}]});
    const submit=async()=>call('apply_todos',{planId:(await draft()).planId});
    assert.deepEqual(await submit(),{applied:false});
    const row=page.locator('.todo-row').filter({hasText:'实验报告复核'});
    assert.equal(await row.count(),0);
    const created=await submit();
    await row.waitFor({timeout:6000});
    assert.match(await row.innerText(),/35%/);
    const undo=await call('preview_undo',{executionId:created.executionId});
    await call('apply_undo',{planId:undo.planId});
    await row.waitFor({state:'detached',timeout:6000});
    const prompts=await app.evaluate(()=>globalThis.testPrompts);
    assert.equal(prompts.length,3);
    assert.ok(prompts.every(p=>p.cancelId===0 && p.defaultId===0 && p.buttons[0]==='取消'));
    assert.match(prompts[1].detail,/实验报告复核.*\n.*35%/);
    assert.match(prompts[2].detail,/删除待办/);
  } finally {
    await client.close();
    await app.close();
  }
  assert.ok(!fs.existsSync(session));
});
