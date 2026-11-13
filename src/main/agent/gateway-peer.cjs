const http = require('node:http');
const { randomBytes, createHash, randomUUID } = require('node:crypto');
const LIMIT = 2 * 1024 * 1024;
const error = code => Object.assign(new Error(code), { code });
function launchAddress(value) {
  if (typeof value !== 'string' || value.length > 4096) throw error('INVALID_ADDRESS');
  let url; try { url = new URL(value); } catch { throw error('INVALID_ADDRESS'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password
    || url.pathname !== '/' || url.hash || [...url.searchParams.keys()].some(k => k !== 'token')
    || url.searchParams.getAll('token').length !== 1 || !/^[A-Za-z0-9._~-]{1,2048}$/.test(url.searchParams.get('token'))) throw error('INVALID_ADDRESS');
  return url;
}
// A bounded HTTP-only Gateway reader. The WebSocket is an authentication lease,
// never a session/follow stream: that endpoint may activate a cold Agent.
async function connectGateway(value, { onClose = () => {} } = {}) {
  const launch = launchAddress(value), origin = launch.origin, pending = new Set();
  let socket, closed = false, cookie = '';
  function close() { if (closed) return; closed = true; cookie = ''; for (const req of pending) req.destroy(error('DISCONNECTED')); socket?.destroy(); onClose(); }
  function request(route, body) {
    if (closed) return Promise.reject(error('DISCONNECTED'));
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? null : JSON.stringify(body);
      const req = http.request(new URL(route, origin), { method: payload ? 'POST' : 'GET', headers: {
        ...(cookie ? { Cookie: cookie } : {}), ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
      } }, res => {
        const chunks = []; let size = 0;
        res.on('data', chunk => { size += chunk.length; if (size > LIMIT) req.destroy(error('RESPONSE_LIMIT')); else chunks.push(chunk); });
        res.on('error', () => reject(error('CONNECTION_FAILED')));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
      const timer = setTimeout(() => req.destroy(error('TIMEOUT')), 10000);
      pending.add(req); req.once('close', () => { pending.delete(req); clearTimeout(timer); });
      req.once('error', e => reject(error(['TIMEOUT','RESPONSE_LIMIT','DISCONNECTED'].includes(e.code) ? e.code : 'CONNECTION_FAILED')));
      req.end(payload);
    });
  }
  try {
    const auth = await request('/connect?' + new URLSearchParams({ token: launch.searchParams.get('token'), interactions: 'none' }));
    if (auth.status !== 302) throw error('AUTH_FAILED');
    cookie = (auth.headers['set-cookie'] || []).map(x => x.split(';')[0]).join('; ');
    if (!cookie || cookie.length > 16384 || /[\r\n]/.test(cookie)) throw error('AUTH_FAILED');
    await new Promise((resolve, reject) => {
      const key = randomBytes(16).toString('base64');
      const req = http.request(new URL('/api/remote.mux', origin), { headers: {
        Cookie: cookie, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key,
      } });
      pending.add(req); req.once('close', () => pending.delete(req));
      const timer = setTimeout(() => { req.destroy(); reject(error('TIMEOUT')); }, 10000);
      req.once('error', () => { clearTimeout(timer); reject(error('CONNECTION_FAILED')); });
      req.once('response', res => { clearTimeout(timer); res.resume(); req.destroy(); reject(error('AUTH_FAILED')); });
      req.once('upgrade', (res, peer, head) => {
        clearTimeout(timer);
        if (closed || res.statusCode !== 101 || String(res.headers.upgrade).toLowerCase() !== 'websocket'
          || res.headers['sec-websocket-accept'] !== createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')) {
          peer.destroy(); reject(error('AUTH_FAILED')); return;
        }
        socket = peer; let buffer = Buffer.alloc(0);
        const consume = chunk => {
          buffer = Buffer.concat([buffer, chunk]);
          if (buffer.length > 256) { close(); return; }
          while (buffer.length >= 2) {
            const opcode = buffer[0] & 15, size = buffer[1] & 127;
            // No logical streams are opened. Only unmasked, final control frames are expected.
            if ((buffer[0] & 0xf0) !== 0x80 || (buffer[1] & 0x80) || size > 125 || ![8,9,10].includes(opcode)) { close(); return; }
            if (buffer.length < size + 2) return;
            const body = buffer.subarray(2, 2 + size); buffer = buffer.subarray(2 + size);
            if (opcode === 8) { close(); return; }
            if (opcode === 9) {
              const mask = randomBytes(4), frame = Buffer.alloc(6 + size); frame[0] = 0x8a; frame[1] = size | 0x80; mask.copy(frame, 2);
              for (let i = 0; i < size; i++) frame[i + 6] = body[i] ^ mask[i % 4]; socket.write(frame);
            }
          }
        };
        peer.on('data', consume); peer.on('error', close); peer.on('close', close); if (head.length) consume(head);
        if (closed) reject(error('CONNECTION_FAILED')); else resolve();
      });
      req.end();
    });
    return {
      close,
      async call(method, args) {
        if (!['session/list','session/projections','session/page'].includes(method)) throw error('PERMISSION_DENIED');
        const rpcId = randomUUID(), result = await request('/api/' + method, { type: 'client-request', rpcId, method, payload: { args } });
        if (result.status === 401 || result.status === 403) { close(); throw error('AUTH_FAILED'); }
        if (result.status !== 200) throw error('GATEWAY_ERROR');
        let envelope; try { envelope = JSON.parse(result.body); } catch { throw error('PROTOCOL_ERROR'); }
        if (envelope.result?.ok !== true) {
          const code = envelope.result?.error?.code;
          throw error(['session/not-found','session/agent-busy'].includes(code) ? code : 'GATEWAY_ERROR');
        }
        return envelope.result.value;
      },
    };
  } catch (e) { close(); throw e; }
}
module.exports = { launchAddress, connectGateway };
