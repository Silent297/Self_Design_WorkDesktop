const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: wait } = require('node:timers/promises');
const { _electron } = require('playwright');
const { prepare } = require('../p3/runtime.cjs');
const { addDays } = require('../../src/main/time/rules.cjs');
const { localDate } = require('../../src/shared/calendar-clock.cjs');

const root = path.resolve('_work/p5', 'standalone-' + randomUUID().slice(0, 8));
const fixtureTitle = '待办读取验证标记';
const archivedTitle = '回收站待办验证标记';
const fakeKey = 'standalone-fixture-key';
const proposed = '验证待批准的待办';
const packaged = process.argv[2] ? path.resolve(process.argv[2]) : null;
const checks = [];
let requests = 0, slowStarted = false;
let toolRead = false, proposalSent = false, denied = false, authorized = false, recall = false;

async function respond(req, res) {
  requests++;
  assert.equal(req.url, '/v1/chat/completions');
  assert.equal(req.headers.authorization, 'Bearer ' + fakeKey);
  let body = '';
  for await (const part of req) body += part;
  const { messages, tools } = JSON.parse(body);
  const users = messages.filter(message => message.role === 'user');
  const last = users.at(-1).content;
  const tool = messages.at(-1).role === 'tool' ? messages.at(-1) : null;
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const emit = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
    id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture-model',
    choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n');
  if ((last.includes('待办') || last === '[proposal]') && !tool) {
    const name = last === '[proposal]' ? 'time_propose_changes' : 'time_read_todos';
    assert.ok(tools.some(item => item.function.name === name));
    const args = name === 'time_read_todos' ? '{}' : JSON.stringify({ changes: [{
      entityType: 'todo', op: 'create', after: { title: proposed },
    }] });
    emit({ role: 'assistant', tool_calls: [{ index: 0, id: 'fixture-call', type: 'function',
      function: { name, arguments: args.slice(0, 1) } }] });
    emit({ tool_calls: [{ index: 0, function: { arguments: args.slice(1) } }] });
    emit({}, 'tool_calls');
  } else {
    let reply = '准备完成 📘';
    if (tool) {
      const content = JSON.stringify(tool.content);
      assert.equal(tool.tool_call_id, 'fixture-call');
      if (last === '[proposal]') {
        proposalSent = content.includes('pending');
        reply = proposalSent ? '提案待批准' : '提案结果缺失';
      } else if (last.startsWith('未授权')) {
        denied = content.includes('PERMISSION_DENIED');
        reply = denied ? '待办读取未获授权' : '未授权工具返回异常';
      } else {
        toolRead = content.includes(fixtureTitle);
        assert.equal(content.includes(archivedTitle), false, 'The archived todo reached the model');
        reply = toolRead ? '你有一项待办：' + fixtureTitle : '待办结果缺失';
      }
    } else if (last === '[recall]') {
      recall = users.some(message => String(message.content).includes('这周有哪些待办'));
      reply = recall ? '已恢复前一轮' : '未恢复历史';
    } else if (last === '[slow]') {
      slowStarted = true;
      await wait(1500);
      if (res.destroyed) return;
    }
    emit({ role: 'assistant', content: reply.slice(0, 2) });
    await wait(100);
    if (res.destroyed) return;
    emit({ content: reply.slice(2) });
    emit({}, 'stop');
  }
  res.end('data: [DONE]\n\n');
}

