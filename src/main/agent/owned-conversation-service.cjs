// Main-process composition only. Roots and factories must never come from renderer input.
const path = require('node:path');
const { startOwnedHost } = require('./owned-host.cjs');
const { createRequestJournal } = require('./request-journal.cjs');
const { createControlledConversation } = require('./controlled-conversation.cjs');
const error = code => ({ ok: false, error: { code } });
function createOwnedConversationService({ root, changed = () => {}, startHost = startOwnedHost, mode = 'synthetic-validation', getModelConfig, scopedRoot = false }) {
  root = path.resolve(root);
  let host, core, starting, closing, streamedRequest;
  let phase = 'disconnected', lastError = null;
  const snapshot = () => {
    const state = core?.snapshot();
    return { mode, phase, error: lastError, hostId: host?.id ?? null, sessions: host ? [...host.sessions] : [],
      conversation: state ? { ...state, canCancel: state.canCancel && streamedRequest === state.requestId } : null };
  };
  const publish = () => { try { changed(snapshot()); } catch {} };
  async function cleanup() {
    core?.dispose(); core = undefined;
    const old = host; host = undefined; streamedRequest = undefined;
    if (old) await old.close();
  }
  return Object.freeze({
    snapshot,
    connect(input) {
      if (!input || Object.keys(input).join(',') !== 'mode' || input.mode !== mode) return Promise.resolve(error('INVALID_REQUEST'));
      if (starting || closing || host) return Promise.resolve(error('SERVICE_BUSY'));
      phase = 'connecting'; lastError = null; publish();
      starting = (async () => {
        try {
          let hostRoot=root,modelConfig;
          if(mode==='real-chat'){
            modelConfig=require('./model-config.cjs').validate(getModelConfig?.());
            const {apiKey,...route}=modelConfig;
            if (!scopedRoot) hostRoot=path.join(root,require('./host-storage.cjs').hash(JSON.stringify(route)));
          }
          host = await startHost({ root:hostRoot, mode: input.mode, ...(modelConfig?{modelConfig}:{}) });
          if (closing) return error('SERVICE_CLOSING');
          core = createControlledConversation({ host, journal: createRequestJournal(path.join(hostRoot, 'requests')),
            changed(state) { if (state.liveText) streamedRequest = state.requestId; publish(); } });
          const result = await core.open(host.sessions[0]);
          if (!result.ok) { await cleanup(); phase = 'disconnected'; return result; }
          phase = 'connected'; publish(); return { ok: true, data: snapshot() };
        } catch (e) {
          await cleanup();
          lastError = e?.code === 'HOST_RECOVERY_REQUIRED' ? 'HOST_RECOVERY_REQUIRED' : 'HOST_CONNECTION_FAILED';
          phase = lastError === 'HOST_RECOVERY_REQUIRED' ? 'recovery-required' : 'disconnected';
          publish(); return error(lastError);
        } finally { starting = undefined; }
      })();
      return starting;
    },
    async call(method, input = {}) {
      if (!['send', 'cancel', 'reconcile'].includes(method) || !input || typeof input !== 'object' || Array.isArray(input)) return error('INVALID_REQUEST');
      if (method !== 'send' && Object.keys(input).length) return error('INVALID_REQUEST');
      if (!core || starting || closing || phase !== 'connected') return error('DISCONNECTED');
      // Official cancel preserves inbox. Until queue removal exists, expose it
      // only after correlated text proves this request has begun generating.
      if (method === 'cancel' && !snapshot().conversation.canCancel) return error('CANCEL_NOT_STREAMING');
      return method === 'send' ? core.send(input) : core[method]();
    },
    close() {
      if (closing) return closing;
      phase = 'closing'; publish();
      closing = Promise.resolve().then(async () => {
        if (starting) await starting;
        await cleanup(); phase = 'disconnected'; lastError = null; publish();
      }).finally(() => { closing = undefined; });
      return closing;
    },
  });
}
module.exports = { createOwnedConversationService };
