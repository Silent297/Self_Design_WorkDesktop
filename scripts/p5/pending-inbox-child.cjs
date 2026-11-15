// Synthetic fixture: create one interrupted turn with two real queued inbox
// items through the installed official controller. No log is hand-authored.
const { randomUUID } = require('node:crypto');
const { owner } = require('../../src/main/agent/host-storage.cjs');
const { bootOfficial } = require('../../src/main/agent/official-runtime.cjs');
const root = process.argv[2], own = owner(root, true, 'synthetic-validation');
(async () => {
  const runtime = await bootOfficial({ root, nonce: randomUUID(), sessionId: own.sessionId });
  const controller = runtime.controller, sessionId = own.sessionId, signal = new AbortController().signal;
  await controller.prompt({ sessionId, requestId: 'pending-one', mode: 'queue',
    content: [{ type: 'text', text: '[slow]' + 'x'.repeat(8000) }] }, signal);
  await new Promise(resolve => setTimeout(resolve, 100));
  await controller.prompt({ sessionId, requestId: 'pending-two', mode: 'queue', content: [{ type: 'text', text: 'queued two' }] }, signal);
  await controller.prompt({ sessionId, requestId: 'pending-three', mode: 'queue', content: [{ type: 'text', text: 'queued three' }] }, signal);
  await new Promise(resolve => setTimeout(resolve, 1000));
  process.exit(0);
})().catch(error => { console.error(error.code || error.name); process.exit(1); });
