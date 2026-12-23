const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { prepare, root } = require('./runtime.cjs');
const { createDesktopTime } = require('../../src/main/time/desktop.cjs');
const { localDate } = require('../../src/shared/calendar-clock.cjs');

async function verify() {
  fs.mkdirSync(path.join(root, '_work'), { recursive: true });
  const profile = fs.mkdtempSync(path.join(root, '_work/category-wheel-'));
  const file = path.join(profile, 'time-workbench.sqlite');
  const time = createDesktopTime(file);
  const monday = new Date();
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  assert.ok(time.call('semesters.create', { name: 'Synthetic', firstWeekMonday: localDate(monday) }).ok);
  time.close();
  const packaged = process.env.WORKDESKTOP_TEST_EXE;
  const runtime = packaged ? { executablePath: packaged } : prepare();
  const env = { ...process.env, P3_USER_DATA: profile, WORKDESKTOP_MCP: '0' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: runtime.executablePath, args: packaged ? [] : [runtime.application], env });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => console.error(error));
    const action = id => page.locator(`[data-time="${id}"]`).first().click();
    const field = name => page.getByLabel(name, { exact: true });
    const form = page.locator('dialog.time-dialog[open]');
    async function save() {
      await form.locator('[type=submit]').click();
      await form.waitFor({ state: 'hidden' });
    }
    await page.locator('#home [data-action="preset"][data-id="agent"]').click();
    assert.equal(fs.existsSync(path.join(profile, 'mcp-session.json')), false);
    await action('todo-new');
    await field('名称').fill('Synthetic task');
    await field('分类').selectOption('new');
    await field('自定义分类名称').fill('读书 <A>');
    await field('分类颜色').fill('#1166cc');
    await save();
    assert.equal(await page.locator('.category-badge').innerText(), '读书 <A>');
    await action('todo-schedule');
    await field('开始时间').fill('09:15');
    await field('开始时间分钟').hover();
    await page.mouse.wheel(0, 100);
    await page.waitForFunction(() => document.querySelector('[name=startTime]').value === '09:16');
    await field('结束时间小时').press('ArrowDown');
    assert.equal(await field('结束时间').inputValue(), '11:00');
    await save();
    const block = page.locator('.calendar-block.cat-colored');
    assert.equal(await block.evaluate(el => el.style.getPropertyValue('--category-color')), '#1166cc');
    await action('schedule-edit');
    await field('时间输入').selectOption('period');
    assert.equal(await page.locator('.time-wheel:visible').count(), 0);
    await field('时间输入').selectOption('minute');
    await field('结束时间').fill('23:50');
    await field('结束时间小时').press('ArrowDown');
    assert.equal(await field('结束时间').inputValue(), '24:00');
    await field('开始时间').fill('09:16');
    await save();
    await action('todo-new');
    await field('分类').selectOption('custom:#1166cc:读书 <A>');
    await field('分类').selectOption('research');
    await field('名称').fill('第二项');
    await save();
  } finally { await app.close(); }
  const reopened = createDesktopTime(file);
  try {
    const { state } = reopened.call('snapshot', { today: localDate(new Date()), sortBy: 'priority' }).data;
    assert.deepEqual(state.todos.map(t => t.category).sort(), ['custom:#1166cc:读书 <A>', 'research']);
    assert.equal(state.schedules[0].endTime, '24:00');
  } finally { reopened.close(); }
  console.log('PASS category, calendar tint, wheel, keyboard, mode switch and reopen');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
