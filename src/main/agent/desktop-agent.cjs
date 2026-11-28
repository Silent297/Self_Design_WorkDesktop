const { connectGateway } = require('./gateway-peer.cjs');
const { connectDshBridge } = require('./dsh-bridge-peer.cjs');
const { randomUUID } = require('node:crypto');
const fail = code => { throw Object.assign(new Error(code), { code }); };
const text = (x, max = 2000) => typeof x === 'string' ? x.slice(0, max) : '';
const seq = x => Number.isSafeInteger(x) && x >= -1;
function createDesktopAgent({ connect = connectGateway, connectBridge = connectDshBridge, changed = () => {} } = {}) {
  let peer, watchTimer, watchedPage, generation = 0, selection = 0, busy = false;
  const pendingPrompts = new Map();
  let state = { status: 'disconnected', rows: [], selected: null, messages: [], hasMore: false, throughSeq: -1, beforeSeq: null };
  const snapshot = () => structuredClone({ ...state, busy,
    canPrompt: state.status === 'connected' && state.live === 'active' && state.bridgeCanPrompt === true && !state.running && !pendingPrompts.has(state.selected),
    deliveryPending: pendingPrompts.has(state.selected) });
  const publish = () => changed(snapshot());
  const reset = () => { generation++; selection++; const old = peer; peer = null; old?.close(); clearTimeout(watchTimer); watchedPage = null; state = { status: 'disconnected', rows: [], selected: null, messages: [], hasMore: false, throughSeq: -1, beforeSeq: null }; publish(); };
  function watch() {
    clearTimeout(watchTimer);
    if (!watchedPage || state.status !== 'connected' || state.live !== 'active') return;
    const p = peer, current = generation, version = selection;
    watchTimer = setTimeout(async () => {
      const valid = () => p === peer && current === generation && version === selection && state.status === 'connected';
      if (!valid()) return;
      try {
        if (busy) return;
        const update = await p.updates(state.selected, watchedPage.instance, state.throughSeq);
        if (!valid() || busy) return;
        const changed = update.throughSeq !== state.throughSeq || update.running !== state.running || update.partial !== state.partial;
        if (!changed) return;
        const messages = [...state.messages, ...update.messages];
        if (messages.length > 300) {
          messages.splice(0, messages.length - 300);
          watchedPage = { ...watchedPage, beforeSeq: messages[0].seq, throughSeq: update.throughSeq };
          state.hasMore = true;
        }
        state = { ...state, ...update, messages };
        publish();
      } catch (e) {
        if (valid() && !busy) {
          state = { ...state, partial: '', running: false,
            live: ['SESSION_INACTIVE', 'SESSION_CHANGED'].includes(e.code) ? 'inactive' : 'error' };
          publish();
        }
      } finally {
        if (valid()) watch();
      }
    }, 350);
    watchTimer.unref?.();
  }
  function rows(value) {
    if (!Array.isArray(value?.items) || value.items.length > 2000) fail('PROTOCOL_ERROR');
    const seen = new Set();
    return value.items.map(item => {
      if (typeof item?.sessionId !== 'string' || !item.sessionId || item.sessionId.length > 200 || seen.has(item.sessionId)) fail('PROTOCOL_ERROR');
      seen.add(item.sessionId);
      return { id: item.sessionId, title: text(item.projections?.values?.title ?? item.title, 160) || item.sessionId,
        cwd: text(item.cwd, 1024), running: item.running === true, formatStatus: text(item.formatStatus, 80) };
    });
  }
  function page(value, through, before) {
    if (!Array.isArray(value?.records) || value.records.length > 10000 || typeof value.hasMore !== 'boolean') fail('PROTOCOL_ERROR');
    const messages = []; let previous = -1, first = null;
    for (const record of value.records) {
      const e = record?.event;
      if (record.type !== 'event' || !seq(e?.seq) || e.seq < 0 || e.seq <= previous || e.seq > through || (before !== null && e.seq >= before)) fail('PROTOCOL_ERROR');
      first ??= e.seq; previous = e.seq;
      if (!['user/message','assistant/message'].includes(e.type)) continue;
      const content = e.data?.message?.content ?? e.data?.content;
      if (!Array.isArray(content)) fail('PROTOCOL_ERROR');
      let body = content.filter(b => b?.type === 'text').map(b => text(b.text, 65536)).join('\n');
      if (body.length > 262144) fail('RESPONSE_LIMIT');
      messages.push({ seq: e.seq, role: e.type === 'user/message' ? 'user' : 'assistant', text: body || '（非文本内容，本阶段不加载附件）' });
    }
    if (value.hasMore && (first === null || first === 0)) fail('PROTOCOL_ERROR');
    return { messages, hasMore: value.hasMore, beforeSeq: first };
  }
  return {
    snapshot, dispose: reset,
    async call(method, input = {}) {
      try {
        if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_INPUT');
        if (method === 'status') return { ok: true, data: snapshot() };
        if (method === 'disconnect') { reset(); return { ok: true, data: snapshot() }; }
        if (!['connect','connectBridge','list','refresh','select','older','prompt','checkPrompt'].includes(method)) fail('PERMISSION_DENIED');
        if (['prompt','checkPrompt'].includes(method) && state.bridgeCanPrompt !== true) fail('PERMISSION_DENIED');
        if (busy) fail('BUSY'); busy = true; publish();
        try {
          if (method === 'connect' || method === 'connectBridge') {
            reset(); const current = generation, bridge = method === 'connectBridge';
            state.status = 'connecting'; if (bridge) state.transport = 'bridge'; publish();
            const open = bridge ? connectBridge : connect;
            let next;
            try {
              next = await open(input.url, { onClose: () => {
                if (generation === current) { state = { ...state, status: 'offline', partial: '', running: false }; publish(); }
              } });
            } catch (e) { if (generation === current) reset(); throw e; }
            if (generation !== current || state.status !== 'connecting') { next.close(); fail('DISCONNECTED'); } peer = next;
            try {
              const listing = bridge ? await peer.list() : { rows: rows(await peer.call('session/list', { _request: {} })) };
              if (generation !== current || state.status !== 'connecting') fail('DISCONNECTED');
              state = { ...state, rows: listing.rows, bridgeCanPrompt: listing.canPrompt === true, status: 'connected' };
            }
            catch (e) { if (generation === current) reset(); throw e; }
          } else {
            if (!peer || state.status !== 'connected') fail('DISCONNECTED');
            const current = generation, version = ++selection, p = peer;
            if (method === 'prompt' || method === 'checkPrompt') {
              const id = state.selected;
              if (!id || !watchedPage) fail('INVALID_SESSION');
              if (method === 'prompt') {
                if (!snapshot().canPrompt) fail('SESSION_BUSY');
                if (Object.keys(input).join(',') !== 'text' || typeof input.text !== 'string' ||
                    !input.text.trim() || !input.text.isWellFormed() || input.text.length > 16000) fail('INVALID_INPUT');
                const requestId = randomUUID();
                pendingPrompts.set(id, requestId);
                let outcome;
                try { outcome = await p.prompt(id, watchedPage.instance, requestId, input.text); }
                catch (e) {
                  if (['PERMISSION_DENIED', 'SESSION_BUSY', 'SESSION_INACTIVE', 'SESSION_CHANGED'].includes(e.code)) {
                    pendingPrompts.delete(id);
                    throw e;
                  }
                  fail('REQUEST_UNKNOWN');
                }
                if (outcome !== 'accepted') fail('REQUEST_UNKNOWN');
                pendingPrompts.delete(id);
                if (generation === current && state.status === 'connected') state.running = true;
                return { ok: true, data: { ...snapshot(), busy: false }, delivery: 'accepted' };
              }
              const requestId = pendingPrompts.get(id);
              if (!requestId) fail('INVALID_REQUEST');
              const outcome = await p.requestStatus(id, requestId);
              if (generation !== current || state.status !== 'connected') fail('DISCONNECTED');
              if (outcome !== 'accepted') fail('REQUEST_UNKNOWN');
              pendingPrompts.delete(id);
              return { ok: true, data: { ...snapshot(), busy: false }, delivery: outcome };
            }
            if (method === 'list' || (method === 'refresh' && !state.selected)) {
              const listing = state.transport === 'bridge' ? await p.list() : { rows: rows(await p.call('session/list', { _request: {} })) };
              if (generation !== current || state.status !== 'connected') fail('DISCONNECTED');
              state = { ...state, rows: listing.rows, bridgeCanPrompt: listing.canPrompt === true };
            } else {
              const id = method === 'select' ? input.id : state.selected;
              if (!state.rows.some(r => r.id === id)) fail('INVALID_SESSION');
              if (state.transport === 'bridge') {
                const older = method === 'older';
                if (older && !state.hasMore) fail('NO_MORE');
                const result = await p.history(id, older ? watchedPage : null);
                if (generation !== current || selection !== version || state.status !== 'connected') fail('DISCONNECTED');
                const messages = older ? [...result.messages, ...state.messages] : result.messages;
                if (messages.length > 300) fail('HISTORY_LIMIT');
                watchedPage = { instance: result.instance, throughSeq: result.throughSeq, beforeSeq: result.beforeSeq };
                state = { ...state, selected: id, messages, hasMore: result.hasMore, running: result.running,
                  bridgeCanPrompt: result.canPrompt, throughSeq: older ? state.throughSeq : result.throughSeq, live: 'active', partial: older ? state.partial : '' };
                return { ok: true, data: { ...snapshot(), busy: false } };
              }
              let through = state.throughSeq, before = method === 'older' ? state.beforeSeq : null;
              if (method === 'older' && !state.hasMore) fail('NO_MORE');
              if (method !== 'older') {
                const projection = await p.call('session/projections', { request: { sessionId: id } });
                if (projection?.kind !== 'sequenced' || !seq(projection.asOfSeq)) fail('UNSUPPORTED_SESSION'); through = projection.asOfSeq;
              }
              const result = page(await p.call('session/page', { request: { address: { kind: 'session', sessionId: id }, throughSeq: through, ...(before === null ? {} : { beforeSeq: before }), maxMessages: 30 } }), through, before);
              if (generation !== current || selection !== version || state.status !== 'connected') fail('DISCONNECTED');
              const messages = method === 'older' ? [...result.messages, ...state.messages] : result.messages;
              if (messages.length > 300) fail('HISTORY_LIMIT');
              state = { ...state, ...result, selected: id, throughSeq: through, messages };
            }
          }
          return { ok: true, data: { ...snapshot(), busy: false } };
        } finally { busy = false; publish(); watch(); }
      } catch (e) { return { ok: false, error: { code: /^[A-Z_]+$|^session\/(not-found|agent-busy)$/.test(e?.code || '') ? e.code : 'AGENT_ERROR', message: '会话操作未完成，已保留当前显示；请检查连接或选择其他会话。' }, data: snapshot() }; }
    },
  };
}
module.exports = { createDesktopAgent };
