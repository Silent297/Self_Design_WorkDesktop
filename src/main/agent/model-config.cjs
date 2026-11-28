const { randomUUID } = require('node:crypto');

const fail = () => { throw Object.assign(Error('INVALID_MODEL_CONFIG'),{code:'INVALID_MODEL_CONFIG'}); };
function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).sort().join(',') !== 'apiKey,baseURL,contextWindow,maxTokens,model') fail();
  if (typeof input.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(input.model)) fail();
  if (typeof input.apiKey !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(input.apiKey.trim())) fail();
  if (typeof input.baseURL !== 'string' || input.baseURL.length > 1024) fail();
  let url; try { url = new URL(input.baseURL); } catch { fail(); }
  const localHttp = url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if ((!localHttp && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash || !url.hostname || /[\s\\]/.test(input.baseURL)) fail();
  if (!Number.isSafeInteger(input.contextWindow) || input.contextWindow < 1024 || input.contextWindow > 2000000
    || !Number.isSafeInteger(input.maxTokens) || input.maxTokens < 1 || input.maxTokens > input.contextWindow) fail();
  return Object.freeze({model:input.model,baseURL:url.href.replace(/\/$/,''),contextWindow:input.contextWindow,maxTokens:input.maxTokens,apiKey:input.apiKey.trim()});
}
// Only explicit OpenAI-compatible chat-completions routes for this first batch.
function providerConfig(value) {
  const c=validate(value);
  return {providers:{'workbench-model':{api:'openai-completions',baseURL:c.baseURL,apiKeyEnv:'WORKBENCH_MODEL_KEY',models:[{id:c.model,input:['text'],contextWindow:c.contextWindow,maxTokens:c.maxTokens}],transport:'sse',timeoutMs:60000,streamIdleTimeoutMs:60000,retryPolicy:{mode:'normal',maxRetries:0}}}};
}
const empty = () => ({ version: 1, activeId: null, profiles: [] });
const validId = id => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
const MAX_PROFILES = 40;
function nameOf(name) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 160 || /[\x00-\x1f\x7f]/.test(name)) fail();
  return name.trim();
}
function publicProfile({ id, name, settings: { apiKey, ...settings } }) {
  return { id, name, ...settings, hasKey: true };
}
function fromStorage(value) {
  if (value?.version !== 1 || !Array.isArray(value.profiles) || value.profiles.length > MAX_PROFILES) fail();
  const profiles = value.profiles.map(profile => {
    if (!validId(profile?.id)) fail();
    return { id: profile.id, name: nameOf(profile.name), settings: validate(profile.settings) };
  });
  const ids = new Set(profiles.map(profile => profile.id));
  if (ids.size !== profiles.length || (profiles.length ? !ids.has(value.activeId) : value.activeId !== null)) fail();
  return { version: 1, activeId: value.activeId, profiles };
}
function createModelConfig({ store } = {}) {
  let current = empty(), revision = 0, storageError = null;
  function reload() {
    try {
      const saved = store?.load();
      if (saved && (!Number.isSafeInteger(saved.revision) || saved.revision < 1)) fail();
      current = saved ? fromStorage(saved.value) : empty();
      revision = saved?.revision ?? 0;
      storageError = null;
    } catch (error) {
      storageError = error.code === 'MODEL_STORAGE_UNAVAILABLE' ? error.code : 'MODEL_STORAGE_READ_FAILED';
    }
  }
  reload();
  const find = id => current.profiles.find(profile => profile.id === id);
  function snapshot() {
    const active = find(current.activeId);
    return { ...(active ? publicProfile(active) : { hasKey: false }), configured: !!active,
      activeId: current.activeId, profiles: current.profiles.map(publicProfile), storageError };
  }
  function save(next) {
    if (storageError) throw Object.assign(Error(storageError), { code: storageError });
    if (store) {
      try { revision = store.save(revision, next); }
      catch (error) {
        if (error.code === 'MODEL_CONFIG_CHANGED') reload();
        const code = ['MODEL_CONFIG_CHANGED', 'MODEL_STORAGE_UNAVAILABLE'].includes(error.code)
          ? error.code : 'MODEL_STORAGE_WRITE_FAILED';
        throw Object.assign(Error(code), { code });
      }
    }
    current = next;
  }
  function upsert(id, name, input) {
    const old = id ? find(id) : null;
    if ((id && !old) || (!old && current.profiles.length >= MAX_PROFILES)) fail();
    const keepKey = input.apiKey === '' && old;
    const settings = validate({ ...input, apiKey: keepKey ? old.settings.apiKey : input.apiKey });
    // Editing with an empty key field can reuse it only for the same endpoint.
    if (keepKey && settings.baseURL !== old.settings.baseURL) fail();
    const profile = { id: old?.id ?? randomUUID(), name: nameOf(name), settings };
    const profiles = old ? current.profiles.map(item => item.id === id ? profile : item) : [...current.profiles, profile];
    save({ ...current, activeId: current.activeId ?? profile.id, profiles });
  }
  function remove(id) {
    if (!find(id)) fail();
    const profiles = current.profiles.filter(profile => profile.id !== id);
    const activeId = current.activeId === id ? profiles[0]?.id ?? null : current.activeId;
    save({ ...current, activeId, profiles });
  }
  return {
    snapshot,
    // Only the main process hands credentials to its private worker.
    forWorker() { const active = find(current.activeId); return active ? structuredClone(active.settings) : null; },
    dispose() { current = empty(); },
    call(method, input = {}) {
      try {
        if (!input || typeof input !== 'object' || Array.isArray(input)) fail();
        if (method === 'configure') {
          const value = validate(input);
          upsert(current.activeId, input.model, value);
        } else if (method === 'save') {
          const { id, name, ...settings } = input;
          if (id !== undefined && !validId(id)) fail();
          upsert(id, name, settings);
        } else if (method === 'select' || method === 'remove') {
          if (Object.keys(input).join(',') !== 'id' || !validId(input.id) || !find(input.id)) fail();
          if (method === 'remove') remove(input.id);
          else if (current.activeId !== input.id) save({ ...current, activeId: input.id });
        } else if ((method === 'status' || method === 'clear') && !Object.keys(input).length) {
          if (method === 'clear' && current.activeId) remove(current.activeId);
        } else fail();
        return { ok: true, data: snapshot() };
      } catch (error) {
        return { ok: false, error: { code: error.code || 'INVALID_MODEL_CONFIG' }, data: snapshot() };
      }
    },
  };
}
module.exports={validate,providerConfig,createModelConfig};
