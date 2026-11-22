const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createDesktopTime } = require('../../src/main/time/desktop.cjs');
const { testDirectory } = require('./test-directory.cjs');

test('SQLite special in-memory filename remains in-memory', t => {
  const time = createDesktopTime(':memory:');
  t.after(() => time.close());
  assert.equal(time.call('semesters.create', { name: 'Synthetic memory semester' }).ok, true);
});

test('independent SQLite backup supports long Windows paths and refuses overwrite', async t => {
  const root = testDirectory('backup-long-path-');
  const time = createDesktopTime(path.join(root, 'source.sqlite'));
  t.after(() => time.close());
  assert.equal(time.call('semesters.create', { name: 'Synthetic backup semester' }).ok, true);
  let folder = root;
  while (path.join(folder, 'snapshot.sqlite').length < 300) folder = path.join(folder, 'synthetic-backup-segment');
  fs.mkdirSync(folder, { recursive: true });
  const target = path.join(folder, 'snapshot.sqlite');
  assert.ok(target.length >= 300);
  const result = await time.backupTo(target);
  assert.equal(result.ok, true, JSON.stringify(result));
  const backup = new DatabaseSync(path.toNamespacedPath(target), { readOnly: true });
  try {
    assert.equal(backup.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.equal(backup.prepare('SELECT name FROM semesters').get().name, 'Synthetic backup semester');
  } finally { backup.close(); }
  const reopened = createDesktopTime(target);
  try {
    const state = reopened.call('snapshot', { today: '2026-11-21', sortBy: 'priority' });
    assert.equal(state.ok, true, JSON.stringify(state));
    assert.equal(state.data.semesters[0].name, 'Synthetic backup semester');
  } finally { reopened.close(); }
  const digest = () => createHash('sha256').update(fs.readFileSync(target)).digest('hex');
  const before = digest();
  const again = await time.backupTo(target);
  assert.equal(again.ok, false);
  assert.equal(digest(), before, 'existing independent backup must remain unchanged');
});
