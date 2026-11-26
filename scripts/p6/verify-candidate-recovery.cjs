'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { DatabaseSync } = require('node:sqlite');
const { _electron } = require('playwright');
const { createDesktopTime } = require('../../src/main/time/desktop.cjs');
const { extraMetadata } = require('./candidate.electron-builder.cjs');

const unpacked = path.resolve(process.argv[2] || '');
const exeName = 'SelfDesignWorkDesktopP6Acceptance.exe';
const asar = 'resources/app.asar';
const evidence = path.resolve(process.argv[3] || '');
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const archiveSha256 = hash(path.join(unpacked, asar));
const exeSha256 = hash(path.join(unpacked, exeName));
assert.match(evidence, /[\\/]_work[\\/]p6-04[\\/]/i);
assert.equal(fs.existsSync(evidence), false, 'Refuse to overwrite evidence');

const run = fs.mkdtempSync(path.join(os.tmpdir(), 'workdesktop-p6-'));
const launchDir = path.join(run, 'app');
const profile = path.join(run, 'profile');
const vault = path.join(run, 'vault');
const database = path.join(profile, 'time-workbench.sqlite');
const home = path.join(run, 'dsh');
for (const dir of [profile, vault, home]) fs.mkdirSync(dir);
fs.cpSync(unpacked, launchDir, { recursive: true, force: false, errorOnExist: true });
assert.equal(hash(path.join(launchDir, asar)), archiveSha256);
assert.equal(hash(path.join(launchDir, exeName)), exeSha256);
const allow = ['SystemRoot', 'WINDIR', 'SystemDrive', 'ComSpec', 'PATH', 'PATHEXT',
  'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'ProgramData',
  'PROCESSOR_ARCHITECTURE', 'OS', 'NUMBER_OF_PROCESSORS'];
const env = Object.fromEntries(allow.filter(key => process.env[key]).map(key => [key, process.env[key]]));
Object.assign(env, { P3_USER_DATA: profile, DSH_HOME: home });
const names = ['a.md', 'b.md'];
const files = names.map(name => path.join(vault, name));
const content = state => names.map(name => `${name} ${state}\n`);
const read = () => files.map(file => fs.readFileSync(file, 'utf8'));
files.forEach((file, i) => fs.writeFileSync(file, content('before')[i], { flag: 'wx' }));
const report = { run, archiveSha256, exeSha256, checks: [], dialogs: [], pids: [] };
const record = (check, details) => {
  report.checks.push(details === undefined ? { check } : { check, details });
  console.log('PASS ' + check);
};
const mode = 'synthetic-validation';
let app, page, synthetic;
const tool = (method, input = {}) => page.evaluate(
  ({ method, mode, input }) => window.workbench.businessTools(method, { mode, ...input }),
  { method, mode, input });
const waitFor = async (predicate, label) => {
  const deadline = Date.now() + 25000;
  while (!await predicate()) {
    if (Date.now() >= deadline) throw Error(label);
    await delay(100);
  }
};
const titledTodos = () => page.evaluate(async () => {
  const state = await window.workbench.time('snapshot', { today: '2026-11-26', sortBy: 'priority' });
  if (!state.ok || !state.data.state) throw Error(JSON.stringify(state));
  return state.data.state.todos.map(item => item.title);
});
const launch = async () => {
  app = await _electron.launch({ executablePath: path.join(launchDir, exeName), env, timeout: 25000 });
  const mainPid = await app.evaluate(() => process.pid);
  report.pids.push({ launcher: app.process().pid, main: mainPid });
  page = await app.firstWindow();
  page.setDefaultTimeout(25000);
  await page.waitForFunction(() => !document.querySelector('#app').inert);
  assert.deepEqual(await app.evaluate(({ app }) => [app.isPackaged, app.getVersion(), app.getPath('userData')]),
    [true, extraMetadata.version, profile]);
  await app.evaluate(({ dialog }, { vault, files }) => {
    globalThis.p6DialogTitles = [];
    dialog.showOpenDialog = async (_window, options) => ({
      canceled: false, filePaths: options.properties.includes('openDirectory') ? [vault] : files,
    });
    dialog.showMessageBoxSync = (_window, options) => {
      globalThis.p6DialogTitles.push(options.title);
      return 1;
    };
  }, { vault, files });
  await page.locator('nav [data-action="open"][data-id="notes"]').click();
  await page.locator('[data-note="pick"]').click();
  await page.locator('.notes-tree [data-path="a.md"]').waitFor();
  await page.locator('nav [data-action="open"][data-id="agent"]').click();
  await page.locator('[data-agent-mode="synthetic"]').click();
  synthetic = page.locator('[data-agent-view="synthetic"]');
  await synthetic.locator('[data-owned="connect"]').click();
  await page.waitForFunction(async () => (await window.workbench.ownedAgent('status')).data.phase === 'connected');
  return mainPid;
};

