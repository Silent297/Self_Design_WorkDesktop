// Synthetic cross-process admission probe. No DSH or network.
const fs = require('node:fs'), path = require('node:path');
const { createRequestJournal } = require('../../src/main/agent/request-journal.cjs');
(async () => {
  const root = process.argv[2], log = process.argv[3];
  const journal = createRequestJournal(root);
  const result = await journal.submit({ hostId: 'host-fixture', sessionId: 'session-fixture', requestId: 'request-fixture', text: 'synthetic' }, async () => {
    fs.appendFileSync(log, 'dispatch\n'); await new Promise(resolve => setTimeout(resolve, 75)); return { accepted: true };
  });
  process.stdout.write(JSON.stringify({ status: result.status, duplicate: result.duplicate }));
})().catch(e => {
  // The competitor may observe the winner between mkdir and the flushed intent.
  // A conservative refusal is safe; it must never become a second dispatch.
  if (['JOURNAL_INCOMPLETE', 'JOURNAL_CORRUPT'].includes(e.code)) process.stdout.write(JSON.stringify({ status: 'blocked', duplicate: true }));
  else { process.stderr.write(e.code || 'FAILED'); process.exitCode = 1; }
});
