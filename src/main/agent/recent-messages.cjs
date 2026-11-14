const { fail } = require('./host-storage.cjs');
const LIMIT = 32768, COUNT = 100;
function recentMessages(items) {
  if (!Array.isArray(items) || items.length > 1000) fail('STREAM_LIMIT');
  let previous = -1, size = 0, truncated = false; const messages = [];
  for (const item of items) {
    if (!item || !Number.isSafeInteger(item.seq) || item.seq <= previous || !['user','assistant'].includes(item.role)
      || typeof item.text !== 'string' || !item.text.isWellFormed() || item.text.length > 262144) fail('STREAM_PROTOCOL');
    previous = item.seq;
    const text = item.text.length > LIMIT ? item.text.slice(-LIMIT).toWellFormed() : item.text;
    truncated ||= text !== item.text;
    messages.push({ seq:item.seq, role:item.role, text }); size += text.length;
    while (messages.length > COUNT || size > LIMIT) { size -= messages.shift().text.length; truncated = true; }
  }
  return { messages, truncated };
}
module.exports = { recentMessages };