(async () => {
  try {
    const time = createDesktopTime(database);
    try {
      const semester = time.call('semesters.create', { name: 'Synthetic recovery semester', firstWeekMonday: '2026-11-23' });
      assert.equal(semester.ok, true, JSON.stringify(semester));
    } finally { time.close(); }
    const interruptedPid = await launch();
    const backupLength = await app.evaluate(async ({ app }, run) => {
      const { createRequire } = process.getBuiltinModule('node:module');
      const path = process.getBuiltinModule('node:path');
      const fs = process.getBuiltinModule('node:fs');
      const assert = process.getBuiltinModule('node:assert/strict');
      const { createDesktopTime } = createRequire(path.join(app.getAppPath(), 'package.json'))('./src/main/time/desktop.cjs');
      const time = createDesktopTime(path.join(run, 'backup-source.sqlite'));
      try {
        assert.equal(time.call('semesters.create', { name: 'Synthetic backup' }).ok, true);
        let folder = run;
        while (path.join(folder, 'snapshot.sqlite').length < 300) folder = path.join(folder, 'synthetic-backup-segment');
        fs.mkdirSync(folder, { recursive: true });
        const target = path.join(folder, 'snapshot.sqlite');
        const result = await time.backupTo(target);
        assert.equal(result.ok, true, JSON.stringify(result));
        const reopened = createDesktopTime(target);
        try {
          const snapshot = reopened.call('snapshot', { today: '2026-11-26', sortBy: 'priority' });
          assert.equal(snapshot.data.semesters[0].name, 'Synthetic backup');
        } finally { reopened.close(); }
        const before = fs.readFileSync(target);
        assert.equal((await time.backupTo(target)).ok, false);
        assert.deepEqual(fs.readFileSync(target), before);
        return target.length;
      } finally { time.close(); }
    }, run);
    record('packaged SQLite creates and reopens a long-path backup and refuses overwrite', { backupLength });

    const baseline = await titledTodos();
    const title = 'Interrupted synthetic todo';
    await synthetic.locator('[data-owned="authorizeTools"]').click();
    await waitFor(async () => (await tool('status')).data?.noteCount === 2, 'Both synthetic notes must be granted');
    const request = { timeChanges: [{ entityType: 'todo', op: 'create', after: { title } }],
      files: names.map((name, i) => ({ path: name, after: content('after')[i] })) };
    await page.getByLabel('验证消息', { exact: true }).fill('[tool:workbench_propose_mixed]' + JSON.stringify(request));
    await synthetic.locator('[data-owned="send"]').click();
    const review = synthetic.locator('[data-owned="reviewProposal"]').first();
    await review.click();
    assert.deepEqual(read(), content('before'));
    assert.deepEqual(await titledTodos(), baseline);
    record('preview leaves files and time data unchanged');

    await app.evaluate((_electron, { target, marker }) => {
      const { createRequire } = process.getBuiltinModule('node:module');
      const fileSystem = createRequire(process.execPath)('original-fs');
      const rename = fileSystem.renameSync;
      fileSystem.renameSync = function (source, destination) {
        const result = rename.call(this, source, destination);
        if (String(destination).toLowerCase() === target.toLowerCase()) {
          fileSystem.writeFileSync(marker, String(process.pid), { flag: 'wx' });
          process.kill(process.pid, 'SIGKILL');
        }
        return result;
      };
    }, { target: files[0], marker: path.join(run, 'crash.pid') });
    const child = app.process();
    let exit;
    child.once('exit', (code, signal) => { exit = { code, signal }; });
    await synthetic.locator('[data-owned="approveExecute"]').click({ noWaitAfter: true }).catch(() => {});
    await waitFor(() => exit, 'Expected forced exit of the test Electron main process');
    assert.ok(exit.signal === 'SIGKILL' || exit.code === 1, JSON.stringify(exit));
    assert.equal(fs.readFileSync(path.join(run, 'crash.pid'), 'utf8'), String(interruptedPid));
    assert.deepEqual(read(), [content('after')[0], content('before')[1]]);
    const db = new DatabaseSync(database, { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT status FROM file_operations').get().status, 'active');
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM todos WHERE title = ?').get(title).n, 1);
    } finally { db.close(); }
    await app.close().catch(() => {});
    app = null;
    record('main process exited after the first file replacement with durable partial state', exit);

    await launch();
    await waitFor(async () => (await tool('history')).data?.proposals.some(item => item.status === 'needs_recovery'),
      'Reopened Session must expose the durable execution in history');
    const preview = synthetic.locator('[data-owned="recoveryPreview"]');
    await preview.click();
    const details = synthetic.locator('.owned-undo-files');
    assert.match(await details.textContent(), /a\.md · after/);
    assert.match(await details.textContent(), /b\.md · before/);
    assert.deepEqual(read(), [content('after')[0], content('before')[1]]);
    const external = 'b.md externally edited after preview\n';
    fs.writeFileSync(files[1], external);
    await synthetic.locator('[data-owned="recoverConfirm"]').click();
    await synthetic.locator('.owned-status').filter({ hasText: 'REVIEW_STALE' }).waitFor();
    assert.deepEqual(read(), [content('after')[0], external]);
    assert.ok((await titledTodos()).includes(title));
    record('confirmation rejects a stale preview and preserves the intervening edit');

    fs.writeFileSync(files[1], content('before')[1]);
    await preview.click();
    await synthetic.locator('[data-owned="recoverConfirm"]').click();
    await waitFor(() => JSON.stringify(read()) === JSON.stringify(content('before')), 'Both notes must be restored');
    await waitFor(async () => !(await titledTodos()).includes(title), 'Interrupted todo must be compensated');
    assert.deepEqual(await titledTodos(), baseline);
    report.dialogs = await app.evaluate(() => globalThis.p6DialogTitles);
    assert.ok(report.dialogs.includes('恢复中断的文件执行'));
    await app.close();
    app = null;
    const recovered = new DatabaseSync(database, { readOnly: true });
    try {
      assert.equal(recovered.prepare('SELECT status FROM file_operations').get().status, 'recovered');
    } finally { recovered.close(); }
    record('reopened GUI previews and compensates the same interrupted batch');
    report.pass = true;
  } catch (error) {
    report.pass = false;
    report.failure = error.stack;
    console.error(error);
    process.exitCode = 1;
  } finally {
    await app?.close().catch(() => {});
    fs.writeFileSync(evidence, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  }
})();
