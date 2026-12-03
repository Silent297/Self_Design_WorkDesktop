const path = require('node:path');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { owner, lockAddress, validateTree, fail } = require('./host-storage.cjs');
const { request, createRequestJournal } = require('./request-journal.cjs');
const { journalDigest } = require('./recovery-summary.cjs');
const { openSessionStore } = require('./standalone-store.cjs');
const { createModel, createSyntheticModel } = require('./standalone-model.cjs');
const { installModelNetwork } = require('./model-network.cjs');

const [root, nonce, mode, recoveryMode, expectedDigest, expectedJournal] = process.argv.slice(2);
const port = process.parentPort;
if (!port || !root || !/^[a-f0-9-]{36}$/.test(nonce ?? '')) process.exit(1);
const send = message => port.postMessage({ ...message, nonce });
const safeCode = error => typeof error?.code === 'string' && /^[A-Z_]{1,60}$/.test(error.code) ? error.code : 'HOST_ERROR';
const MAX_STEPS = 6, MAX_TOOLS = 16, MAX_CONTEXT = 256 * 1024;
const stats = { modelCalls: 0, toolBodies: 0, toolErrors: 0, blockedTools: 0, toolsBefore: [] };

let owned, store, lock, modelStep, budget, definitions, subscription, active, stopping = false;
let initialize;
const initialized = new Promise(resolve => { initialize = resolve; });
const toolReplies = new Map();

function frame(data) {
  if (subscription) send({ type: 'frame', subscription, frame: { sessionId: owned.sessionId, ...data } });
}

function callTool(call, requestId, step, index, signal) {
  if (!definitions.has(call.toolName)) {
    stats.blockedTools++;
    return Promise.resolve({ type: 'error-text', value: 'PERMISSION_DENIED' });
  }
  const input = call.input;
  if (!input || typeof input !== 'object' || Array.isArray(input) || Buffer.byteLength(JSON.stringify(input)) > 65536) {
    stats.toolErrors++;
    return Promise.resolve({ type: 'error-text', value: 'VALIDATION_ERROR' });
  }
  signal.throwIfAborted();
  const id = randomUUID();
  const callId = requestId + ':' + step + ':' + index;
  // The model-supplied ID links prompt messages. The broker's idempotency key
  // belongs to the host and cannot be chosen or reused by a model.
  stats.toolBodies++;
  return new Promise((resolve, reject) => {
    const complete = (message) => {
      toolReplies.delete(id);
      signal.removeEventListener('abort', cancel);
      if (message.ok) resolve({ type: 'json', value: message.value ?? null });
      else {
        stats.toolErrors++;
        resolve({ type: 'error-text', value: safeCode(message) });
      }
    };
    const cancel = () => {
      toolReplies.delete(id);
      send({ type: 'tool-cancel', id });
      reject(signal.reason);
    };
    toolReplies.set(id, complete);
    signal.addEventListener('abort', cancel, { once: true });
    send({ type: 'tool-request', id, name: call.toolName, input, callId, rootCallId: callId, requestId });
  });
}

async function run(input, signal) {
  const { requestId, text } = input;
  const turn = [{ role: 'user', content: text }];
  const history = store.modelHistory(Math.max(0, budget - Buffer.byteLength(text)));
  let visible = '', outcome = 'failed', toolCount = 0;
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      signal.throwIfAborted();
      stats.modelCalls++;
      const model = await modelStep({
        messages: [...history, ...turn],
        signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
        onDelta(text) {
          if (visible.length + text.length > 262144) fail('HOST_ERROR');
          visible += text;
          frame({ type: 'delta', requestId, text });
        },
      });
      signal.throwIfAborted();
      turn.push(...model.messages);
      if (Buffer.byteLength(JSON.stringify(turn)) > MAX_CONTEXT) fail('HOST_ERROR');
      if (!model.calls.length) { outcome = 'completed'; break; }
      toolCount += model.calls.length;
      if (step === MAX_STEPS - 1 || toolCount > MAX_TOOLS ||
          new Set(model.calls.map(call => call.toolCallId)).size !== model.calls.length) fail('HOST_ERROR');
      const results = [];
      for (const call of model.calls) {
        signal.throwIfAborted();
        if (typeof call.toolCallId !== 'string' || !call.toolCallId || call.toolCallId.length > 200) fail('HOST_ERROR');
        frame({ type: 'event', ...store.record(requestId, 'tool/call', { callId: call.toolCallId, name: call.toolName }) });
        const output = await callTool(call, requestId, step, results.length, signal);
        signal.throwIfAborted();
        const message = { type: 'tool-result', toolCallId: call.toolCallId, toolName: call.toolName, output };
        frame({ type: 'event', ...store.record(requestId, 'tool/result', { message }) });
        results.push(message);
      }
      turn.push({ role: 'tool', content: results });
    }
  } catch {
    if (signal.aborted) outcome = 'aborted';
  }
  const frames = store.finish(requestId, outcome, visible, outcome === 'completed' ? turn : null);
  active = null;
  for (const event of frames) frame({ type: 'event', ...event });
}

