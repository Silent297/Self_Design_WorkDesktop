const fs = require('node:fs');
const original = process.versions.electron ? require('original-fs') : fs;
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const { createTimeWorkbench } = require('../../src/main/time/workbench.cjs');
const dir = path.resolve('_work/p2', `junction-probe-${randomUUID()}`);
fs.mkdirSync(dir);
const root = path.join(dir, 'vault');
const privateRoot = path.join(dir, 'private');
for (const directory of [root, privateRoot, path.join(root, 'notes'), path.join(root, 'other')]) fs.mkdirSync(directory);
fs.writeFileSync(path.join(root, 'notes/a.md'), 'synthetic');
fs.writeFileSync(path.join(root, 'other/a.md'), 'outside');
const app = createTimeWorkbench({ filename: path.join(dir, 'business.sqlite'), files: { root, privateRoot } });
const target = path.join(root, 'notes');
const metadata = api => {
  const stat = api.lstatSync(target);
  return { link: stat.isSymbolicLink(), directory: stat.isDirectory(), ino: stat.ino,
    real: api.realpathSync.native(target), list: api.readdirSync(target) };
};
console.log(JSON.stringify({ stage: 'before', normal: metadata(fs), original: metadata(original), read: app.trusted.notes.read({ path: 'notes/a.md' }) }));
fs.renameSync(target, path.join(root, 'saved-notes'));
fs.symlinkSync(path.join(root, 'other'), target, 'junction');
const result = app.trusted.notes.read({ path: 'notes/a.md' });
console.log(JSON.stringify({ stage: 'after', normal: metadata(fs), original: metadata(original), read: result }));
assert.equal(result.error.code, 'PATH_OUTSIDE_ROOT');
app.close();
