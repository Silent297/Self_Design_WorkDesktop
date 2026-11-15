const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const path = require('node:path'), { fork } = require('node:child_process'), { randomUUID } = require('node:crypto');
const { owner, directory, hash, fail } = require('./host-storage.cjs');
const EXE = 'D:\\DSHDesktop\\Official\\DeepSeek Harness.exe';
const ARCHIVE_SHA256 = 'e1b6f25fa937da98086c3e77af77aa14791105963c4d337a1c42179d232c6915';
function workerPath(directoryName = __dirname) {
  const parts = directoryName.split(path.sep), index = parts.lastIndexOf('app.asar');
  if (index >= 0) parts[index] = 'app.asar.unpacked';
  return path.join(parts.join(path.sep), 'host-worker.cjs');
}
function environment(root) {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  return { SystemRoot: systemRoot, WINDIR: systemRoot, ComSpec: path.join(systemRoot, 'System32/cmd.exe'),
    PATH: path.join(systemRoot, 'System32'), TEMP: path.join(root, 'tmp'), TMP: path.join(root, 'tmp'),
    USERPROFILE: path.join(root, 'user'), HOME: path.join(root, 'user'), APPDATA: path.join(root, 'appdata'), LOCALAPPDATA: path.join(root, 'local'),
    ELECTRON_RUN_AS_NODE: '1', DSH_HOME: path.join(root, 'home'), DSH_TELEMETRY_DISABLED: '1' };
}
function forkWorker(root, nonce, mode, recovery = '', expectedDigest = '', expectedJournalDigest = '') {
  const child = fork(workerPath(), [root, nonce, mode, recovery, expectedDigest, expectedJournalDigest], { execPath: EXE, execArgv: [],
    cwd: path.toNamespacedPath(root), env: environment(root), windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  let finish;const exit=new Promise(resolve=>{finish=resolve;});
  child.once('close',finish);
  // Windows can leave the inherited IPC pipe open when spawn fails before a
  // child exists, without ever emitting close. Only this no-PID failure is
  // terminal without close; a successfully spawned child must really exit.
  child.on('error', () => { if (!child.pid) { try { child.disconnect(); } catch {} finish(); } });
  return {child,exit};
}
async function startOwnedHost({ root, mode, modelConfig, timeoutMs = 30000, recovery = null, expectedDigest = null, expectedJournalDigest = null, tools = [], toolExecutor = null, onClosed = null, onToolReply = null }) {
  if (process.platform !== 'win32' || !['synthetic-validation','real-chat'].includes(mode) || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) fail('INVALID_HOST');
  if (recovery !== null && !['inspect', 'repair'].includes(recovery)) fail('INVALID_RECOVERY');
  if (recovery === 'repair' && (!/^[a-f0-9]{64}$/.test(expectedDigest || '') || !/^[a-f0-9]{64}$/.test(expectedJournalDigest || ''))) fail('INVALID_RECOVERY');
  if (!Array.isArray(tools) || tools.length > 16 || (tools.length && typeof toolExecutor !== 'function')) fail('INVALID_HOST');
  if (recovery !== 'repair' && (expectedDigest !== null || expectedJournalDigest !== null)) fail('INVALID_RECOVERY');
  if(mode==='real-chat')modelConfig=require('./model-config.cjs').validate(modelConfig);
  else if(modelConfig!==undefined)fail('INVALID_HOST');
  root = path.resolve(root); const own = owner(root, true, mode), rootId = directory(root);
  if (hash(fs.readFileSync(path.join(path.dirname(EXE), 'resources/app.asar'))) !== ARCHIVE_SHA256) fail('INSTALL_UNSUPPORTED');
  const nonce = randomUUID(), pending = new Map(), subscriptions = new Map(), toolControllers = new Map(), toolRequests = new Map();
  const observeToolReply = (request, reply) => {
    if (typeof onToolReply !== 'function') return;
    try {
      const snapshot = {
        request: request ? { name: request.name, input: structuredClone(request.input), callId: request.callId, requestId: request.requestId } : null,
        reply: reply.ok ? { ok: true, value: structuredClone(reply.value) } : { ok: false, code: reply.code },
      };
      onToolReply(snapshot);
    } catch {}
  }; let ready = false, closed = false, stopping = false, recoverySummary = null;
  const {child,exit} = forkWorker(root, nonce, mode, recovery || '', expectedDigest || '', expectedJournalDigest || '');
  function rejectAll() {
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(Object.assign(new Error('DISCONNECTED'), { code: 'DISCONNECTED' })); } pending.clear();
    for (const [id, entry] of toolControllers) { clearTimeout(entry.timer); entry.controller.abort(); toolControllers.delete(id); }
    toolRequests.clear();
    for (const sub of subscriptions.values()) sub.onClose(); subscriptions.clear();
  }
  void exit.then(() => { closed = true; ready = false; rejectAll(); });
  child.on('error', () => { rejectAll(); failed?.(Object.assign(new Error('HOST_ERROR'), { code: 'HOST_ERROR' })); child.kill(); });
  function send(message) { if (!child.connected || closed) fail('DISCONNECTED'); child.send({ ...message, nonce }, error => { if (error) child.kill(); }); }
  function call(method, input = {}) {
    if (!ready || stopping || closed || directory(root) !== rootId || owner(root,false,mode).hostId !== own.hostId) return Promise.reject(Object.assign(new Error('DISCONNECTED'), { code: 'DISCONNECTED' }));
    if (pending.size >= 16) return Promise.reject(Object.assign(new Error('HOST_BUSY'), { code: 'HOST_BUSY' }));
    return new Promise((resolve, reject) => {
      const id = randomUUID(), timer = setTimeout(() => { pending.delete(id); child.kill(); reject(Object.assign(new Error('TIMEOUT'), { code: 'TIMEOUT' })); }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try { send({ type: 'call', id, method, input }); } catch (e) { clearTimeout(timer); pending.delete(id); reject(e); }
    });
  }
  const allowed = new Set(['HOST_BUSY', 'HOST_LOCKED', 'HOST_RECOVERY_REQUIRED', 'HOST_STORAGE_UNSAFE', 'HOST_STORAGE_CORRUPT', 'HOST_STORAGE_LIMIT',
    'HOST_SERVICES_MISSING', 'HOST_TOOLS_PRESENT', 'HOST_NETWORK_DENIED', 'HOST_CONFIGURATION_DENIED', 'INVALID_REQUEST', 'INVALID_SESSION', 'HISTORY_LIMIT',
    'STREAM_PROTOCOL', 'STREAM_GAP', 'STREAM_REQUEST_AMBIGUOUS', 'STREAM_OUTCOME_UNKNOWN', 'PERMISSION_DENIED', 'DISCONNECTED', 'HOST_ERROR',
    'RECOVERY_NOT_FOUND', 'RECOVERY_LIMIT', 'RECOVERY_CHANGED', 'RECOVERY_CORRUPT', 'RECOVERY_PENDING', 'RECOVERY_NOT_NEEDED',
    'RECOVERY_FAILED', 'INVALID_RECOVERY', 'REQUEST_ABANDONED', 'CANCELLED', 'TIMEOUT', 'VALIDATION_ERROR', 'STALE_VERSION', 'EXTERNAL_CHANGE', 'NOT_FOUND', 'CONFLICT', 'AUTHORIZATION_STALE', 'MODEL_CONFIG_CHANGED', 'REQUEST_MISMATCH']);
  const safeCode = code => allowed.has(code) ? code : 'HOST_ERROR';
  let started, failed, initialized=false;
  const startup = new Promise((resolve, reject) => { started = resolve; failed = reject; });
  child.on('message', message => {
    if (message?.nonce !== nonce || JSON.stringify(message).length > 600000) { child.kill(); return; }
    if(message.type==='initialize-request'){if(initialized){child.kill();return;}initialized=true;send({type:'initialize',modelConfig,tools:recovery?[]:tools});modelConfig=undefined;}
    else if (message.type === 'ready') {
      if (ready || message.hostId !== own.hostId || message.mode !== mode || JSON.stringify(message.sessions) !== JSON.stringify([own.sessionId])) { child.kill(); return; }
      recoverySummary = message.recovery || null; ready = true; started();
    } else if (message.type === 'failed') { failed(Object.assign(new Error(safeCode(message.code)), { code: safeCode(message.code) })); child.kill(); }
    else if (message.type === 'reply') {
      const p = pending.get(message.id); if (!p) return; clearTimeout(p.timer); pending.delete(message.id);
      if (message.ok === true) p.resolve(message.value); else p.reject(Object.assign(new Error(safeCode(message.code)), { code: safeCode(message.code) }));
    } else if (message.type === 'tool-cancel') { const entry = toolControllers.get(message.id); if (entry) { clearTimeout(entry.timer); entry.controller.abort(); toolControllers.delete(message.id); } toolRequests.delete(message.id); return; }
    else if (message.type === 'tool-request') {
      const id = message.id;
      if (!/^[a-f0-9-]{36}$/.test(id || '') || typeof message.name !== 'string' || !message.name
        || JSON.stringify(message.input ?? {}).length > 65536 || !toolExecutor
        || (message.callId !== null && typeof message.callId !== 'string') || (message.requestId !== null && typeof message.requestId !== 'string')) { send({ type: 'tool-reply', id, ok: false, code: 'INVALID_REQUEST' }); return; }
      const controller = new AbortController();
      const timer = setTimeout(() => { const entry = toolControllers.get(id); if (entry && entry.controller === controller) { clearTimeout(timer); controller.abort(); toolControllers.delete(id); toolRequests.delete(id); send({ type: 'tool-reply', id, ok: false, code: 'TIMEOUT' }); } }, 30000);
      toolControllers.set(id, { controller, timer });
      toolRequests.set(id, { name: message.name, input: message.input ?? {}, callId: message.callId ?? null, requestId: message.requestId ?? null });
      Promise.resolve().then(() => toolExecutor({ hostId: own.hostId, sessionId: own.sessionId, mode, name: message.name, input: message.input ?? {},
          callId: message.callId, rootCallId: message.rootCallId, requestId: message.requestId, signal: controller.signal }))
        .then(value => {
          const entry = toolControllers.get(id); if (!entry || entry.controller !== controller) return; toolControllers.delete(id); clearTimeout(timer);
          const request = toolRequests.get(id);
          if (value && value.ok === false) { const code = safeCode(value.error?.code); send({ type: 'tool-reply', id, ok: false, code }); observeToolReply(request, { ok: false, code }); }
          else { send({ type: 'tool-reply', id, ok: true, value }); observeToolReply(request, { ok: true, value }); }
          toolRequests.delete(id);
        })
        .catch(error => { const entry = toolControllers.get(id); if (!entry || entry.controller !== controller) return; toolControllers.delete(id); clearTimeout(timer); const request = toolRequests.get(id), code = safeCode(error?.code); send({ type: 'tool-reply', id, ok: false, code }); observeToolReply(request, { ok: false, code }); toolRequests.delete(id); });
    } else if (message.type === 'frame') subscriptions.get(message.subscription)?.onFrame(message.frame);
    else if (message.type === 'stream-closed') { const sub = subscriptions.get(message.subscription); subscriptions.delete(message.subscription); sub?.onClose(); }
  });
  child.once('close', () => { failed(Object.assign(new Error('DISCONNECTED'), { code: 'DISCONNECTED' })); try { onClosed?.(); } catch {} });
  let startupTimer;
  try { await Promise.race([startup, new Promise((_, reject) => { startupTimer = setTimeout(() => { child.kill(); reject(Object.assign(new Error('TIMEOUT'), { code: 'TIMEOUT' })); }, timeoutMs); })]); }
  catch (e) { child.kill(); await exit; throw e; } finally { clearTimeout(startupTimer); }
  return Object.freeze({ id: own.hostId, pid: child.pid, sessions: Object.freeze([own.sessionId]), mode, recovery: recoverySummary,
    async follow({ sessionId, onFrame, onClose }) {
      if (subscriptions.size || sessionId !== own.sessionId) fail('HOST_BUSY');
      const subscription = randomUUID(); subscriptions.set(subscription, { onFrame, onClose });
      try { await call('follow', { sessionId, subscription }); }
      catch (e) { subscriptions.delete(subscription); throw e; }
      return { close() { if (!subscriptions.delete(subscription)) return; void call('unfollow', { sessionId, subscription }).catch(() => {}); } };
    },
    page(input) { return call('page', input); },
    recoverySnapshot(input) { return call('recoverySnapshot', input); },
    prompt(input) { return call('prompt', input); }, cancel(input) { return call('cancel', input); },
    inspect(input) { return call('inspect', input); }, diagnostics() { return call('diagnostics'); },
    async close({ force = false } = {}) {
      if (closed) return; if (stopping) return exit; stopping = true;
      if (force) child.kill(); else { try { send({ type: 'stop' }); } catch { child.kill(); } }
      const timer = setTimeout(() => child.kill(), 5000);
      try { await exit; } finally { clearTimeout(timer); }
    },
  });
}
module.exports = { startOwnedHost, environment, workerPath, forkWorker };
