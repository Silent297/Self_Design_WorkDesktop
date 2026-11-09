const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

test('node:sqlite creates a file, inserts and reads back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-sqlite-'));
  const file = path.join(dir, 'test.sqlite');
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE item (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    const inserted = db.prepare('INSERT INTO item (value) VALUES (?)').run('p2-01');
    const row = db.prepare('SELECT value FROM item WHERE id = ?').get(Number(inserted.lastInsertRowid));
    assert.equal(row.value, 'p2-01');
  } finally {
    db.close();
  }
  assert.ok(fs.statSync(file).size > 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('node:sqlite enforces a NOT NULL constraint', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-sqlite-'));
  const db = new DatabaseSync(path.join(dir, 'test.sqlite'));
  try {
    db.exec('CREATE TABLE item (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    assert.throws(() => db.prepare('INSERT INTO item (value) VALUES (?)').run(null));
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
