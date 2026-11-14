// Main-process-only core. The host adapter must own its isolated runtime and
// normalize verified DSH events. Never construct this from a pasted Gateway URL.
const { identity, request } = require('./request-journal.cjs');
const { recentMessages } = require('./recent-messages.cjs');
const fail = code => { throw Object.assign(new Error(code), { code }); };
const TERMINAL = new Set(['completed', 'aborted', 'failed']);
const CODES = new Set(['INVALID_REQUEST', 'INVALID_HOST', 'INVALID_SESSION', 'INVALID_EVIDENCE',
  'JOURNAL_UNSAFE', 'JOURNAL_CORRUPT', 'JOURNAL_REPLACED', 'JOURNAL_CONFLICT', 'JOURNAL_INCOMPLETE', 'JOURNAL_LIMIT',
  'REQUEST_MISMATCH', 'REQUEST_BUSY', 'REQUEST_UNKNOWN', 'SESSION_BUSY', 'DISPOSED', 'DISCONNECTED',
  'STREAM_SESSION_MISMATCH', 'STREAM_PROTOCOL', 'STREAM_LIMIT', 'STREAM_GAP', 'TIMEOUT', 'CONNECTION_FAILED',
  'NOT_RUNNING', 'CANCEL_PENDING', 'CANCEL_UNKNOWN', 'NO_REQUEST', 'STORAGE_ERROR', 'CONVERSATION_ERROR']);
const safeCode = (error, fallback = 'CONVERSATION_ERROR') => CODES.has(error?.code) ? error.code
  : ['ENOSPC', 'EACCES', 'EPERM', 'EIO', 'EROFS', 'ENOENT', 'EBUSY', 'EMFILE'].includes(error?.code) ? 'STORAGE_ERROR' : fallback;
