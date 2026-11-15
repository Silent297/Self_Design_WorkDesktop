// Bounded, ordered text history for the workbench-owned conversation surface.
// A page is capped by row count and by a display excerpt per row. The excerpt
// never changes a row's seq, so pagination can address the original log record.
const fail = code => { throw Object.assign(new Error(code), { code }); };
const PAGE_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 8192;
const MAX_PAGE_RECORDS = 20000;
const MAX_INPUT_MESSAGES = 1000;
const MAX_RAW_TEXT = 262144;

function excerpt(text) {
  if (typeof text !== 'string' || !text.isWellFormed() || text.length > MAX_RAW_TEXT) fail('STREAM_PROTOCOL');
  if (text.length <= MAX_MESSAGE_CHARS) return { text, truncated: false };
  // Preserve both ends of a long record and state the exact source boundary.
  // Adjust a split surrogate pair so the replacement never corrupts the text.
  let headLength = Math.floor(MAX_MESSAGE_CHARS * 0.75);
  let tailLength = MAX_MESSAGE_CHARS - headLength;
  const headCode = text.charCodeAt(headLength - 1);
  if (headCode >= 0xD800 && headCode <= 0xDBFF) headLength--;
  let tailStart = text.length - tailLength;
  const tailCode = text.charCodeAt(tailStart);
  if (tailCode >= 0xDC00 && tailCode <= 0xDFFF) tailStart++;
  const shownStart = headLength;
  const shownEnd = text.length - tailStart;
  const marker = `\n…（已截取显示：开头 ${shownStart} 字符 + 末尾 ${shownEnd} 字符；原记录 ${text.length} 字符保留）…\n`;
  return {
    text: text.slice(0, headLength) + marker + text.slice(tailStart),
    truncated: true,
    originalLength: text.length,
    shownStart,
    shownEnd,
  };
}

function normalizeMessages(items, { maxItems = MAX_INPUT_MESSAGES } = {}) {
  if (!Array.isArray(items) || items.length > maxItems || !Number.isSafeInteger(maxItems) || maxItems < 1) fail('HISTORY_LIMIT');
  let previous = -1; const messages = []; let truncated = false;
  for (const item of items) {
    if (!item || !Number.isSafeInteger(item.seq) || item.seq <= previous || !['user', 'assistant'].includes(item.role)
      || typeof item.text !== 'string' || !item.text.isWellFormed() || item.text.length > MAX_RAW_TEXT) fail('STREAM_PROTOCOL');
    previous = item.seq;
    let view;
    if (item.truncated === true) {
      // The marker is part of the display text, so text.length may legitimately
      // exceed the original record length. Validate the source boundary, not
      // the marker-inflated display string.
      if (!Number.isSafeInteger(item.originalLength) || item.originalLength <= MAX_MESSAGE_CHARS
        || item.originalLength > MAX_RAW_TEXT || !Number.isSafeInteger(item.shownStart) || item.shownStart < 0
        || !Number.isSafeInteger(item.shownEnd) || item.shownEnd < 0 || item.shownStart + item.shownEnd > item.originalLength) fail('STREAM_PROTOCOL');
      view = { text: item.text, truncated: true, originalLength: item.originalLength, shownStart: item.shownStart, shownEnd: item.shownEnd };
    } else view = excerpt(item.text);
    truncated ||= view.truncated;
    messages.push({ seq: item.seq, role: item.role, ...view });
  }
  return { messages, truncated };
}

function mergeMessages(current, incoming) {
  const merged = new Map();
  for (const item of [...(Array.isArray(current) ? current : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    if (!item || !Number.isSafeInteger(item.seq) || !['user', 'assistant'].includes(item.role)
      || typeof item.text !== 'string' || !item.text.isWellFormed()) fail('STREAM_PROTOCOL');
    const previous = merged.get(item.seq);
    if (previous && (previous.role !== item.role || previous.text !== item.text)) fail('STREAM_PROTOCOL');
    if (!previous) merged.set(item.seq, {
      seq: item.seq, role: item.role, text: item.text,
      ...(item.truncated ? { truncated: true, originalLength: item.originalLength, shownStart: item.shownStart, shownEnd: item.shownEnd } : {}),
    });
  }
  return [...merged.values()].sort((a, b) => a.seq - b.seq);
}

function contentText(data) {
  return (data?.message?.content ?? data?.content ?? [])
    .filter(block => block?.type === 'text')
    .map(block => typeof block.text === 'string' ? block.text : '').join('\n');
}

// Convert official page/opening records to display messages without dropping a
// row. `nextBeforeSeq` is the first raw event seq, not the first visible text
// seq, so a page containing only tool/runtime context still advances safely.
function pageMessages(records, { beforeSeq } = {}) {
  if (!Array.isArray(records) || records.length > MAX_PAGE_RECORDS) fail('HISTORY_LIMIT');
  if (beforeSeq !== undefined && (!Number.isSafeInteger(beforeSeq) || beforeSeq < 0)) fail('STREAM_PROTOCOL');
  let previous = -1, truncated = false; const messages = [];
  for (const record of records) {
    const event = record?.event;
    if (!event || !Number.isSafeInteger(event.seq) || event.seq <= previous) fail('STREAM_PROTOCOL');
    if (beforeSeq !== undefined && event.seq >= beforeSeq) fail('STREAM_PROTOCOL');
    previous = event.seq;
    const user = event.type === 'user/message' && event.data?.source?.kind === 'user';
    const assistant = event.type === 'assistant/message';
    if (!user && !assistant) continue;
    const view = excerpt(contentText(event.data));
    truncated ||= view.truncated;
    messages.push({ seq: event.seq, role: user ? 'user' : 'assistant', ...view });
  }
  return {
    messages,
    truncated,
    nextBeforeSeq: records.length ? records[0].event.seq : null,
  };
}

module.exports = { PAGE_MESSAGES, MAX_MESSAGE_CHARS, excerpt, normalizeMessages, mergeMessages, pageMessages };
