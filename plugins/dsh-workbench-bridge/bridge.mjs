import { createServer } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createJournal } from './request-journal.mjs';

export const name = 'workdesktop-bridge';
export const inject = ['agents', 'sessionController'];

const TEXT_LIMIT = 4096;
const EVENT_LIMIT = 128;
const PAGE_SIZE = 24;
const SESSION_ID = /^[a-zA-Z0-9_-]{1,200}$/;
const KEY = /^[a-fA-F0-9]{64}$/;
const REQUEST_ID = /^[a-f0-9-]{36}$/;
const boundedText = (a, b) => (a + b).slice(0, TEXT_LIMIT).toWellFormed();
const offset = value => value !== null && /^-?\d{1,15}$/.test(value) ? Number(value) : NaN;

function message(event) {
  const { type, seq, data } = event;
  if (type === 'user/message' && data?.source?.kind === 'user') {
    let text = '';
    for (const block of data.content ?? []) {
      if (block.type === 'text') text = boundedText(text, block.text);
    }
    return { seq, role: 'user', text: text || '（非文本消息）' };
  }
  if (type !== 'assistant/message') return null;
  let text = '';
  for (const record of data?.stream ?? []) {
    const chunk = record.type === 'chunk' ? record.chunk : null;
    if (chunk?.type === 'block-end' && chunk.block?.type === 'text') {
      text = boundedText(text, chunk.block.text);
      if (text.length === TEXT_LIMIT) break;
    }
  }
  return { seq, role: 'assistant', text: text || '（无文本回复）' };
}

function readPage(session, before, through) {
  const end = Math.min(before, through + 1);
  const events = session.snapshotEvents(Math.max(0, end - EVENT_LIMIT), end);
  const messages = [];
  let beforeSeq = end;
  for (let i = events.length - 1; i >= 0 && messages.length < PAGE_SIZE; i--) {
    beforeSeq = events[i].seq;
    const item = message(events[i]);
    if (item) messages.push(item);
  }
  return { throughSeq: through, beforeSeq, hasMore: beforeSeq > 0, messages: messages.reverse() };
}

function readUpdates(session, after) {
  const events = session.snapshotEvents(after + 1, after + 1 + EVENT_LIMIT);
  const messages = [];
  let throughSeq = after;
  for (const event of events) {
    throughSeq = event.seq;
    const item = message(event);
    if (item) messages.push(item);
    if (messages.length === PAGE_SIZE) break;
  }
  return { throughSeq, messages };
}

async function readPrompt(req) {
  const size = Number(req.headers['content-length']);
  if (req.headers['content-type'] !== 'application/json' || !Number.isInteger(size) || size < 1 || size > 100000) return null;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (Object.keys(data).sort().join(',') === 'requestId,text' && typeof data.requestId === 'string' &&
        REQUEST_ID.test(data.requestId) && typeof data.text === 'string' && data.text.trim() &&
        data.text.length <= 16000 && data.text.isWellFormed()) return data;
  } catch {}
  return null;
}

