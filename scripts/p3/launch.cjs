const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { prepare, root } = require('./runtime.cjs');
async function launch() {
  const logDir = path.join(root, '_work', 'launch', `${Date.now()}-${randomUUID().slice(0,8)}`);
  fs.mkdirSync(logDir, { recursive: true });
  console.log(`Startup logs: ${logDir}`);
  const { executablePath, application, target } = prepare();
  const report = path.join(logDir, 'startup.json');
  const env = { ...process.env, WORKBENCH_STARTUP_REPORT: report };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  const out = fs.openSync(path.join(logDir, 'stdout.log'), 'wx');
  const err = fs.openSync(path.join(logDir, 'stderr.log'), 'wx');
  let child;
  try { child = spawn(executablePath, [application], { cwd: application, detached: true, stdio: ['ignore', out, err], windowsHide: true, env }); }
  finally { fs.closeSync(out); fs.closeSync(err); }
  let timer;
  try {
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => reject(new Error(`Workspace exited before ready (${code ?? signal})`)));
      const deadline = Date.now() + 25000;
      timer = setInterval(() => {
        try {
          if (Date.now() >= deadline) return reject(new Error('Workspace startup timed out'));
          if (fs.existsSync(report)) {
            let result;
            try { result = JSON.parse(fs.readFileSync(report, 'utf8')); }
            catch (error) { if (error instanceof SyntaxError) return; throw error; }
            if (result.status === 'ready' && result.visible === true) resolve();
            else reject(new Error(`Workspace startup failed (${result.stage}): ${result.error}`));
          }
        } catch (error) { reject(error); }
      }, 100);
    });
    console.log(`Workspace ready: ${target}`);
  } catch (error) {
    if (child.exitCode === null) child.kill();
    throw new Error(`${error.message}\nStartup logs: ${logDir}`);
  } finally { clearInterval(timer); child.unref(); }
}
if (require.main === module) launch().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { launch };