async function main() {
  fs.mkdirSync(root, { recursive: true });
  let failure;
  const server = http.createServer((req, res) => {
    respond(req, res).catch(error => { failure = error; res.destroy(); });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const runtime = packaged ? null : prepare();
  const profile = path.join(root, 'profile');
  const vacantDshHome = path.join(root, 'empty-dsh');
  const env = { ...process.env, P3_USER_DATA: profile, DSH_HOME: vacantDshHome };
  delete env.ELECTRON_RUN_AS_NODE;
  let app, page;
  const realStatus = () => page.evaluate(() => window.workbench.realAgent('status'));
  const today = localDate(new Date());
  const snapshot = () => page.evaluate(today => window.workbench.time('snapshot', { today, sortBy: 'priority' }), today);
  async function open() {
    app = await _electron.launch({ executablePath: packaged ?? runtime.executablePath,
      args: packaged ? [] : [runtime.application], env, timeout: 20000 });
    page = await app.firstWindow();
    page.setDefaultTimeout(12000);
    await page.waitForFunction(() => !document.querySelector('#app').inert);
    const preset = page.locator('#home [data-action="preset"][data-id="agent"]:visible');
    const opener = page.locator('nav [data-action="open"][data-id="agent"]:visible');
    const view = page.locator('[data-agent-view="real"]:visible');
    await preset.or(opener).or(view).first().waitFor();
    if (!(await view.isVisible())) {
      if (await preset.isVisible()) await preset.click();
      else await opener.click();
    }
    await view.waitFor();
    assert.equal(await page.locator('[data-agent-mode="gateway"]').count(), 0);
  }
  async function awaitRun(outcome) {
    const until = Date.now() + 12000;
    let current;
    do {
      if (failure) throw failure;
      current = (await realStatus()).data.conversation;
      if (current?.run === outcome) return current;
      await wait(40);
    } while (Date.now() < until);
    throw new Error(`Expected ${outcome}, observed ${current?.run} (${current?.error ?? 'no error'}), requests ${requests}`);
  }
  async function send(text) {
    const view = page.locator('[data-agent-view="real"]');
    const previous = (await realStatus()).data.conversation.requestId;
    await view.getByLabel('模型消息').fill(text);
    await view.locator('[data-owned="send"]').click();
    const until = Date.now() + 6000;
    while ((await realStatus()).data.conversation.requestId === previous) {
      if (Date.now() > until) throw new Error('Renderer did not submit input');
      await wait(25);
    }
    return (await awaitRun('completed')).messages.at(-1).text;
  }
  try {
    await open();
    assert.equal(await page.evaluate(() => typeof window.workbench.dshRuntime), 'undefined');
    const { ok } = await page.evaluate(async config => window.workbench.modelConfig('configure', config), {
      baseURL: 'http://127.0.0.1:' + server.address().port + '/v1', model: 'fixture-model', apiKey: fakeKey,
      contextWindow: 32768, maxTokens: 1024,
    });
    assert.equal(ok, true);
    const setup = await page.evaluate(async ({ title, archivedTitle, today }) => {
      await window.workbench.time('semesters.create', { name: '独立 Agent 合成学期', firstWeekMonday: '2026-11-30', totalWeeks: 16 });
      const state = (await window.workbench.time('snapshot', { today, sortBy: 'priority' })).data.state;
      return window.workbench.time('mutate', { semesterId: state.semester.id, expectedRevision: state.revision,
        idempotencyKey: crypto.randomUUID(), changes: [{ entityType: 'todo', op: 'create', after: { title } },
          { entityType: 'todo', op: 'create', after: { title: archivedTitle, done: true } }] });
    }, { title: fixtureTitle, archivedTitle, today });
    assert.equal(setup.ok, true);
    const completionDay = addDays(today, -8);
    const db = new DatabaseSync(path.join(profile, 'time-workbench.sqlite'), { timeout: 1000 });
    try {
      const result = db.prepare('UPDATE todos SET completion_since=?, completion_date=? WHERE title=? AND done=1')
        .run(completionDay, completionDay, archivedTitle);
      assert.equal(result.changes, 1);
    } finally { db.close(); }
    assert.ok((await snapshot()).data.todoTrash.some(todo => todo.title === archivedTitle));

    const connect = () => page.evaluate(() => window.workbench.realAgent('connect', { mode: 'real-chat' }));
    assert.equal((await connect()).ok, true);
    assert.equal(await send('未授权时看看待办'), '待办读取未获授权');
    await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
    assert.equal((await page.evaluate(() => window.workbench.businessTools('authorize', { mode: 'real-chat' }))).ok, true);
    authorized = true;
    assert.equal(await send('这周有哪些待办'), '你有一项待办：' + fixtureTitle);
    assert.ok(denied && authorized && toolRead);
    checks.push('Electron model chat, segmented tool arguments, default denial and authorized todo read excluding the recycle bin');

    const beforeProposal = (await snapshot()).data.state.revision;
    assert.equal(await send('[proposal]'), '提案待批准');
    assert.ok(proposalSent);
    const afterProposal = (await snapshot()).data.state;
    assert.equal(afterProposal.revision, beforeProposal);
    assert.equal(afterProposal.todos.some(todo => todo.title === proposed), false);
    checks.push('proposal is pending and leaves business records intact');

    const id = randomUUID();
    async function enqueue(text) {
      return page.evaluate(input => window.workbench.realAgent('send', input), { requestId: id, text });
    }
    assert.equal((await enqueue('[slow]')).ok, true);
    const deadline = Date.now() + 6000;
    while (!slowStarted && !failure && Date.now() < deadline) await wait(25);
    assert.ok(slowStarted);
    const beforeRetry = requests;
    assert.equal((await enqueue('[slow]')).ok, true);
    assert.equal(requests, beforeRetry);
    assert.equal((await enqueue('[different]')).error.code, 'REQUEST_MISMATCH');
    assert.equal((await page.evaluate(() => window.workbench.realAgent('cancel'))).ok, true);
    await awaitRun('aborted');
    checks.push('same request is admitted once, mismatch is rejected, cancellation works before first token');

    const before = (await realStatus()).data.selectedSessionId;
    await app.close();
    await open();
    assert.equal((await connect()).ok, true);
    const state = (await realStatus()).data;
    assert.equal(state.selectedSessionId, before);
    assert.equal(state.conversation.messages.filter(message => message.text === '[slow]').length, 1);
    assert.ok(state.conversation.messages.some(message => message.text.includes(fixtureTitle)));
    assert.equal(await send('[recall]'), '已恢复前一轮');
    assert.ok(recall);
    assert.equal(fs.existsSync(vacantDshHome), false);
    if (failure) throw failure;
    checks.push('process restart restores history and model context from app-owned SQLite');

    slowStarted = false;
    const interrupted = await page.evaluate(() => window.workbench.realAgent('send', { requestId: crypto.randomUUID(), text: '[slow]' }));
    assert.equal(interrupted.ok, true);
    const stoppingAt = Date.now() + 6000;
    while (!slowStarted && Date.now() < stoppingAt) await wait(25);
    assert.ok(slowStarted);
    const beforeCrash = requests;
    const workerStopped = await app.evaluate(({ app }) => {
      const workers = app.getAppMetrics().filter(metric => metric.type === 'Utility' && metric.name === 'WorkDesktop Agent');
      if (workers.length !== 1) return false;
      return process.kill(workers[0].pid);
    });
    assert.equal(workerStopped, true, 'Identify and stop only the isolated Agent utility process');
    const reconnectAt = Date.now() + 5000;
    while ((await realStatus()).data.phase !== 'disconnected' && Date.now() < reconnectAt) await wait(25);
    assert.equal((await connect()).ok, true);
    const recovered = (await realStatus()).data;
    assert.equal(recovered.recovery.interruptedTurns, 1);
    assert.equal(recovered.conversation.canSend, true);
    assert.equal(requests, beforeCrash);
    checks.push('worker crash marks the admitted turn interrupted without resending or blocking the next turn');
  } finally {
    try { if (app) await app.close(); }
    finally { server.closeAllConnections(); server.close(); }
  }
  const summary = path.join(root, 'summary.json');
  fs.writeFileSync(summary, JSON.stringify({ pass: true, packaged: Boolean(packaged), checks, requests }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ pass: true, summary, checks }));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
