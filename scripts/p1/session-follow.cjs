const crypto = require('node:crypto');
const { installed } = require('./session-probe.cjs');

async function followSession(socket, sessionId, initialSeq) {
  const protocol = await installed('dsh-api-gateway', 'lib/types/stream-protocol.js');
  const streamId = 'p1-follow-' + crypto.randomUUID();
  const stats = { snapshots: 0, events: 0, assistantFrames: 0, chunks: 0, gaps: 0, lastSeq: initialSeq };
  let snapshotResolve;
  let chunkResolve;
  let failure;
  const firstSnapshot = new Promise((resolve) => { snapshotResolve = resolve; });
  const firstChunk = new Promise((resolve) => { chunkResolve = resolve; });
  const send = (frame) => socket.send(JSON.stringify(
    protocol.parseRemoteStreamClientMessage(JSON.stringify(frame))));
  const listener = (bytes) => {
    try {
      const frame = protocol.parseRemoteStreamServerMessage(bytes.toString('utf8'));
      if (frame.streamId !== streamId) return;
      if (frame.type === 'error') {
        failure = new Error('Session follow failed');
        failure.code = frame.error.code;
        snapshotResolve();
        chunkResolve();
        return;
      }
      if (frame.type !== 'item') return;
      const value = frame.value;
      if (value.type === 'snapshot') {
        stats.snapshots++;
        stats.sessionIdMatches = value.header?.id === sessionId;
        stats.initialSeqMatches = value.cursor === initialSeq;
        stats.lastSeq = value.cursor;
        stats.snapshotKeys = Object.keys(value);
        stats.cursorKeys = value.cursor && typeof value.cursor === 'object' ? Object.keys(value.cursor) : [];
        stats.snapshotNumericFields = Object.fromEntries(Object.entries(value).filter(([, field]) => typeof field === 'number'));
        snapshotResolve();
      } else if (value.type === 'event') {
        if (value.event.seq !== stats.lastSeq + 1) stats.gaps++;
        stats.lastSeq = value.event.seq;
        stats.events++;
      } else if (value.type === 'assistant-stream') {
        stats.assistantFrames++;
        if (value.frame?.type === 'chunk') {
          stats.chunks++;
          chunkResolve();
        }
      }
    } catch {
      failure = new Error('Official stream parser rejected a frame');
      snapshotResolve();
      chunkResolve();
    }
  };
  socket.on('message', listener);
  send({
    type: 'open', streamId, endpoint: 'session/follow',
    payload: { args: { request: { address: { kind: 'session', sessionId }, assistantStream: true, maxMessages: 4 } } },
  });
  async function bounded(promise, label) {
    let timer;
    try {
      await Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label)), 20000); }),
      ]);
      if (failure) throw failure;
    } finally { clearTimeout(timer); }
  }
  return {
    stats,
    ready: () => bounded(firstSnapshot, 'Session snapshot deadline exceeded'),
    firstChunk: () => bounded(firstChunk, 'Assistant stream chunk deadline exceeded'),
    dispose: () => {
      if (socket.readyState === 1) send({ type: 'cancel', streamId });
      socket.off('message', listener);
    },
  };
}

module.exports = { followSession };
