const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const { fail, hash } = require('./host-storage.cjs');
const { normalizeMessages } = require('./history-window.cjs');
const { summarize } = require('./recovery-summary.cjs');

function openSessionStore(root) {
  const db = new DatabaseSync(path.join(root, 'conversation.sqlite'));
  try {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version > 1) fail('HOST_STORAGE_CORRUPT');
    db.exec('PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;');
    if (version === 0) db.exec(`
      BEGIN;
      CREATE TABLE turns (
        request_id TEXT PRIMARY KEY, digest TEXT NOT NULL,
        outcome TEXT CHECK(outcome IN ('completed','failed','aborted','interrupted')),
        context TEXT
      ) STRICT;
      CREATE UNIQUE INDEX single_active_turn ON turns((1)) WHERE outcome IS NULL;
      CREATE TABLE events (
        seq INTEGER PRIMARY KEY,
        request_id TEXT NOT NULL REFERENCES turns(request_id),
        kind TEXT NOT NULL, data TEXT NOT NULL
      ) STRICT;
      CREATE INDEX visible_events ON events(seq) WHERE kind IN ('user/message','assistant/message');
      PRAGMA user_version=1;
      COMMIT;
    `);
  } catch (error) { db.close(); throw error; }

  const cursor = () => db.prepare('SELECT COALESCE(MAX(seq), -1) AS seq FROM events').get().seq;
  const find = db.prepare('SELECT digest, outcome FROM turns WHERE request_id = ?');
  const current = db.prepare('SELECT request_id FROM turns WHERE outcome IS NULL');
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); db.exec('COMMIT'); return value; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function append(requestId, kind, data) {
    const seq = cursor() + 1;
    if (seq >= 100000) fail('HISTORY_LIMIT');
    db.prepare('INSERT INTO events (seq, request_id, kind, data) VALUES (?, ?, ?, ?)').run(seq, requestId, kind, JSON.stringify(data));
    return { seq, kind, requestId, ...(kind.endsWith('/message') ? { text: data.content[0].text } : {}),
      ...(kind === 'turn/end' ? { outcome: data.reason.kind } : {}) };
  }
  function admit({ requestId, text }) {
    const digest = hash(text);
    const existing = find.get(requestId);
    if (existing) {
      if (existing.digest !== digest) fail('REQUEST_MISMATCH');
      return null;
    }
    return atomic(() => {
      if (current.get()) fail('HOST_BUSY');
      if (cursor() > 99960) fail('HISTORY_LIMIT');
      db.prepare('INSERT INTO turns(request_id, digest) VALUES (?, ?)').run(requestId, digest);
      return [
        append(requestId, 'turn/start', { turn: requestId }),
        append(requestId, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] }),
      ];
    });
  }
  function finish(requestId, outcome, text, context) {
    return atomic(() => {
      const serialized = context ? JSON.stringify(context) : null;
      const { changes } = db.prepare('UPDATE turns SET outcome=?, context=? WHERE request_id=? AND outcome IS NULL')
        .run(outcome, serialized, requestId);
      if (changes !== 1) fail('HOST_STORAGE_CORRUPT');
      const frames = text ? [append(requestId, 'assistant/message', { content: [{ type: 'text', text }] })] : [];
      frames.push(append(requestId, 'turn/end', { turn: requestId, reason: { kind: outcome } }));
      return frames;
    });
  }
  function page(beforeSeq, maxMessages) {
    const rows = db.prepare(`SELECT seq, kind, data FROM events
      WHERE seq < ? AND kind IN ('user/message','assistant/message') ORDER BY seq DESC LIMIT ?`).all(beforeSeq, maxMessages + 1);
    const hasMore = rows.length > maxMessages;
    const { messages, truncated } = normalizeMessages(rows.slice(0, maxMessages).reverse().map(row => ({
      seq: row.seq, role: row.kind === 'user/message' ? 'user' : 'assistant', text: JSON.parse(row.data).content[0].text,
    })));
    return { messages, truncated, beforeSeq: messages[0]?.seq ?? null, hasMore };
  }
  function modelHistory(budget) {
    const rows = db.prepare(`SELECT t.context FROM events e JOIN turns t USING(request_id)
      WHERE e.kind='turn/end' AND t.outcome='completed' AND t.context IS NOT NULL ORDER BY e.seq DESC LIMIT 24`).all();
    const turns = [];
    for (const { context } of rows) {
      budget -= Buffer.byteLength(context);
      if (budget < 0) break;
      turns.push(JSON.parse(context));
    }
    return turns.reverse().flat();
  }
  function recovery() {
    const events = db.prepare('SELECT seq, kind, data FROM events ORDER BY seq').all()
      .map(row => ({ seq: row.seq, type: row.kind, data: JSON.parse(row.data) }));
    return summarize(events, { eventState: 'detached', revision: String(cursor()) });
  }
  return {
    admit, finish, page, cursor, modelHistory, recovery,
    openRequest: () => current.get()?.request_id ?? null,
    record: (requestId, kind, data) => append(requestId, kind, data),
    inspect(requestId) {
      const row = find.get(requestId);
      const outcome = row?.outcome === 'interrupted' ? 'failed' : row?.outcome;
      return { occurrences: row ? 1 : 0, completed: Boolean(outcome), ...(outcome ? { outcome } : {}) };
    },
    close: () => db.close(),
  };
}

module.exports = { openSessionStore };
