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
  // A concurrent write can also change the read handle's size/timestamps and
  // produce JOURNAL_REPLACED. All three are conservative refusals; the parent
  // still requires exactly one actual dispatch and never accepts a replay.
  if (['JOURNAL_INCOMPLETE', 'JOURNAL_CORRUPT', 'JOURNAL_REPLACED'].includes(e.code)) process.stdout.write(JSON.stringify({ status: 'blocked', duplicate: true }));
  else { process.stderr.write(e.code || 'FAILED'); process.exitCode = 1; }
});