function createControlledConversation({ host, journal, changed = () => {}, timeoutMs = 10000 }) {
  identity({ hostId: host?.id, sessionId: 'validation', requestId: 'validation' });
  if (!Array.isArray(host.sessions) || !host.sessions.length || host.sessions.length > 2000
    || !['follow', 'prompt', 'cancel', 'inspect'].every(k => typeof host[k] === 'function')
    || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) fail('INVALID_HOST');
  const sessions = new Set(host.sessions);
  for (const sessionId of sessions) identity({ hostId: host.id, sessionId, requestId: 'validation' });
  const hostId = host.id;
  let epoch = 0, subscription, disposed = false, dispatching = false, canceling = false, inspecting = false, cancelTransport = false;
  let state = { status: 'idle', sessionId: null, cursor: -1, run: 'idle', requestId: null,
    admission: null, liveText: '', lastMessage: null, messages: [], historyTruncated: false, error: null };
  const pending = () => state.requestId && !TERMINAL.has(state.run);
  const snapshot = () => structuredClone({ ...state, canSend: !disposed && state.status === 'ready' && !pending() && !dispatching && !inspecting && !canceling && !cancelTransport && state.run !== 'conflict',
    canCancel: !disposed && state.status === 'ready' && !!pending() && !canceling && !cancelTransport && !inspecting && !['conflict', 'canceling'].includes(state.run) });
  const publish = () => changed(snapshot());
  const scope = () => ({ hostId, sessionId: state.sessionId, requestId: state.requestId });
  function bounded(value) {
    let timer;
    return Promise.race([Promise.resolve(value), new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('TIMEOUT'), { code: 'TIMEOUT' })), timeoutMs); })]).finally(() => clearTimeout(timer));
  }
  function closeFollow() { const old = subscription; subscription = null; try { old?.close(); } catch {} }
  function offline(code, current = epoch) {
    if (current !== epoch || disposed) return;
    state.status = 'offline'; state.error = code;
    if (pending() && state.run !== 'conflict') state.run = 'unknown';
    closeFollow(); publish();
  }
  function applyAdmission(value) {
    state.admission = value.status;
    if (value.status === 'conflict') state.run = 'conflict';
    else if (value.status === 'completed') { state.run = value.outcome; state.liveText = ''; }
    else if (value.status === 'unknown') state.run = 'unknown';
    else if (!TERMINAL.has(state.run) && state.run !== 'canceling') state.run = 'running';
  }
  function frame(value, current) {
    if (current !== epoch || disposed || !['opening', 'ready'].includes(state.status)) return;
    try {
      if (value?.sessionId !== state.sessionId) fail('STREAM_SESSION_MISMATCH');
      if (value.type === 'snapshot') {
        if (state.status !== 'opening' || !Number.isSafeInteger(value.cursor) || value.cursor < -1) fail('STREAM_PROTOCOL');
        const history = recentMessages(value.messages || []);
        if (history.messages.some(m=>m.seq > value.cursor)) fail('STREAM_PROTOCOL');
        state.messages = history.messages; state.historyTruncated = !!value.truncated || history.truncated;
        state.lastMessage = state.messages.at(-1) || null;
        state.cursor = value.cursor; state.status = 'ready';
      } else {
        if (state.status !== 'ready') fail('STREAM_PROTOCOL');
        if (value.type === 'delta') {
          if (typeof value.text !== 'string' || !value.text.isWellFormed() || value.text.length > 65536) fail('STREAM_PROTOCOL');
          // An uncorrelated chunk must never be attached to the current request.
          if (value.requestId !== state.requestId || !pending()) return;
          if (state.liveText.length + value.text.length > 262144) fail('STREAM_LIMIT');
          state.liveText += value.text;
        } else if (value.type === 'event') {
          if (!Number.isSafeInteger(value.seq) || value.seq !== state.cursor + 1) fail('STREAM_GAP');
          state.cursor = value.seq;
          if (['user/message', 'assistant/message'].includes(value.kind)) {
            if (typeof value.text !== 'string' || !value.text.isWellFormed() || value.text.length > 262144) fail('STREAM_LIMIT');
            state.lastMessage = { seq: value.seq, role: value.kind === 'user/message' ? 'user' : 'assistant', text: value.text };
            const history = recentMessages([...state.messages, state.lastMessage]);
            state.messages = history.messages; state.historyTruncated ||= history.truncated;
            if (value.kind === 'assistant/message' && value.requestId === state.requestId) state.liveText = '';
          } else if (value.kind === 'turn/end' && value.requestId === state.requestId) {
            if (!TERMINAL.has(value.outcome)) fail('STREAM_PROTOCOL');
            applyAdmission(journal.terminal(scope(), value.outcome));
          }
        } else fail('STREAM_PROTOCOL');
      }
      publish();
    } catch (e) { offline(safeCode(e, 'STREAM_PROTOCOL'), current); }
  }
  async function guarded(fn) {
    const operation = { epoch };
    try { if (disposed) fail('DISPOSED'); return { ok: true, data: await fn(operation) }; }
    catch (e) {
      const code = safeCode(e);
      if (operation.epoch === epoch && !disposed) { state.error = code; publish(); }
      return { ok: false, error: { code }, data: snapshot() };
    }
  }
  return {
    snapshot,
    // Reopening the SAME uncertain request reconnects and reconciles; it never resends.
    open(sessionId) { return guarded(async operation => {
      if (!sessions.has(sessionId)) fail('INVALID_SESSION');
      if (dispatching || inspecting || canceling || cancelTransport || state.status === 'opening' || (pending() && sessionId !== state.sessionId)) fail('SESSION_BUSY');
      const outstanding = journal.unsettled(hostId, sessionId);
      const current = ++epoch; closeFollow();
      operation.epoch = current;
      state = { status: 'opening', sessionId, cursor: -1, run: outstanding.length ? 'unknown' : 'idle',
        requestId: outstanding.length === 1 ? outstanding[0].requestId : null, admission: outstanding[0]?.status || null,
        liveText: '', lastMessage: null, messages: [], historyTruncated: false, error: null };
      if (outstanding.length > 1 || outstanding[0]?.status === 'conflict') state.run = 'conflict';
      publish();
      let ready, failed;
      const first = new Promise((resolve, reject) => { ready = resolve; failed = reject; });
      // Attach handlers immediately, including when follow() throws synchronously.
      first.catch(() => {});
      const opening = Promise.resolve().then(() => {
        if (current !== epoch || disposed) fail('DISCONNECTED');
        return host.follow({ sessionId,
        onFrame(value) { frame(value, current); if (current !== epoch || state.status === 'offline') failed(Object.assign(new Error('STREAM_PROTOCOL'), { code: state.error || 'DISCONNECTED' })); else if (state.status === 'ready') ready(); },
        onClose() { offline('DISCONNECTED', current); failed(Object.assign(new Error('DISCONNECTED'), { code: 'DISCONNECTED' })); },
        });
      }).then(next => {
        if (!next || typeof next.close !== 'function') fail('INVALID_HOST');
        if (current !== epoch || disposed || state.status === 'offline') { next.close(); fail('DISCONNECTED'); }
        subscription = next;
      });
      try { await bounded(Promise.all([opening, first])); if (current !== epoch || disposed || state.status !== 'ready') fail('DISCONNECTED'); }
      catch (e) { offline(safeCode(e, 'CONNECTION_FAILED'), current); throw e; }
      return snapshot();
    }); },
    send(input) { return guarded(async () => {
      const value = request({ hostId, sessionId: state.sessionId, ...input });
      // Scope is selected by the main process; callers cannot override it.
      if (value.hostId !== hostId || value.sessionId !== state.sessionId || Object.keys(input).sort().join(',') !== 'requestId,text') fail('INVALID_REQUEST');
      if (state.status !== 'ready') fail('DISCONNECTED');
      if (dispatching || inspecting || cancelTransport || (pending() && state.requestId !== value.requestId) || state.run === 'conflict') fail('SESSION_BUSY');
      const unresolved = journal.unsettled(hostId, state.sessionId);
      if (unresolved.some(x => x.requestId !== value.requestId)) fail('REQUEST_UNKNOWN');
      const current = epoch, prior = structuredClone(state); let receipt;
      const samePending = pending() && state.requestId === value.requestId;
      state.requestId = value.requestId; if (!samePending) { state.run = 'sending'; state.liveText = ''; }
      state.error = null; dispatching = true; publish();
      try {
        receipt = await journal.submit(value, req => bounded(host.prompt({ sessionId: req.sessionId, requestId: req.requestId, text: req.text })));
        if (current === epoch && !disposed) { applyAdmission(receipt); if (state.status !== 'ready' && !TERMINAL.has(state.run)) state.run = 'unknown'; }
      } catch (e) { if (current === epoch && !disposed) { if (e.code === 'REQUEST_MISMATCH') state = prior; else if (!TERMINAL.has(state.run)) state.run = 'unknown'; } throw e; }
      finally { dispatching = false; publish(); }
      return { ...receipt, ...snapshot() };
    }); },
    cancel() { return guarded(async () => {
      if (state.status !== 'ready' || !pending() || state.run === 'conflict') fail('NOT_RUNNING');
      if (canceling || cancelTransport || inspecting) fail('REQUEST_BUSY');
      if (state.run === 'canceling') fail('CANCEL_PENDING');
      const current = epoch, selected = scope(); canceling = true; state.run = 'canceling'; publish();
      try {
        // A timed-out session-wide cancel might still arrive late. Hold the send
        // barrier until its transport settles, even if a terminal event appears.
        cancelTransport = true;
        const transport = Promise.resolve().then(() => host.cancel({ sessionId: selected.sessionId, requestId: selected.requestId }))
          .finally(() => { cancelTransport = false; publish(); });
        const response = await bounded(transport);
        if (response?.accepted !== true) fail('CANCEL_UNKNOWN');
        // An accepted cancel is not proof of a terminal event.
      } catch (e) { if (current === epoch && !disposed && !TERMINAL.has(state.run)) state.run = 'unknown'; throw e; }
      finally { canceling = false; publish(); }
      return snapshot();
    }); },
    reconcile() { return guarded(async () => {
      if (state.status !== 'ready' || !state.requestId) fail('NO_REQUEST');
      if (dispatching || inspecting || canceling) fail('REQUEST_BUSY');
      const current = epoch, selected = scope(); inspecting = true;
      try {
        const value = await bounded(journal.reconcile(selected, req => bounded(host.inspect(req))));
        if (current === epoch && !disposed) applyAdmission(value);
      } finally { inspecting = false; publish(); }
      return snapshot();
    }); },
    disconnect() {
      if (disposed) return; epoch++; closeFollow(); state.status = 'offline';
      if (pending() && state.run !== 'conflict') state.run = 'unknown'; publish();
    },
    dispose() {
      if (disposed) return; disposed = true; epoch++; closeFollow(); state = { ...state, status: 'disposed', liveText: '', lastMessage: null, messages: [] }; publish();
    },
  };
}
module.exports = { createControlledConversation };