function fatal(error) {
  send({ type: 'failed', code: safeCode(error) });
  process.exit(1);
}

async function stop() {
  if (stopping) return;
  stopping = true;
  active?.controller.abort();
  try { await active?.done; store?.close(); }
  finally { lock?.close(); process.exit(0); }
}

function dispatch(method, input) {
  if (stopping || !store || owner(root, false, mode).hostId !== owned.hostId) fail('DISCONNECTED');
  if (method === 'diagnostics') return { ...stats, mode, busy: Boolean(active) };
  if (input.sessionId !== owned.sessionId) fail('INVALID_SESSION');
  if (method === 'recoverySnapshot') return store.recovery();
  if (method === 'inspect') return store.inspect(input.requestId);
  if (method === 'page') {
    if (!Number.isSafeInteger(input.beforeSeq) || input.beforeSeq < 1 ||
        !Number.isSafeInteger(input.maxMessages) || input.maxMessages < 1 || input.maxMessages > 50) fail('INVALID_REQUEST');
    return store.page(input.beforeSeq, input.maxMessages);
  }
  if (method === 'follow') {
    if (subscription || !/^[a-f0-9-]{36}$/.test(input.subscription ?? '')) fail('HOST_BUSY');
    const cursor = store.cursor();
    const page = store.page(cursor + 1, 50);
    subscription = input.subscription;
    frame({ type: 'snapshot', cursor, messages: page.messages, truncated: page.truncated,
      historyBefore: page.beforeSeq, hasMore: page.hasMore });
    return { accepted: true };
  }
  if (method === 'unfollow') {
    if (subscription === input.subscription) subscription = null;
    return { accepted: true };
  }
  if (method === 'cancel') {
    if (!active || active.requestId !== input.requestId) fail('HOST_BUSY');
    active.controller.abort();
    return { accepted: true };
  }
  if (method !== 'prompt' || recoveryMode === 'inspect') fail('PERMISSION_DENIED');
  if (!subscription || active) fail('HOST_BUSY');
  const admitted = request({ ...input, hostId: owned.hostId });
  const events = store.admit(admitted);
  if (events) {
    const controller = new AbortController();
    active = { requestId: admitted.requestId, controller };
    for (const event of events) frame({ type: 'event', ...event });
    active.done = Promise.resolve().then(() => run(admitted, controller.signal)).catch(fatal);
  }
  return { accepted: true };
}

port.on('close', () => { void stop(); });
port.on('message', ({ data: message }) => {
  if (message?.nonce !== nonce) return;
  if (message.type === 'initialize' && initialize) {
    const resolve = initialize;
    initialize = null;
    resolve(message);
    return;
  }
  if (message.type === 'tool-reply') { toolReplies.get(message.id)?.(message); return; }
  if (message.type === 'stop') { void stop(); return; }
  if (message.type !== 'call') return;
  try {
    if (!/^[a-f0-9-]{36}$/.test(message.id ?? '') || JSON.stringify(message.input).length > 65536) fail('INVALID_REQUEST');
    send({ type: 'reply', id: message.id, ok: true, value: dispatch(message.method, message.input) });
  } catch (error) {
    send({ type: 'reply', id: message.id, ok: false, code: safeCode(error) });
  }
});

async function setup() {
  owned = owner(root, false, mode);
  lock = net.createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => {
    lock.once('error', error => reject(Object.assign(new Error('Host lock failed'), {
      code: error.code === 'EADDRINUSE' ? 'HOST_LOCKED' : 'HOST_ERROR',
    })));
    lock.listen(lockAddress(root), resolve);
  });
  validateTree(root);
  store = openSessionStore(root);
  let summary = store.recovery();
  if (recoveryMode === 'repair') {
    const pending = createRequestJournal(path.join(root, 'requests')).unsettled(owned.hostId, owned.sessionId);
    if (summary.digest !== expectedDigest || journalDigest(pending) !== expectedJournal) fail('RECOVERY_CHANGED');
    if (!summary.unclosed) fail('RECOVERY_NOT_NEEDED');
  }
  if (summary.unclosed && recoveryMode !== 'inspect') {
    store.finish(store.openRequest(), 'interrupted', '', null);
    summary = { ...store.recovery(), repaired: true, repairedEvents: 1 };
  }
  send({ type: 'initialize-request' });
  const options = await initialized;
  definitions = new Set(options.tools.map(tool => tool.name));
  if (mode === 'real-chat') {
    const config = require('./model-config.cjs').validate(options.modelConfig);
    installModelNetwork(config.baseURL);
    budget = Math.min(MAX_CONTEXT, Math.max(0, config.contextWindow - config.maxTokens) * 2);
    modelStep = createModel(config, options.tools);
  } else {
    budget = MAX_CONTEXT;
    modelStep = createSyntheticModel();
  }
  send({ type: 'ready', hostId: owned.hostId, sessions: [owned.sessionId], mode, recovery: summary });
}

setup().catch(fatal);
