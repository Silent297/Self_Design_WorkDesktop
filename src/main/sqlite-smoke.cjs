const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function runSqliteSmoke(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, 'smoke.sqlite');
  if (fs.existsSync(file)) fs.rmSync(file);

  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE smoke (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    const inserted = db.prepare('INSERT INTO smoke (value) VALUES (?)').run('p2-01');
    const row = db.prepare('SELECT id, value FROM smoke WHERE id = ?').get(Number(inserted.lastInsertRowid));
    const count = db.prepare('SELECT COUNT(*) AS n FROM smoke').get();
    return {
      driver: 'node:sqlite',
      file,
      insertedId: Number(inserted.lastInsertRowid),
      row,
      count: Number(count.n),
      pass: row?.value === 'p2-01' && Number(count.n) === 1,
    };
  } finally {
    db.close();
  }
}

module.exports = { runSqliteSmoke };
