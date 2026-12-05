// 界面验收截图工具：启动隔离的 Electron 工作台，写入合成学期 / 待办 / 笔记 / Agent 会话，
// 然后按视图截图。只使用合成数据与隔离档案（profile、DSH_HOME、笔记库均在 _work/ui 下），
// 不接触真实笔记、真实业务数据或真实 DSH 会话。
//
// 用法：node scripts/ui/shoot.cjs <标签> [视图,视图...] [--size=1440x900]
//   视图：home,time,notes,agent,dialog（缺省为全部）
//   产物：_work/ui/<标签>-<时间戳>-<随机>/ 下若干 PNG 与 summary.json
const { _electron } = require('playwright');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { prepare, root, choosePreset } = require('../p3/runtime.cjs');
const { addDays } = require('../../src/main/time/rules.cjs');
const { localDate } = require('../../src/shared/calendar-clock.cjs');

const args = process.argv.slice(2);
const tag = args.find(a => !a.startsWith('--') && !a.includes(',')) || 'shot';
const views = (args.find(a => a.includes(',')) || 'home,time,notes,agent,dialog').split(',').filter(Boolean);
const sizeArg = (args.find(a => a.startsWith('--size=')) || '--size=1440x900').slice(7).split('x').map(Number);
const themeArg = (args.find(a => a.startsWith('--theme=')) || '--theme=system').slice(8);
const systemDark = args.includes('--system-dark');
const runDir = path.join(root, '_work/ui', `${tag}-${Date.now()}-${randomUUID().slice(0, 8)}`);
const vault = path.join(runDir, 'synthetic-vault');
const profile = path.join(runDir, 'profile');
fs.mkdirSync(vault, { recursive: true });

const now = new Date();
const today = localDate(now);
const monday = addDays(today, -((now.getDay() + 6) % 7));
const fakeKey = 'ui-fixture-key';
const shots = [];
const errors = [];
let app;

const courses = [
  { name: '数据结构', category: 'major', day: 0, startPeriod: 3, endPeriod: 4, startWeek: 1, endWeek: 18 },
  { name: '概率论与数理统计', category: 'major', day: 0, startPeriod: 6, endPeriod: 7, startWeek: 1, endWeek: 18 },
  { name: '大学英语（三）', category: 'general', day: 1, startPeriod: 1, endPeriod: 2, startWeek: 1, endWeek: 18 },
  { name: '操作系统实验', category: 'major', day: 1, startPeriod: 6, endPeriod: 8, startWeek: 1, endWeek: 18 },
  { name: '机器学习导论', category: 'major', day: 2, startPeriod: 3, endPeriod: 5, startWeek: 1, endWeek: 18 },
  { name: '线性代数', category: 'major', day: 3, startPeriod: 3, endPeriod: 4, startWeek: 1, endWeek: 18 },
  { name: '算法设计与分析', category: 'major', day: 3, startPeriod: 6, endPeriod: 7, startWeek: 1, endWeek: 18 },
  { name: '计算机系统概论', category: 'major', day: 4, startPeriod: 3, endPeriod: 5, startWeek: 1, endWeek: 18 },
  { name: '通识选修：科学史', category: 'general', day: 4, startPeriod: 7, endPeriod: 8, startWeek: 1, endWeek: 18 },
  { name: '习题讨论课', category: 'general', day: 5, startPeriod: 3, endPeriod: 4, startWeek: 1, endWeek: 18 },
];
const todos = [
  { title: '完成数据结构作业 5', category: 'homework', todoType: 'normal', dueDate: addDays(monday, 2), importance: 4, estimatedMinutes: 90 },
  { title: '整理机器学习实验记录', category: 'project', todoType: 'normal', dueDate: addDays(monday, 4), importance: 5, important: true, estimatedMinutes: 120 },
  { title: '复习操作系统第 3 章', category: 'review', todoType: 'normal', dueDate: addDays(monday, 3), importance: 3, estimatedMinutes: 60 },
  { title: '背英语单词 30 个', category: 'review', todoType: 'routine', importance: 2 },
  { title: '取快递', category: 'errand', todoType: 'undated', importance: 1 },
  { title: '周末爬山', category: 'leisure', todoType: 'normal', dueDate: addDays(monday, 6), importance: 2, estimatedMinutes: 180 },
  { title: '写实验报告初稿', category: 'homework', todoType: 'normal', dueDate: addDays(monday, 1), importance: 3, done: true, estimatedMinutes: 45 },
];
const blocks = [
  { todo: '完成数据结构作业 5', date: addDays(monday, 1), startPeriod: 3, endPeriod: 4 },
  { todo: '整理机器学习实验记录', date: addDays(monday, 2), startPeriod: 6, endPeriod: 7 },
  { todo: '复习操作系统第 3 章', date: addDays(monday, 3), startPeriod: 8, endPeriod: 9 },
  { todo: '写实验报告初稿', date: addDays(monday, 0), startPeriod: 8, endPeriod: 9, done: true },
];

