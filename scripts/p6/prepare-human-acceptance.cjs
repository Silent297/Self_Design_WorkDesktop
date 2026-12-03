'use strict';
// Prepare a NEW synthetic workspace for user acceptance. Never opens real data,
// launches an app, sends a model request, or changes installed/security state.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const project = path.resolve(__dirname, '../..');
const validation = path.join(project, '_work/p6-03/validation-1794896389784-b2a1ba4a');
const source = path.join(validation, 'profiles/synthetic-installed/time-workbench.sqlite');
const installed = path.join(process.env.LOCALAPPDATA || '', 'Programs/SelfDesignWorkDesktopP6Validation-b2a1ba4a/SelfDesignWorkDesktopP6Validation-b2a1ba4a.exe');
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const psQuote = text => "'" + text.replace(/'/g, "''") + "'";
assert.equal(process.platform, 'win32', 'This acceptance installation is Windows-only');
assert.equal(sha(installed), 'f9d397fc49414d4df3e29af8b527bbf499043dfabc9a9cfae39ac6129b4469a0', 'Verified R5 v2 required');
const prefix = path.dirname(installed) + path.sep;
const command = '$p=' + psQuote(prefix) + '; @(Get-CimInstance Win32_Process | Where-Object {$_.ExecutablePath -and $_.ExecutablePath.StartsWith($p,[StringComparison]::OrdinalIgnoreCase)}).Count';
const running = cp.spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true });
assert.equal(running.status, 0, 'Could not establish application idle state');
assert.equal(Number(running.stdout.trim()), 0, 'Close the validation app normally before preparing a copy');
function physical(file) {
  const result = {};
  for (const suffix of ['', '-wal', '-shm']) if (fs.existsSync(file + suffix)) {
    const info = fs.lstatSync(file + suffix);
    assert.ok(info.isFile() && !info.isSymbolicLink(), 'Expected ordinary synthetic database files');
    result[suffix || 'main'] = { bytes: info.size, sha256: sha(file + suffix) };
  }
  return result;
}
const before = physical(source);
assert.equal(before.main?.sha256, 'a14adae8d86fd48ffaed24455176ff98a040d5705d8050571417558bfb5784e2', 'Original synthetic baseline required');
const root = path.join(project, '_work/p6-04', 'human-acceptance-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex'));
fs.mkdirSync(root, { recursive: false });
const profile = path.join(root, 'profile');
const notes = path.join(root, 'notes');
fs.mkdirSync(profile);
fs.mkdirSync(notes);
const copied = path.join(profile, 'time-workbench.sqlite');
const verification = path.join(root, 'canonical-check.sqlite');
for (const suffix of ['', '-wal', '-shm']) {
  if (!fs.existsSync(source + suffix)) continue;
  fs.copyFileSync(source + suffix, copied + suffix, fs.constants.COPYFILE_EXCL);
  fs.copyFileSync(source + suffix, verification + suffix, fs.constants.COPYFILE_EXCL);
}
assert.deepEqual(physical(source), before, 'Source changed while copying; preserve evidence and stop');
const { createDesktopTime } = require(path.join(project, 'src/main/time/desktop.cjs'));
// Current source may migrate the verification copy. The pinned R5 build still needs its v4 profile.
const api = createDesktopTime(verification, {});
let exported;
try { exported = api.migration.export({}); } finally { api.close(); }
assert.equal(exported.ok, true);
assert.equal(exported.data.contentHash, 'sha256:a8b194b57960df9a3d9462755e7f464e2f053775dbd551fc94b8028f70c8994a');
const db = new DatabaseSync(copied, { readOnly: true });
let counts;
try {
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 4);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  counts = Object.fromEntries(['semesters', 'courses', 'todos', 'schedules'].map(t => [t, db.prepare('SELECT count(*) AS n FROM ' + t).get().n]));
} finally { db.close(); }
assert.deepEqual(counts, { semesters: 1, courses: 1, todos: 1, schedules: 1 });
assert.deepEqual(physical(source), before, 'Original baseline changed');
const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
const note = path.join(notes, 'daily-log.md');
const noteText = '# 合成学习日志\n\n日期：' + date + '\n\n> 仅供本次人工验收，不是真实笔记，不包含个人业务资料。\n\n## 今日计划\n\n- Synthetic Todo A：示例待办，实际安排以用户本次确认提案为准。\n\n## 日志修改验收区\n\n此段保留为修改前基线；由用户在界面查看差异并明确保存或批准后再更新。\n';
fs.writeFileSync(note, noteText, { flag: 'wx' });
const baseLauncher = path.join(project, 'scripts/p6/launch-synthetic-validation.ps1');
let launcher = fs.readFileSync(baseLauncher, 'utf8');
const replacements = [
  ["$project=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\\..'))", '$project=' + psQuote(project)],
  ["$root=Join-Path $project '_work\\p6-03\\validation-1794896389784-b2a1ba4a'", '$root=' + psQuote(root)],
  ["$profile=Join-Path $root 'profiles\\synthetic-installed'", "$profile=Join-Path $root 'profile'"],
];
for (const [oldText, newText] of replacements) { assert.equal(launcher.split(oldText).length, 2, 'Launcher template changed; review required'); launcher = launcher.replace(oldText, newText); }
const launchFile = path.join(root, 'launch-acceptance.ps1');
fs.writeFileSync(launchFile, launcher, { flag: 'wx' });
const entry = path.join(root, 'open-acceptance.cmd');
fs.writeFileSync(entry, '@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + launchFile + '"\r\nif errorlevel 1 pause\r\n', { flag: 'wx' });
const manifest = { schema: 'p6-human-synthetic-acceptance-v1', at: new Date().toISOString(), preparedOnly: true, source: { path: source, before, unchanged: true }, profile, profileFilesBeforeUserAcceptance: physical(copied), canonicalBefore: exported.data.contentHash, counts, notes: { root: notes, file: note, sha256Before: sha(note) }, entry, launcher: { path: launchFile, sha256: sha(launchFile), basePath: baseLauncher, baseSha256: sha(baseLauncher), changes: 'Only project/root/profile constants point to this new synthetic sandbox; installed hash and environment isolation unchanged.' }, userAcceptance: { status: 'not-executed', dayPlanning: 'not-executed', logModification: 'not-executed', realProviderAuthorized: false }, scope: 'Fresh copies only. User must select this notes folder explicitly. Ordinary natural-language synthetic messages echo; do not claim real planning from a fixture. No real notes/provider/config/session migration.' };
const manifestFile = path.join(root, 'acceptance-manifest.json');
fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ prepared: true, root, entry, profile, notesRoot: notes, manifest: manifestFile, canonicalBefore: manifest.canonicalBefore, sourceUnchanged: true, userAcceptance: manifest.userAcceptance }, null, 2));
