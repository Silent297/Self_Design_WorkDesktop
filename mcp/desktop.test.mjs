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
    await app.firstWindow({ timeout: 20000 });
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: [server], env: { P3_USER_DATA: dir } }));
    assert.equal((await client.listTools()).tools.length, 4);
    const r = await client.callTool({ name: 'list_todos', arguments: {} });
    assert.equal(JSON.parse(r.content[0].text).semester, 'Synthetic MCP');
  } finally {
    await client.close();
    await app.close();
  }
  assert.ok(!fs.existsSync(session));
});
