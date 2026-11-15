const path = require('node:path'), net = require('node:net');
const { owner, directory, lockAddress, validateTree, fail } = require('./host-storage.cjs');
const { bootOfficial, inspectRuntimeRecovery } = require('./official-runtime.cjs');
const { createNormalizer, inspectEvents } = require('./session-protocol.cjs');
const { pageMessages } = require('./history-window.cjs');
const { request } = require('./request-journal.cjs');
const root = process.argv[2], nonce = process.argv[3];
const mode=process.argv[4]||'synthetic-validation', recovery=process.argv[5]||null, expectedDigest=process.argv[6]||null, expectedJournalDigest=process.argv[7]||null;
if (!process.send || !root || !/^[a-f0-9-]{36}$/.test(nonce || '')) process.exit(1);
// Runtime log output is deliberately not forwarded to the parent or a file.
process.stdout.write = process.stderr.write = (_chunk, encoding, callback) => { if (typeof encoding === 'function') encoding(); else callback?.(); return true; };
const send = value => { if (process.connected) process.send({ ...value, nonce }); };
const codes = new Set(['HOST_BUSY', 'HOST_LOCKED', 'HOST_RECOVERY_REQUIRED', 'HOST_STORAGE_UNSAFE', 'HOST_STORAGE_CORRUPT', 'HOST_STORAGE_LIMIT',
  'HOST_SERVICES_MISSING', 'HOST_TOOLS_PRESENT', 'HOST_NETWORK_DENIED', 'HOST_CONFIGURATION_DENIED', 'INVALID_REQUEST', 'INVALID_SESSION', 'HISTORY_LIMIT',
  'STREAM_PROTOCOL', 'STREAM_GAP', 'STREAM_REQUEST_AMBIGUOUS', 'STREAM_OUTCOME_UNKNOWN', 'PERMISSION_DENIED', 'DISCONNECTED',
  'RECOVERY_NOT_FOUND', 'RECOVERY_LIMIT', 'RECOVERY_CHANGED', 'RECOVERY_CORRUPT', 'RECOVERY_PENDING', 'RECOVERY_NOT_NEEDED',
  'RECOVERY_FAILED', 'INVALID_RECOVERY', 'REQUEST_ABANDONED', 'CANCELLED', 'TIMEOUT']);