const replies = [
  '我看了这周的日程：周一有《数据结构》和《概率论与数理统计》，周四有《算法设计与分析》。\n\n**待办里最要紧的两项**\n\n- 整理机器学习实验记录（周五截止）\n- 完成数据结构作业 5（周三截止）\n\n建议把实验记录拆成两段，各 60 分钟，分别排在周三下午和周四晚上。',
  '好的，我把实验记录拆成两段：\n\n1. 周三 14:00–15:00 整理配置与结果\n2. 周四 19:30–20:30 补齐失败原因与下一步假设\n\n需要我直接生成日程提案吗？',
];
let turn = 0;

async function respond(req, res) {
  let body = '';
  for await (const part of req) body += part;
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const emit = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
    id: 'ui-fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture-model',
    choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n');
  const text = replies[Math.min(turn++, replies.length - 1)];
  emit({ role: 'assistant', content: '' });
  for (let i = 0; i < text.length; i += 6) {
    emit({ content: text.slice(i, i + 6) });
    await wait(12);
  }
  emit({}, 'stop');
  res.end('data: [DONE]\n\n');
}

function writeVault() {
  const write = (name, body) => {
    fs.mkdirSync(path.dirname(path.join(vault, name)), { recursive: true });
    fs.writeFileSync(path.join(vault, name), body);
  };
  write('README.md', '# 合成笔记库\n\n用于界面验收的合成内容，不含真实笔记。\n\n- [[课程/概率论与数理统计]]\n- [[课程/数据结构]]\n- [[实验记录/机器学习实验 1]]\n');
  write('课程/概率论与数理统计.md', '# 概率论与数理统计\n\n## 第 3 章 多维随机变量\n\n- [x] 整理联合分布笔记\n- [ ] 做完课后习题 3-1 至 3-8\n- [ ] 复盘错题\n\n> 重点：条件分布与独立性判定。\n\n| 主题 | 掌握程度 | 备注 |\n| --- | --- | --- |\n| 联合分布函数 | 熟练 | 会画图 |\n| 条件期望 | 一般 | 需要再做 5 题 |\n| 大数定律 | 熟练 | 证明题注意条件 |\n\n```js\nconst sample = [0.12, 0.48, 0.31];\n```\n');
  write('课程/数据结构.md', '# 数据结构\n\n## 二叉树\n\n1. 前序遍历\n2. 中序遍历\n3. 后序遍历\n\n### 作业 5\n\n- [ ] 实现层序遍历\n- [ ] 写出复杂度分析\n');
  write('实验记录/机器学习实验 1.md', '# 机器学习实验 1\n\n**目标**：用合成数据比较两种基线模型。\n\n## 运行配置\n\n- 提交号：`a1b2c3d`\n- 数据版本：v3\n- 随机种子：42\n\n## 观测结果\n\n| 模型 | 准确率 | 备注 |\n| --- | --- | --- |\n| 基线 A | 0.81 | 收敛快 |\n| 基线 B | 0.84 | 训练慢 |\n\n## 下一步\n\n- [ ] 补齐失败样本分析\n- [ ] 记录复现命令\n');
  write('实验记录/机器学习实验 2.md', '# 机器学习实验 2\n\n待补充。\n');
  write('待办清单.md', '# 本周待办\n\n- [ ] 数据结构作业 5\n- [ ] 整理实验记录\n- [x] 写实验报告初稿\n');
}

async function shoot(page, name) {
  const file = path.join(runDir, `${name}.png`);
  await page.screenshot({ path: file });
  shots.push(name);
  console.log(`SHOT ${name}`);
}

async function ready(page) {
  await page.waitForSelector('.module-entry', { state: 'attached' });
  await page.waitForFunction(() => !document.querySelector('#app').inert);
}

