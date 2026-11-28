const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function createModelConfigStorage(filename, safeStorage) {
  function checkEncryption() {
    if (!safeStorage.isEncryptionAvailable()
      || (process.platform === 'linux' && ['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend()))) {
      throw Object.assign(Error('MODEL_STORAGE_UNAVAILABLE'), { code: 'MODEL_STORAGE_UNAVAILABLE' });
    }
  }
  function withDatabase(operation) {
    const db = new DatabaseSync(path.toNamespacedPath(filename));
    try {
      db.exec(`PRAGMA busy_timeout = 2000;
        CREATE TABLE IF NOT EXISTS model_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          revision INTEGER NOT NULL,
          encrypted BLOB NOT NULL
        ) STRICT;`);
      return operation(db);
    } finally { db.close(); }
  }
  return {
    load() {
      if (!fs.existsSync(filename)) return null;
      return withDatabase(db => {
        const row = db.prepare('SELECT revision, encrypted FROM model_config WHERE id = 1').get();
        if (!row) return null;
        checkEncryption();
        if (row.encrypted.byteLength > 512 * 1024) throw Error('Invalid saved model configuration size');
        return { revision: row.revision, value: JSON.parse(safeStorage.decryptString(Buffer.from(row.encrypted))) };
      });
    },
    save(revision, value) {
      checkEncryption();
      const encrypted = safeStorage.encryptString(JSON.stringify(value));
      fs.mkdirSync(path.dirname(filename), { recursive: true });
      return withDatabase(db => {
        const result = revision === 0
          ? db.prepare('INSERT OR IGNORE INTO model_config VALUES (1, 1, ?)').run(encrypted)
          : db.prepare('UPDATE model_config SET revision = revision + 1, encrypted = ? WHERE id = 1 AND revision = ?')
            .run(encrypted, revision);
        if (result.changes !== 1) throw Object.assign(Error('MODEL_CONFIG_CHANGED'), { code: 'MODEL_CONFIG_CHANGED' });
        return revision + 1;
      });
    },
  };
}

module.exports = { createModelConfigStorage };