const code = e => codes.has(e?.code) ? e.code : 'HOST_ERROR';
let owned, runtime, lock, stopping = false, admitting = false, busyRequest, stats = {}, streams = new Map(), toolSpecs = [];
const toolPending = new Map();
let initialize;const initialized=new Promise(resolve=>{initialize=resolve;});
function valid() { if (stopping || owner(root,false,mode).hostId !== owned.hostId) fail('DISCONNECTED'); }
async function events() {
  valid(); const agent = runtime.ctx.agents.get(owned.sessionId); if (agent) await runtime.ctx.sessions.flush(agent.session);
  const observation = await runtime.ctx.sessionQuery.observeSession(owned.sessionId);
  try { if (observation.events.length > 100000) fail('HISTORY_LIMIT'); return [...observation.events]; }
  finally { observation[Symbol.dispose](); }
}
async function stop() {
  if (stopping) return; stopping = true;
  for (const stream of streams.values()) stream.abort(); streams.clear();
  for (const [id,pending] of toolPending) { toolPending.delete(id); clearTimeout(pending.timer); pending.signal?.removeEventListener?.('abort', pending.onAbort); pending.reject(Object.assign(new Error('CANCELLED'),{code:'CANCELLED'})); }
  try {
    const agent = runtime?.ctx.agents.get(owned.sessionId);
    if (agent) { agent.cancel({ kind: 'user' }, { keepInbox: true }); await agent.whenIdle(); await runtime.ctx.sessions.flush(agent.session); }
    if (runtime) await runtime.runtime.shutdown.shutdown(0);
  } finally { lock?.close(); process.exit(0); }
}
process.on('disconnect', () => { void stop(); });
process.on('message', async message => {
  if (message?.nonce !== nonce) return;
  if(message.type==='initialize'&&initialize){const resolve=initialize;initialize=null;resolve({modelConfig:message.modelConfig,tools:Array.isArray(message.tools)?message.tools:[]});return;}
  if (message.type === 'tool-reply') { const pending=toolPending.get(message.id); if(!pending)return; toolPending.delete(message.id); clearTimeout(pending.timer); pending.signal?.removeEventListener?.('abort', pending.onAbort); if(message.ok===true)pending.resolve(message.value); else pending.reject(Object.assign(new Error(code({code:message.code})),{code:code({code:message.code})})); return; }
  if (message.type === 'tool-cancel') { const pending=toolPending.get(message.id); if(!pending)return; toolPending.delete(message.id); clearTimeout(pending.timer); pending.signal?.removeEventListener?.('abort', pending.onAbort); pending.reject(Object.assign(new Error('CANCELLED'),{code:'CANCELLED'})); return; }
  if (message.type === 'stop') { void stop(); return; }
  const { id, method, input = {} } = message;
  try {
    if (message.type !== 'call' || !/^[a-f0-9-]{36}$/.test(id || '') || JSON.stringify(input).length > 65536) fail('INVALID_REQUEST');
    valid(); let value;
    if (method === 'diagnostics') value = { ...stats, busy: !!busyRequest, mode, toolsBefore: runtime.toolsBefore };
    else {
      if (input.sessionId !== owned.sessionId) fail('INVALID_SESSION');
      if (method === 'follow') {
        if (streams.size || !/^[a-f0-9-]{36}$/.test(input.subscription || '')) fail('HOST_BUSY');
        const abort = new AbortController(); streams.set(input.subscription, abort);
        const normalize = createNormalizer(owned.sessionId, frame => send({ type: 'frame', subscription: input.subscription, frame }));
        const feed = runtime.controller.follow({ address: { kind: 'session', sessionId: owned.sessionId }, assistantStream: true,
          maxMessages: 50, turnWindow: { minMessages: 50, minTurns: 2 } }, abort.signal);
        void (async () => {
          let failure = 'DISCONNECTED';
          try { for await (const frame of feed) normalize(frame); }
          catch (e) { failure = code(e); }
          finally {
            if (streams.get(input.subscription) === abort) streams.delete(input.subscription);
            if (!abort.signal.aborted) send({ type: 'stream-closed', subscription: input.subscription, code: failure });
          }
        })();
        value = { accepted: true };
      } else if (method === 'unfollow') { streams.get(input.subscription)?.abort(); streams.delete(input.subscription); value = { accepted: true }; }
      else if (method === 'recoverySnapshot') {
        if (Object.keys(input).sort().join(',') !== 'sessionId' || input.sessionId !== owned.sessionId) fail('INVALID_REQUEST');
        value = await inspectRuntimeRecovery(runtime.ctx, owned.sessionId, mode, root);
      }
      else if (method === 'page') {
        if (Object.keys(input).sort().join(',') !== 'beforeSeq,maxMessages,sessionId' || !Number.isSafeInteger(input.beforeSeq)
          || input.beforeSeq < 1 || !Number.isSafeInteger(input.maxMessages) || input.maxMessages < 1 || input.maxMessages > 50) fail('INVALID_REQUEST');
        const beforeSeq = input.beforeSeq;
        const raw = await runtime.controller.page({ address: { kind: 'session', sessionId: owned.sessionId },
          throughSeq: beforeSeq - 1, beforeSeq, maxMessages: input.maxMessages }, new AbortController().signal);
        const history = pageMessages(raw.records, { beforeSeq });
        if (raw.hasMore === true && history.nextBeforeSeq === null) fail('STREAM_PROTOCOL');
        value = { messages: history.messages, truncated: history.truncated, beforeSeq: history.nextBeforeSeq, hasMore: raw.hasMore === true };
      }
      else if (method === 'prompt') {
        const req = request({ hostId: owned.hostId, sessionId: input.sessionId, requestId: input.requestId, text: input.text });
        if (!streams.size || admitting || busyRequest) fail('HOST_BUSY');
        admitting = true; busyRequest = req.requestId;
        try {
          value = await runtime.controller.prompt({ sessionId: req.sessionId, requestId: req.requestId, mode: 'queue', content: [{ type: 'text', text: req.text }] }, new AbortController().signal);
        } finally { admitting = false; }
      } else if (method === 'cancel') {
        if (input.requestId !== busyRequest) fail('HOST_BUSY');
        value = runtime.controller.cancel({ sessionId: input.sessionId });
      } else if (method === 'inspect') value = inspectEvents(await events(), input.requestId);
      else fail('PERMISSION_DENIED');
    }
    send({ type: 'reply', id, ok: true, value });
  } catch (e) { send({ type: 'reply', id, ok: false, code: code(e) }); }
});
(async () => {
  owned = owner(root,false,mode);
  lock = net.createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => {
    lock.once('error', e => reject(Object.assign(new Error('HOST_LOCKED'), { code: e.code === 'EADDRINUSE' ? 'HOST_LOCKED' : 'HOST_ERROR' })));
    lock.listen(lockAddress(root), resolve);
  });
  validateTree(root);
  // The named pipe is an OS lifetime lock only; commands use inherited private
  // IPC. Real chat permits only the configured Chat Completions destination.
  send({type:'initialize-request'});
  const init=await initialized; let modelConfig=init.modelConfig; toolSpecs=init.tools;
  if(mode==='real-chat')modelConfig=require('./model-config.cjs').validate(modelConfig);
  const network=require('./model-network.cjs').installModelNetwork(mode==='real-chat'?modelConfig.baseURL:null);
  for (const name of ['home', 'workspace', 'tmp', 'user', 'appdata', 'local']) directory(path.join(root, name), true);
  runtime = await bootOfficial({ root, nonce, sessionId: owned.sessionId, modelConfig, recovery, expectedDigest, expectedJournalDigest, mode,
    tools: recovery ? [] : toolSpecs, toolExecutor: async (name, input, execution = {}) => {
      if (stopping || !process.connected) fail('DISCONNECTED');
      if (toolPending.size >= 16) fail('HOST_BUSY');
      if (execution.signal?.aborted) fail('CANCELLED');
      const id = require('node:crypto').randomUUID();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const pending = toolPending.get(id); if (!pending) return;
          toolPending.delete(id); pending.signal?.removeEventListener?.('abort', pending.onAbort);
          send({ type: 'tool-cancel', id });
          reject(Object.assign(new Error('TIMEOUT'), { code: 'TIMEOUT' }));
        }, 30000);
        const onAbort = () => {
          const pending = toolPending.get(id); if (!pending) return;
          toolPending.delete(id); clearTimeout(timer); pending.signal?.removeEventListener?.('abort', onAbort);
          send({ type: 'tool-cancel', id });
          reject(Object.assign(new Error('CANCELLED'), { code: 'CANCELLED' }));
        };
        const pending = { resolve, reject, timer, onAbort, signal: execution.signal };
        toolPending.set(id, pending);
        execution.signal?.addEventListener?.('abort', onAbort, { once: true });
        send({ type: 'tool-request', id, name, input,
          callId: typeof execution.callId === 'string' ? execution.callId : null,
          rootCallId: typeof execution.rootCallId === 'string' ? execution.rootCallId : null,
          requestId: busyRequest || null });
      });
    } }); modelConfig=undefined; stats = runtime.stats;
  if(mode==='real-chat')Object.defineProperty(stats,'modelCalls',{get:()=>network.requests});
  runtime.ctx.on('session/event', (session, event) => { if (session.id === owned.sessionId && event.type === 'turn/end') busyRequest = undefined; }, { global: true });
  send({ type: 'ready', hostId: owned.hostId, sessions: [owned.sessionId], mode, recovery: runtime.recovery || null });
})().catch(e => { send({ type: 'failed', code: code(e) }); process.exitCode = 1; setTimeout(() => process.exit(1), 20); });