(async () => {
  let failure = null;
  let stage = 'launch';
  const server = http.createServer((req, res) => { respond(req, res).catch(() => res.destroy()); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseURL = `http://127.0.0.1:${server.address().port}/v1`;
  writeVault();
  const runtime = prepare();
  const env = { ...process.env, P3_USER_DATA: profile, DSH_HOME: path.join(runDir, 'empty-dsh') };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    app = await _electron.launch({ executablePath: runtime.executablePath, args: [runtime.application], env, timeout: 30000 });
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    page.on('pageerror', e => errors.push(String(e)));
    if (systemDark) await page.emulateMedia({ colorScheme: 'dark' });
    await ready(page);
    if (themeArg !== 'system') {
      for (let i = 0; i < 4 && (await page.evaluate(() => document.documentElement.dataset.theme)) !== themeArg; i++) {
        await page.locator('[data-action="theme"]').click();
      }
    }
    const appliedTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    if (appliedTheme !== (themeArg === 'system' ? (systemDark ? 'dark' : appliedTheme) : themeArg)) throw new Error(`theme not applied: ${appliedTheme}`);
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), sizeArg);
    await wait(300);

    if (views.includes('home')) {
      stage = 'home';
      await shoot(page, 'home');
    }

    stage = 'seed-time';
    await page.locator('#home [data-action="preset"][data-id="time"], #workspace [data-action="preset"][data-id="time"]').first().click();
    const seeded = await page.evaluate(async payload => {
      const t = window.workbench.time;
      const created = await t('semesters.create', payload.semester);
      if (!created.ok) return created;
      let state = (await t('snapshot', { today: payload.today, sortBy: 'priority' })).data.state;
      const first = await t('mutate', {
        semesterId: state.semester.id, expectedRevision: state.revision, idempotencyKey: crypto.randomUUID(),
        changes: [
          ...payload.courses.map(after => ({ entityType: 'course', op: 'create', after })),
          ...payload.todos.map(after => ({ entityType: 'todo', op: 'create', after })),
        ],
      });
      if (!first.ok) return first;
      state = (await t('snapshot', { today: payload.today, sortBy: 'priority' })).data.state;
      const byTitle = Object.fromEntries(state.todos.map(item => [item.title, item.id]));
      return t('mutate', {
        semesterId: state.semester.id, expectedRevision: state.revision, idempotencyKey: crypto.randomUUID(),
        changes: payload.blocks.map(({ todo, ...after }) => ({ entityType: 'schedule', op: 'create', after: { todoId: byTitle[todo], ...after } })),
      });
    }, { semester: { name: '界面验收合成学期', firstWeekMonday: monday, totalWeeks: 18 }, today, courses, todos, blocks });
    if (!seeded.ok) throw new Error(`seed failed: ${JSON.stringify(seeded)}`);
    await page.reload();
    await ready(page);
    await page.waitForSelector('.calendar-block');

    if (views.includes('time')) {
      stage = 'time';
      await shoot(page, 'time');
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(820, 600));
      await wait(400);
      await shoot(page, 'time-narrow');
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), sizeArg);
      await wait(400);
    }

    if (views.includes('dialog')) {
      stage = 'dialog';
      await page.locator('[data-time="todo-new"]').first().click();
      await page.waitForSelector('dialog[open]');
      await wait(200);
      await shoot(page, 'dialog-todo');
      await page.locator('dialog[open]').getByRole('button', { name: '取消', exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('dialog').open);
    }

    if (views.includes('notes')) {
      stage = 'notes';
      await choosePreset(page,'notes');
      await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, vault);
      await page.locator('[data-note="pick"]').click();
      await page.locator('.notes-root').filter({ hasText: 'synthetic-vault' }).waitFor();
      await page.waitForFunction(() => !document.querySelector('[data-note="pick"]').disabled);
      await page.locator('.notes-tree summary').filter({ hasText: '课程' }).first().click();
      await page.locator('.notes-tree button[data-path="课程/概率论与数理统计.md"]').click();
      await page.locator('.notes-path').filter({ hasText: '概率论与数理统计' }).waitFor();
      await wait(300);
      await shoot(page, 'notes-split');
      await page.locator('#workspace [data-action="maximize"][data-id="notes"]').first().click();
      await wait(300);
      await shoot(page, 'notes-max');
      await page.locator('#workspace [data-action="maximize"][data-id="notes"]').first().click();
    }

    if (views.includes('agent')) {
      stage = 'agent';
      await choosePreset(page,'agent');
      await page.locator('[data-agent-view="real"]').waitFor();
      const configured = await page.evaluate(config => window.workbench.modelConfig('configure', config), {
        baseURL, model: 'fixture-model', apiKey: fakeKey, contextWindow: 32768, maxTokens: 1024,
      });
      if (!configured.ok) throw new Error(`model configure failed: ${JSON.stringify(configured)}`);
      const view = page.locator('[data-agent-view="real"]');
      await view.locator('[data-owned="connect"]').click();
      await view.locator('.owned-status').filter({ hasText: 'connected' }).waitFor();
      for (const [index, text] of ['帮我看看这周有哪些待办', '那就按你说的拆成两段'].entries()) {
        await view.getByLabel('模型消息').fill(text);
        await view.locator('[data-owned="send"]').click();
        await view.locator('.owned-transcript').filter({ hasText: replies[index].slice(0, 12) }).waitFor();
        await page.waitForFunction(() => /completed/.test(document.querySelector('[data-agent-view="real"] .owned-status')?.textContent || ''));
      }
      await wait(300);
      await shoot(page, 'agent-split');
      await page.locator('#workspace [data-action="maximize"][data-id="agent"]').first().click();
      await wait(300);
      await shoot(page, 'agent-max');
    }
  } catch (error) {
    failure = { stage, error: String(error?.stack || error) };
  } finally {
    if (app) await app.close().catch(() => {});
    server.close();
  }
  const report = {
    pass: !failure && errors.length === 0,
    failure, errors, shots, views, size: sizeArg, theme: themeArg, systemDark, today, monday,
    runDir, scope: 'synthetic semester/todos/notes/agent only; isolated profile and DSH_HOME; no real notes, business data or DSH sessions',
  };
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.pass ? 0 : 1;
})();
