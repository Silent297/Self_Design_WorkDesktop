const http = require('node:http');
const { launchAddress } = require('./gateway-peer.cjs');

const error = code => Object.assign(new Error(code), { code });
const SEQ = value => Number.isSafeInteger(value) && value >= -1;
const RESPONSE_LIMIT = 512 * 1024;
const SESSION_ID = /^[a-zA-Z0-9_-]{1,200}$/;
const INSTANCE = /^[0-9a-f-]{36}$/;

function messages(value, after, through) {
  if (!Array.isArray(value) || value.length > 24) throw error('PROTOCOL_ERROR');
  let previous = after;
  return value.map(item => {
    if (!SEQ(item?.seq) || item.seq <= previous || item.seq > through ||
        !['user', 'assistant'].includes(item.role) || typeof item.text !== 'string' ||
        item.text.length > 4096 || !item.text.isWellFormed()) throw error('PROTOCOL_ERROR');
    previous = item.seq;
    return { seq: item.seq, role: item.role, text: item.text };
  });
}

async function connectDshBridge(value, { onClose = () => {} } = {}) {
  const launch = launchAddress(value);
  const key = launch.searchParams.get('token');
  if (!/^[a-fA-F0-9]{64}$/.test(key)) throw error('INVALID_ADDRESS');
  const requests = new Set();
  let closed = false;
  let sessionId;
  function close() {
    if (closed) return;
    closed = true;
    for (const req of requests) req.destroy(error('DISCONNECTED'));
    onClose();
  }
  async function request(route, params, body) {
    if (closed) throw error('DISCONNECTED');
    try {
      return await new Promise((resolve, reject) => {
        const url = new URL('/v1/' + route, launch.origin);
        url.search = new URLSearchParams(params).toString();
        const payload = body === undefined ? null : JSON.stringify(body);
        const req = http.request(url, { agent: false, method: payload ? 'POST' : 'GET', headers: {
          Authorization: 'Bearer ' + key,
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        } }, res => {
          let size = 0;
          const chunks = [];
          res.on('data', chunk => {
            size += chunk.length;
            if (size > RESPONSE_LIMIT) req.destroy(error('RESPONSE_LIMIT'));
            else chunks.push(chunk);
          });
          res.on('error', () => reject(error('CONNECTION_FAILED')));
          res.on('end', () => {
            if (res.statusCode === 401) return reject(error('AUTH_FAILED'));
            if (![200, 403, 409].includes(res.statusCode)) return reject(error('BRIDGE_ERROR'));
            let data;
            try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
            catch { return reject(error('PROTOCOL_ERROR')); }
            if (res.statusCode !== 200) {
              const codes = ['SESSION_INACTIVE', 'SESSION_CHANGED', 'SESSION_BUSY', 'REQUEST_CONFLICT', 'PERMISSION_DENIED'];
              return reject(error(codes.includes(data?.error) ? data.error : 'BRIDGE_ERROR'));
            }
            resolve(data);
          });
        });
        requests.add(req);
        const timer = setTimeout(() => req.destroy(error('TIMEOUT')), 3000);
        req.on('error', e => reject(error(['TIMEOUT', 'RESPONSE_LIMIT', 'DISCONNECTED'].includes(e.code) ? e.code : 'CONNECTION_FAILED')));
        req.on('close', () => { clearTimeout(timer); requests.delete(req); });
        req.end(payload);
      });
    } catch (e) {
      if (['CONNECTION_FAILED', 'TIMEOUT', 'AUTH_FAILED'].includes(e.code)) close();
      throw e;
    }
  }
  async function list() {
    const data = await request('status');
    const item = data?.session;
    if (data?.version !== 1 || typeof item?.id !== 'string' || !SESSION_ID.test(item.id) ||
        typeof item.title !== 'string' || !item.title || item.title.length > 160 ||
        typeof item.active !== 'boolean' || typeof item.running !== 'boolean' || typeof data.canPrompt !== 'boolean' ||
        (sessionId !== undefined && sessionId !== item.id)) throw error('PROTOCOL_ERROR');
    sessionId = item.id;
    return { canPrompt: data.canPrompt, rows: [{ id: item.id, title: item.title, active: item.active, running: item.running }] };
  }
  async function history(id, page = null) {
    if (id !== sessionId) throw error('INVALID_SESSION');
    const data = await request('history', { id, ...(page ? { instance: page.instance, through: page.throughSeq, before: page.beforeSeq } : {}) });
    if (typeof data?.instance !== 'string' || !INSTANCE.test(data.instance) || !SEQ(data.throughSeq) ||
        !SEQ(data.beforeSeq) || data.beforeSeq < 0 || data.beforeSeq > data.throughSeq + 1 ||
        data.hasMore !== (data.beforeSeq > 0) || typeof data.running !== 'boolean' || typeof data.canPrompt !== 'boolean' ||
        (page && (data.instance !== page.instance || data.throughSeq !== page.throughSeq || data.beforeSeq >= page.beforeSeq))) {
      throw error('PROTOCOL_ERROR');
    }
    return { instance: data.instance, throughSeq: data.throughSeq, beforeSeq: data.beforeSeq,
      hasMore: data.hasMore, running: data.running, canPrompt: data.canPrompt,
      messages: messages(data.messages, data.beforeSeq - 1, page ? page.beforeSeq - 1 : data.throughSeq) };
  }
  async function updates(id, instance, after) {
    if (id !== sessionId) throw error('INVALID_SESSION');
    const data = await request('live', { id, instance, after });
    if (!SEQ(data?.throughSeq) || data.throughSeq < after || data.throughSeq > after + 128 ||
        typeof data.running !== 'boolean' || typeof data.partial !== 'string' ||
        data.partial.length > 4096 || !data.partial.isWellFormed()) throw error('PROTOCOL_ERROR');
    return { throughSeq: data.throughSeq, running: data.running, partial: data.partial,
      messages: messages(data.messages, after, data.throughSeq) };
  }
  async function prompt(id, instance, requestId, text) {
    if (id !== sessionId) throw error('INVALID_SESSION');
    const data = await request('prompt', { id, instance }, { requestId, text });
    if (!['accepted', 'unknown'].includes(data?.status)) throw error('PROTOCOL_ERROR');
    return data.status;
  }
  async function requestStatus(id, requestId) {
    if (id !== sessionId) throw error('INVALID_SESSION');
    const data = await request('request', { id, requestId });
    if (!['accepted', 'unknown', 'absent'].includes(data?.status)) throw error('PROTOCOL_ERROR');
    return data.status;
  }
  return { close, list, history, updates, prompt, requestStatus };
}

module.exports = { connectDshBridge };
