const { fail } = require('./host-storage.cjs');
const { recentMessages } = require('./recent-messages.cjs');
const outcomes = new Set(['completed', 'aborted', 'failed']);
const outcome = reason => reason?.kind === 'error' ? 'failed' : outcomes.has(reason?.kind) ? reason.kind : null;
const content = data => (data?.message?.content ?? data?.content ?? []).filter(b => b?.type === 'text').map(b => typeof b.text === 'string' ? b.text : '').join('\n');
function indexEvents(events) {
  if (!Array.isArray(events) || events.length > 100000) fail('HISTORY_LIMIT');
  const turns = new Map(), requests = new Map(); let current;
  for (const event of events) {
    if (event.type === 'turn/start') { current = event.data.turn; if (!turns.has(current)) turns.set(current, { requests: new Set() }); }
    if (event.type === 'user/message' && event.data.source?.kind === 'user' && typeof event.data.source.rpcId === 'string') {
      const requestId = event.data.source.rpcId, turn = turns.get(current);
      if (!requests.has(requestId)) requests.set(requestId, []); requests.get(requestId).push({ seq: event.seq, turn: current }); turn?.requests.add(requestId);
    }
    if (event.type === 'turn/end') {
      const turn = turns.get(event.data.turn); if (turn) { turn.end = event.seq; turn.outcome = outcome(event.data.reason); }
    }
  }
  return { turns, requests };
}
function inspectEvents(events, requestId) {
  const { turns, requests } = indexEvents(events), matches = requests.get(requestId) || [], turn = matches.length === 1 ? turns.get(matches[0].turn) : null;
  const completed = !!(turn && turn.requests.size === 1 && turn.end > matches[0].seq && turn.outcome);
  return { occurrences: matches.length, completed, ...(completed ? { outcome: turn.outcome } : {}) };
}
function createNormalizer(sessionId, emit) {
  let currentTurn, currentRequest, cursor, initialized = false;
  const turnRequests = new Map();
  return value => {
    if (value.type === 'snapshot') {
      if (initialized || value.header?.id !== sessionId || !Number.isSafeInteger(value.cursor)) fail('STREAM_PROTOCOL');
      initialized = true; cursor = value.cursor;
      for (const record of value.records || []) {
        const e = record.event; if (e?.type === 'turn/start') currentTurn = e.data.turn;
        if (e?.type === 'user/message' && e.data.source?.kind === 'user' && e.data.source.rpcId) { currentRequest = e.data.source.rpcId; turnRequests.set(currentTurn, currentRequest); }
      }
      const items = (value.records || []).map(r=>r.event).filter(e=>e && (e.type === 'assistant/message' || (e.type === 'user/message' && e.data?.source?.kind === 'user')))
        .map(e=>({seq:e.seq,role:e.type === 'user/message' ? 'user' : 'assistant',text:content(e.data)}));
      const history = recentMessages(items);
      if (history.messages.some(m=>m.seq > cursor)) fail('STREAM_PROTOCOL');
      emit({ type: 'snapshot', sessionId, cursor, ...history }); return;
    }
    if (!initialized) fail('STREAM_PROTOCOL');
    if (value.type === 'event') {
      const e = value.event;
      if (!e || e.seq !== cursor + 1) fail('STREAM_GAP'); cursor = e.seq;
      if (e.type === 'turn/start') { currentTurn = e.data.turn; currentRequest = undefined; }
      if (e.type === 'user/message' && e.data.source?.kind === 'user' && e.data.source.rpcId) {
        if (currentRequest && currentRequest !== e.data.source.rpcId) fail('STREAM_REQUEST_AMBIGUOUS');
        currentRequest = e.data.source.rpcId; turnRequests.set(currentTurn, currentRequest);
      }
      const requestId = turnRequests.get(e.data?.turn ?? currentTurn), frame = { type: 'event', sessionId, seq: e.seq, kind: e.type, requestId };
      if (e.type === 'user/message' || e.type === 'assistant/message') frame.text = content(e.data);
      if (e.type === 'user/message' && e.data.source?.kind !== 'user') { frame.kind = 'context/message'; delete frame.text; }
      if (e.type === 'turn/end') {
        frame.outcome = outcome(e.data.reason); if (!frame.outcome) fail('STREAM_OUTCOME_UNKNOWN');
      }
      emit(frame);
      if (e.type === 'turn/end') { turnRequests.delete(e.data.turn); if (currentTurn === e.data.turn) currentRequest = undefined; }
    } else if (value.type === 'assistant-stream') {
      const f = value.frame;
      if (f?.type === 'chunk' && f.chunk?.type === 'text-delta') emit({ type: 'delta', sessionId, requestId: currentRequest, text: f.chunk.text });
    }
  };
}
module.exports = { indexEvents, inspectEvents, createNormalizer };
