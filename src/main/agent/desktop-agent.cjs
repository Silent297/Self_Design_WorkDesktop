const { connectGateway } = require('./gateway-peer.cjs');
const fail = code => { throw Object.assign(new Error(code), { code }); };
const text = (x, max = 2000) => typeof x === 'string' ? x.slice(0, max) : '';
const seq = x => Number.isSafeInteger(x) && x >= -1;
function createDesktopAgent({ connect = connectGateway, changed = () => {} } = {}) {
  let peer, generation = 0, selection = 0, busy = false;
  let state = { status: 'disconnected', rows: [], selected: null, messages: [], hasMore: false, throughSeq: -1, beforeSeq: null };
  const snapshot = () => structuredClone({ ...state, busy, canPrompt: false });
  const publish = () => changed(snapshot());
  const reset = () => { generation++; selection++; const old = peer; peer = null; old?.close(); state = { status: 'disconnected', rows: [], selected: null, messages: [], hasMore: false, throughSeq: -1, beforeSeq: null }; publish(); };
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
        if (!['connect','list','refresh','select','older'].includes(method)) fail('PERMISSION_DENIED');
        if (busy) fail('BUSY'); busy = true; publish();
        try {
          if (method === 'connect') {
            reset(); const current = generation; state.status = 'connecting'; publish();
            const next = await connect(input.url, { onClose: () => { if (generation === current) { state.status = 'offline'; publish(); } } });
            if (generation !== current || state.status !== 'connecting') { next.close(); fail('DISCONNECTED'); } peer = next;
            try { const listed = rows(await peer.call('session/list', { _request: {} })); if (generation !== current || state.status !== 'connecting') fail('DISCONNECTED'); state.rows = listed; state.status = 'connected'; }
            catch (e) { if (generation === current) reset(); throw e; }
          } else {
            if (!peer || state.status !== 'connected') fail('DISCONNECTED');
            const current = generation, version = ++selection, p = peer;
            if (method === 'list' || (method === 'refresh' && !state.selected)) {
              const listed = rows(await p.call('session/list', { _request: {} })); if (generation !== current || state.status !== 'connected') fail('DISCONNECTED'); state.rows = listed;
            } else {
              const id = method === 'select' ? input.id : state.selected;
              if (!state.rows.some(r => r.id === id)) fail('INVALID_SESSION');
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
        } finally { busy = false; publish(); }
      } catch (e) { return { ok: false, error: { code: /^[A-Z_]+$|^session\/(not-found|agent-busy)$/.test(e?.code || '') ? e.code : 'AGENT_ERROR', message: '会话操作未完成，已保留当前显示；请检查连接或选择其他会话。' }, data: snapshot() }; }
    },
  };
}
module.exports = { createDesktopAgent };
