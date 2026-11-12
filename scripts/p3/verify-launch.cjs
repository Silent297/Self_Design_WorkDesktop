const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const { root, prepare } = require('./runtime.cjs');
const runDir = path.join(root, '_work', 'launch-verification', `${Date.now()}-${randomUUID().slice(0,8)}`);
fs.mkdirSync(runDir, { recursive: true });
(async () => {
  const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d','/c','启动工作台.cmd'], {
    cwd: root, windowsHide: true, stdio: ['ignore','pipe','pipe'],
    env: { ...process.env, P3_USER_DATA: path.join(runDir, 'profile') },
  });
  let stdout = '', stderr = '', failure = null, receipt = null;
  const failures = [];
  child.stdout.on('data', chunk => stdout += chunk);
  child.stderr.on('data', chunk => stderr += chunk);
  try {
    const code = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { child.kill(); reject(new Error('CMD launch timed out')); }, 45000);
      child.once('error', error => { clearTimeout(timeout); reject(error); });
      child.once('exit', code => { clearTimeout(timeout); resolve(code); });
    });
    assert.equal(code, 0, stdout + stderr);
    assert.match(stdout, /Workspace ready:/);
    const logDir = /Startup logs: ([^\r\n]+)/.exec(stdout)?.[1];
    assert.ok(logDir);
    receipt = JSON.parse(fs.readFileSync(path.join(logDir, 'startup.json')));
    assert.equal(receipt.status, 'ready'); assert.equal(receipt.visible, true);
    const native = spawnSync('powershell.exe', ['-NoProfile','-NonInteractive','-File',
      path.join(__dirname, 'verify-launch-window.ps1'), '-AppPid', String(receipt.pid),
      '-EvidencePath', path.join(runDir, 'native-window.json')], { encoding: 'utf8', windowsHide: true, timeout: 35000 });
    fs.writeFileSync(path.join(runDir, 'native-window.log'), (native.stdout || '') + (native.stderr || ''), { flag: 'wx' });
    assert.equal(native.status, 0, native.stdout + native.stderr);
    const observed = JSON.parse(fs.readFileSync(path.join(runDir, 'native-window.json'), 'utf8').replace(/^\uFEFF/, ''));
    assert.equal(observed.pass, true);
    // Corrupt only new runtime copies, never the project build or user profile.
    for (const mode of ['page-load', 'renderer']) {
      const runtime = prepare(), evidence = path.join(runDir, `${mode}.json`);
      if (mode === 'page-load') {
        const index = path.join(runtime.application, 'dist', 'index.html');
        fs.renameSync(index, `${index}.synthetic-disabled`);
      } else {
        const bundle = path.join(runtime.application, 'dist', 'renderer.js');
        fs.renameSync(bundle, `${bundle}.synthetic-original`);
        fs.writeFileSync(bundle, "window.workbench.startupError('synthetic renderer startup failure');", { flag: 'wx' });
      }
      const env = { ...process.env, P3_USER_DATA: path.join(runDir, `${mode}-profile`), WORKBENCH_STARTUP_REPORT: evidence };
      delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_OPTIONS;
      const run = spawnSync(runtime.executablePath, [runtime.application], {
        cwd: runtime.application, windowsHide: true, env, encoding: 'utf8', timeout: 15000,
      });
      fs.writeFileSync(path.join(runDir, `${mode}.log`), (run.stdout || '') + (run.stderr || ''), { flag: 'wx' });
      assert.equal(run.status, 1, String(run.error || run.stderr));
      const failed = JSON.parse(fs.readFileSync(evidence, 'utf8'));
      assert.equal(failed.status, 'failed'); assert.equal(failed.stage, mode);
      failures.push({ mode, pass: true });
    }
  } catch (error) { failure = String(error.stack || error); }
  fs.writeFileSync(path.join(runDir, 'stdout.log'), stdout, { flag: 'wx' });
  fs.writeFileSync(path.join(runDir, 'stderr.log'), stderr, { flag: 'wx' });
  const summary = { pass: !failure, failure, receipt, failures, runDir, scope: 'Actual CMD launcher and native UI Automation, synthetic profile; no Playwright launch or debugging port' };
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(summary, null, 2)); process.exitCode = failure ? 1 : 0;
})();