export async function apply(ctx, { port, sessionId, pairingKey, label, allowPrompt, receiptDirectory } = {}) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 ||
      typeof sessionId !== 'string' || !SESSION_ID.test(sessionId) ||
      typeof pairingKey !== 'string' || !KEY.test(pairingKey)) {
    throw new Error('Workbench bridge requires port, sessionId and a 64-digit hexadecimal pairingKey');
  }
  const title = typeof label === 'string' && label.trim() ? label.trim().slice(0, 160) : sessionId;
  const expected = Buffer.from('Bearer ' + pairingKey);
  const host = '127.0.0.1:' + port;
  const controller = allowPrompt === true ? ctx.sessionController : null;
  const journal = controller ? createJournal(receiptDirectory, sessionId) : null;
  let trackedAgent, instance, attemptId, partial = '';
  let dispatching = false, stopping = false;
  function active() {
    const agent = ctx.agents.get(sessionId);
    if (agent !== trackedAgent) {
      trackedAgent = agent;
      instance = randomUUID();
      attemptId = undefined;
      partial = '';
    }
    return agent;
  }
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    if (agent.id !== sessionId || active() !== agent) return;
    if (frame.type === 'start') {
      attemptId = frame.attemptId;
      partial = '';
    } else if (frame.attemptId === attemptId) {
      if (frame.type === 'end') {
        attemptId = undefined;
        partial = '';
      } else if (frame.type === 'chunk' && frame.chunk.type === 'text-delta') {
        partial = boundedText(partial, frame.chunk.text);
      }
    }
  }, { global: true });

  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000, maxHeaderSize: 4096 }, async (req, res) => {
    const respond = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' });
      res.end(JSON.stringify(data));
    };
    if (!['GET', 'POST'].includes(req.method) || req.headers.host !== host || req.headers.origin !== undefined ||
        req.headers['transfer-encoding'] !== undefined ||
        (req.method === 'GET' && req.headers['content-length'] !== undefined)) {
      return respond(403, { error: 'PERMISSION_DENIED' });
    }
    const supplied = Buffer.from(req.headers.authorization ?? '');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return respond(401, { error: 'AUTH_FAILED' });
    }
    try {
      if (!req.url?.startsWith('/v1/') || req.url.length > 512) return respond(404, { error: 'UNSUPPORTED_METHOD' });
      const { pathname, searchParams } = new URL(req.url, 'http://' + host);
      const posting = req.method === 'POST';
      if (posting && pathname !== '/v1/prompt') return respond(404, { error: 'UNSUPPORTED_METHOD' });
      const agent = active();
      const running = agent?.status === 'running';
      if (!posting && pathname === '/v1/status' && !searchParams.size) {
        return respond(200, { version: 1, canPrompt: Boolean(journal), session: { id: sessionId, title, active: Boolean(agent), running } });
      }
      const isHistory = pathname === '/v1/history';
      if (searchParams.get('id') !== sessionId) return respond(404, { error: 'INVALID_SESSION' });
      if (!posting && pathname === '/v1/request') {
        const requestId = searchParams.get('requestId');
        if (!journal || !requestId || !REQUEST_ID.test(requestId)) return respond(403, { error: 'PERMISSION_DENIED' });
        return respond(200, { status: journal.status(requestId) });
      }
      if (!posting && !isHistory && pathname !== '/v1/live') return respond(404, { error: 'UNSUPPORTED_METHOD' });
      if (!agent) return respond(409, { error: 'SESSION_INACTIVE' });
      const requested = searchParams.get('instance');
      if (requested !== null && requested !== instance) return respond(409, { error: 'SESSION_CHANGED' });
      if (posting) {
        if (!controller || !journal || requested === null) return respond(403, { error: 'PERMISSION_DENIED' });
        const input = await readPrompt(req);
        if (!input) return respond(400, { error: 'INVALID_INPUT' });
        if (stopping || active() !== agent || requested !== instance) return respond(409, { error: 'SESSION_CHANGED' });
        const known = journal.status(input.requestId);
        if (known === 'absent' && (dispatching || agent.status !== 'idle' || agent.inbox.nextTurn.length || agent.inbox.nextStep.length)) {
          return respond(409, { error: 'SESSION_BUSY' });
        }
        const reservation = journal.reserve(input.requestId, input.text);
        if (reservation.status === 'conflict') return respond(409, { error: 'REQUEST_CONFLICT' });
        if (reservation.status !== 'new') return respond(200, { status: reservation.status });
        dispatching = true;
        try {
          const result = await controller.prompt({ sessionId, requestId: input.requestId,
            content: [{ type: 'text', text: input.text }], mode: 'followup' }, new AbortController().signal);
          if (result.accepted === true) reservation.accept();
          return respond(200, { status: journal.status(input.requestId) });
        } catch {
          return respond(200, { status: 'unknown' });
        } finally {
          dispatching = false;
        }
      }
      const last = agent.session.seq - 1;
      if (isHistory) {
        const through = requested === null ? last : offset(searchParams.get('through'));
        const before = requested === null ? last + 1 : offset(searchParams.get('before'));
        if (!(through >= -1 && through <= last && before >= 0 && before <= through + 1)) return respond(400, { error: 'INVALID_CURSOR' });
        return respond(200, { instance, ...readPage(agent.session, before, through), running, canPrompt: Boolean(journal) });
      }
      const after = offset(searchParams.get('after'));
      if (requested === null || !(after >= -1 && after <= last)) return respond(400, { error: 'INVALID_CURSOR' });
      const updates = readUpdates(agent.session, after);
      return respond(200, { ...updates, running, partial: running && updates.throughSeq === last ? partial : '' });
    } catch {
      return respond(500, { error: 'BRIDGE_ERROR' });
    }
  });
  server.maxConnections = 12;
  ctx.effect(() => () => {
    stopping = true;
    server.close();
    server.closeAllConnections();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}
