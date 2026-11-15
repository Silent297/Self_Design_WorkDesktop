// Read-only facts for an explicitly requested interrupted-turn recovery.
// This module never writes a Session log, never clears an inbox and never
// decides that an unknown request became completed.
const { createHash } = require('node:crypto');
const fail = code => { throw Object.assign(new Error(code), { code }); };
const MAX_RECOVERY_EVENTS = 100000;
const MAX_RECOVERY_CHARS = 64 * 1024 * 1024;
const outcome = reason => ['completed', 'aborted', 'failed', 'interrupted', 'forked'].includes(reason?.kind) ? reason.kind : reason?.kind ? 'other' : null;
const clip = (value, limit) => typeof value === 'string' ? value.length > limit ? value.slice(0, limit) + '…' : value : '';
function messageText(data) {
  return (data?.message?.content ?? data?.content ?? []).filter(block => block?.type === 'text')
    .map(block => typeof block.text === 'string' ? block.text : '').join('\n');
}

const idValue = value => Number.isSafeInteger(value) || typeof value === 'string' && value.length > 0;
function blocks(data) {
  const content = data?.message?.content ?? data?.content;
  if (!Array.isArray(content)) fail('RECOVERY_CORRUPT');
  for (const block of content) if (!block || typeof block !== 'object' || typeof block.type !== 'string') fail('RECOVERY_CORRUPT');
}
function validateEvent(event) {
  if (!event || event.seq !== undefined && !Number.isSafeInteger(event.seq) || typeof event.type !== 'string' || !event.type
    || !event.data || typeof event.data !== 'object' || Array.isArray(event.data)) fail('RECOVERY_CORRUPT');
  const data = event.data;
  if (event.type === 'turn/start') { if (!idValue(data.turn)) fail('RECOVERY_CORRUPT'); }
  else if (event.type === 'turn/end') {
    if (!idValue(data.turn) || !data.reason || typeof data.reason !== 'object' || typeof data.reason.kind !== 'string') fail('RECOVERY_CORRUPT');
  } else if (event.type === 'user/message') {
    if (!data.source || typeof data.source !== 'object' || Array.isArray(data.source)) fail('RECOVERY_CORRUPT');
    blocks(data);
  } else if (event.type === 'assistant/message') blocks(data);
  else if (event.type === 'step/start' || event.type === 'step/end') { if (!idValue(data.turn)) fail('RECOVERY_CORRUPT'); }
  else if (event.type === 'tool/call') { if (!idValue(data.callId) && !idValue(data.id)) fail('RECOVERY_CORRUPT'); }
  else if (event.type === 'tool/result') { if (!data.message || typeof data.message !== 'object' || Array.isArray(data.message)) fail('RECOVERY_CORRUPT'); }
}
function validateEvents(events) {
  if (!Array.isArray(events) || events.length > MAX_RECOVERY_EVENTS) fail('RECOVERY_LIMIT');
  let chars = 0;
  for (let index = 0; index < events.length; index++) {
    const event = events[index];
    if (!event || event.seq !== index) fail('RECOVERY_CORRUPT');
    validateEvent(event);
    chars += JSON.stringify(event).length;
    if (chars > MAX_RECOVERY_CHARS) fail('RECOVERY_LIMIT');
  }
  return events;
}

function inboxCount(inbox) {
  if (inbox === undefined || inbox === null) return 0;
  if (typeof inbox !== 'object' || Array.isArray(inbox)) fail('RECOVERY_CORRUPT');
  let count = 0;
  for (const key of ['next-turn', 'next-step']) {
    const value = inbox[key];
    if (value === undefined) continue;
    if (!Array.isArray(value)) fail('RECOVERY_CORRUPT');
    count += value.length;
  }
  return count;
}

function journalPending(journal) {
  if (!Array.isArray(journal)) fail('RECOVERY_CORRUPT');
  return journal.filter(item => item && !['completed', 'abandoned'].includes(item.status))
    .map(item => ({ requestId: item.requestId, status: item.status, accepted: item.accepted === true, outcome: item.outcome ?? null }));
}

function journalDigest(pending) {
  if (!Array.isArray(pending)) fail('RECOVERY_CORRUPT');
  return createHash('sha256').update(JSON.stringify(pending.map(item => [item.requestId, item.status, item.accepted === true, item.outcome ?? null]))).digest('hex');
}
function summarize(events, { inbox, journal = [], eventState = null, revision = null } = {}) {
  validateEvents(events);
  let open = null, interrupted = 0, lastOutcome = null, lastEnd = null;
  let lastUser = '', lastAssistant = '', openUser = '', openAssistant = '';
  for (const event of events) {
    if (event.type === 'turn/start') {
      if (open) fail('RECOVERY_CORRUPT');
      open = { turn: event.data?.turn, seq: event.seq }; openUser = ''; openAssistant = '';
    } else if (event.type === 'user/message' && event.data?.source?.kind === 'user') {
      const value = messageText(event.data); if (value) { lastUser = value; openUser = value; }
    } else if (event.type === 'assistant/message') {
      const value = messageText(event.data); if (value) { lastAssistant = value; openAssistant = value; }
    } else if (event.type === 'turn/end') {
      if (!open || open.turn !== event.data?.turn) fail('RECOVERY_CORRUPT');
      open = null; lastEnd = event.seq; lastOutcome = outcome(event.data?.reason);
      if (lastOutcome === 'interrupted') interrupted++;
    }
  }
  const pendingInbox = inboxCount(inbox), pendingJournal = journalPending(journal);
  // An open turn's preview must not fall back to a previous completed turn.
  const request = open ? openUser : '';
  const assistant = open ? openAssistant : '';
  const base = {
    version: 1,
    eventCount: events.length,
    lastSeq: events.length ? events[events.length - 1].seq : -1,
    lastTurnStart: open ? open.seq : null,
    openTurn: open ? open.turn : null,
    lastTurnEnd: lastEnd,
    unclosed: !!open,
    interruptedTurns: interrupted,
    lastOutcome,
    pendingInbox,
    pendingJournal,
    eventState,
    revision,
    preview: {
      request: clip(request, 2000),
      assistant: clip(assistant, 4000),
      truncated: request.length > 2000 || assistant.length > 4000,
    },
  };
  const state = open ? (pendingInbox ? 'pending-inbox' : 'repair-available') : (interrupted ? 'interrupted-closed' : 'closed');
  return { ...base, state, digest: createHash('sha256').update(JSON.stringify({
    events, pendingInbox, pendingJournal: pendingJournal.map(item => [item.requestId, item.status, item.accepted, item.outcome]), eventState, revision,
  })).digest('hex') };
}

function requireRepair(summary) {
  if (summary.state === 'pending-inbox') fail('RECOVERY_PENDING');
  if (summary.state !== 'repair-available') fail('RECOVERY_NOT_NEEDED');
  return summary;
}

module.exports = { MAX_RECOVERY_EVENTS, MAX_RECOVERY_CHARS, validateEvents, summarize, requireRepair, journalDigest };
