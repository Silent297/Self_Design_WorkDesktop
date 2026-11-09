import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('electron');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const runDir = path.join(root, '_work', 'p2', `${stamp}-dev`);
const evidence = path.join(runDir, 'smoke-results.json');

fs.mkdirSync(runDir, { recursive: true });

const child = spawn(electron, ['.'], {
  cwd: root,
  env: { ...process.env, P2_SMOKE_OUT: evidence },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let stdout = '';
let stderr = '';
child.stdout.on('data', (chunk) => { stdout += chunk; });
child.stderr.on('data', (chunk) => { stderr += chunk; });

const timer = setTimeout(() => {
  stderr += '\nSmoke process timed out after 60s; terminating.';
  child.kill();
}, 60000);

child.on('exit', (code) => {
  clearTimeout(timer);
  fs.writeFileSync(path.join(runDir, 'stdout.log'), stdout, 'utf8');
  fs.writeFileSync(path.join(runDir, 'stderr.log'), stderr, 'utf8');
  if (!fs.existsSync(evidence)) {
    console.error('No smoke evidence produced. exitCode=', code);
    process.exitCode = 1;
    return;
  }
  const result = JSON.parse(fs.readFileSync(evidence, 'utf8'));
  console.log(JSON.stringify({ evidence, exitCode: code, pass: result.pass, mode: result.mode, sqlite: result.sqlite, renderer: result.renderer }, null, 2));
  process.exitCode = code === 0 && result.pass === true ? 0 : 1;
});
