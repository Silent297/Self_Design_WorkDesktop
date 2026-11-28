const path = require('node:path');
const { hash } = require('./host-storage.cjs');
const { validate } = require('./model-config.cjs');
const { createSessionCatalog } = require('./session-catalog.cjs');
const { createOwnedDesktop } = require('./owned-desktop.cjs');
const error = code => ({ ok: false, error: { code } });
const codes = new Set(['INVALID_REQUEST','INVALID_SESSION','INVALID_MODEL_CONFIG','SERVICE_BUSY','SERVICE_CLOSING',
  'SESSION_CREATE_MISMATCH','SESSION_CATALOG_CORRUPT','SESSION_CATALOG_UNSAFE','SESSION_CATALOG_LIMIT',
  'HOST_STORAGE_UNSAFE','HOST_STORAGE_CORRUPT','HOST_STORAGE_UNMANAGED','MODEL_CONFIG_CHANGED',
  'RECOVERY_NOT_FOUND','RECOVERY_LIMIT','RECOVERY_CHANGED','RECOVERY_CORRUPT','RECOVERY_PENDING','RECOVERY_NOT_NEEDED',
  'RECOVERY_FAILED','REQUEST_ABANDONED']);
function createSessionDesktop({ root, mode = 'synthetic-validation', getModelConfig, changed = () => {}, desktopFactory = createOwnedDesktop, startHost, toolBroker = null }) {
  root = path.resolve(root);
  let current, catalog, scope, selected = null, list = [], transition, closing, epoch = 0, lastError = null;
  const scopeMatches = () => { try { if (mode !== 'real-chat') return true; const { apiKey, ...route } = validate(getModelConfig?.()); return scope === hash(JSON.stringify(route)); } catch { return false; } };
  const canSelect = () => !!catalog && scopeMatches() && !transition && !closing && (!current?.snapshot().conversation || current.snapshot().conversation.canSend);
  const dropToolGrants = () => { try { toolBroker?.revokeMode?.(mode); } catch {} };
  const snapshot = () => ({ ...(current?.snapshot() || { mode, phase: 'disconnected', error: null, hostId: null, sessions: [], conversation: null }),
    ...(closing ? { phase: 'closing' } : transition ? { phase: 'connecting' } : {}),
    sessionList: list.map(r => ({ ...r })), selectedSessionId: selected, canSelectSession: canSelect(), sessionError: lastError });
  const publish = () => { try { changed(snapshot()); } catch {} };
  async function open(id) {
    if (!scopeMatches()) throw Object.assign(Error('MODEL_CONFIG_CHANGED'), { code: 'MODEL_CONFIG_CHANGED' });
    const target = catalog.resolve(id); // Validate before closing the current session.
    const generation = ++epoch;
    await current?.close(); current = undefined;
    if (closing) return error('SERVICE_CLOSING');
    if (!scopeMatches()) throw Object.assign(Error('MODEL_CONFIG_CHANGED'), { code: 'MODEL_CONFIG_CHANGED' });
    selected = id;
    current = desktopFactory({ root: target, mode, getModelConfig, scopedRoot: true, startHost, toolBroker,
      changed: () => { if (generation === epoch) publish(); } });
    const result = await current.call('connect', { mode });
    return result;
  }
  function operate(fn) {
    if (transition || closing) return Promise.resolve(error('SERVICE_BUSY'));
    transition = Promise.resolve().then(fn).catch(e => { lastError = codes.has(e?.code) ? e.code : 'SESSION_OPERATION_FAILED'; return error(lastError); })
      .finally(() => { transition = undefined; publish(); });
    lastError = null; publish(); return transition;
  }
  async function close() {
    if (closing) return closing;
    closing = Promise.resolve().then(async () => { if (transition) await transition; dropToolGrants(); ++epoch; await current?.close(); });
    publish();
    try { await closing; } finally { closing = undefined; publish(); }
  }
  return {
    snapshot, close,
    async call(method, input = {}) {
      let result;
      if (!input || typeof input !== 'object' || Array.isArray(input)) result = error('INVALID_REQUEST');
      else if (method === 'status' && !Object.keys(input).length) result = { ok: true };
      else if (method === 'disconnect' && !Object.keys(input).length) { await close(); result = { ok: true }; }
      else if (method === 'connect' && Object.keys(input).join(',') === 'mode' && input.mode === mode) {
        if (current?.snapshot().phase === 'connected') result = error('SERVICE_BUSY');
        else result = await operate(async () => {
          let scopeKey = 'synthetic', defaultRoot = root;
          if (mode === 'real-chat') { const { apiKey, ...route } = validate(getModelConfig?.()); scopeKey = hash(JSON.stringify(route)); defaultRoot = path.join(root, scopeKey); }
          const next = createSessionCatalog({ root: path.join(root + '-sessions', scopeKey), defaultRoot, mode });
          const nextList = next.list();
          if (scope !== scopeKey || !nextList.some(r => r.id === selected)) selected = nextList[0].id;
          catalog = next; scope = scopeKey; list = nextList;
          return open(selected);
        });
      } else if (['createSession','selectSession'].includes(method)) {
        if (!canSelect()) result = error('SERVICE_BUSY');
        else if (method === 'selectSession' && (Object.keys(input).join(',') !== 'sessionId' || !list.some(r => r.id === input.sessionId))) result = error('INVALID_SESSION');
        else result = await operate(async () => {
          dropToolGrants();
          let id = input.sessionId;
          if (method === 'createSession') { id = catalog.create(input).id; list = catalog.list(); }
          if (id === selected && current?.snapshot().phase === 'connected') return { ok: true };
          return open(id);
        });
      } else if (method === 'inspectRecovery') {
        if (Object.keys(input).length) result = error('INVALID_REQUEST');
        else if (transition || closing) result = error('SERVICE_BUSY');
        else result = await operate(() => current ? current.call('inspectRecovery', {}) : error('DISCONNECTED'));
      } else if (method === 'inspectCurrentRecovery') {
        if (Object.keys(input).length) result = error('INVALID_REQUEST');
        else if (transition || closing) result = error('SERVICE_BUSY');
        else result = await operate(() => current ? current.call('inspectCurrentRecovery', {}) : error('DISCONNECTED'));
      } else if (method === 'repairRecovery') {
        if (Object.keys(input).join(',') !== 'confirmation' || !input.confirmation || typeof input.confirmation !== 'object') result = error('INVALID_REQUEST');
        else result = await operate(() => current ? current.call('repairRecovery', { confirmation: input.confirmation }) : error('DISCONNECTED'));
      } else if (['send','cancel','reconcile','loadEarlier','abandon'].includes(method)) {
        if (['loadEarlier'].includes(method) && Object.keys(input).length) result = error('INVALID_REQUEST');
        else if (method === 'abandon' && (Object.keys(input).join(',') !== 'confirmation' || !input.confirmation || typeof input.confirmation !== 'object')) result = error('INVALID_REQUEST');
        else if (transition || closing) result = error('SERVICE_BUSY');
        else result = current ? await current.call(method, input) : error('DISCONNECTED');
      } else result = error('INVALID_REQUEST');
      return { ...result, data: snapshot() };
    },
  };
}
module.exports = { createSessionDesktop };
