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
  time.close();
  const env = { ...process.env, WORKDESKTOP_MCP: '1', P3_USER_DATA: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const runtime = prepare();
  const app = await _electron.launch({ executablePath: runtime.executablePath,
    args: [runtime.application], env, timeout: 30000 });
  const client = new Client({ name: 'desktop-test', version: '1' });
  try {
    await app.firstWindow({ timeout: 20000 });
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: [path.join(root, 'mcp/server.mjs')], env: { P3_USER_DATA: dir } }));
    const r = await client.callTool({ name: 'list_todos', arguments: {} });
    assert.equal(JSON.parse(r.content[0].text).semester, 'Synthetic MCP');
  } finally {
    await client.close();
    await app.close();
  }
  assert.ok(!fs.existsSync(session));
});
