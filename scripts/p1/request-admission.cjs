const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  const encoded = JSON.stringify(value);
  if (encoded === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
    throw new Error('Non-JSON request');
  }
  return encoded;
}

const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');

function publish(file, value) {
  const temp = file + '.' + crypto.randomUUID() + '.tmp';
  const fd = fs.openSync(temp, 'wx');
  try {
    fs.writeFileSync(fd, JSON.stringify(value, null, 2));
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  fs.renameSync(temp, file);
}

class RequestAdmission {
  #root;
  #inflight = new Map();

  constructor(root) {
    fs.mkdirSync(root, { recursive: true });
    if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Linked request ledger refused');
    this.#root = fs.realpathSync(root);
  }

  #location(request) {
    if (typeof request?.sessionId !== 'string' || typeof request.requestId !== 'string'
      || !request.sessionId || !request.requestId || request.requestId.length > 200) {
      throw new Error('Stable Session and request IDs required');
    }
    const key = hash(canonical([request.sessionId, request.requestId]));
    const dir = path.join(this.#root, key);
    if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) throw new Error('Linked request reservation refused');
    return { key, dir, file: path.join(dir, 'state.json'), requestHash: hash(canonical(request)) };
  }

  #read(location) {
    if (!fs.existsSync(location.file)) return { status: 'unknown' };
    if (fs.lstatSync(location.file).isSymbolicLink()) throw new Error('Linked request state refused');
    const state = JSON.parse(fs.readFileSync(location.file, 'utf8'));
    if (state.requestHash !== location.requestHash) throw new Error('Request ID reused with different content');
    return state;
  }

  async submit(request, dispatch) {
    const location = this.#location(request);
    if (this.#inflight.has(location.key)) {
      this.#read(location);
      return { ...await this.#inflight.get(location.key), duplicate: true };
    }
    try { fs.mkdirSync(location.dir); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const state = this.#read(location);
      return {
        accepted: ['accepted', 'completed'].includes(state.status),
        status: state.status === 'dispatching' ? 'unknown' : state.status,
        duplicate: true,
      };
    }
    const base = {
      version: 1, sessionId: request.sessionId, requestId: request.requestId,
      requestHash: location.requestHash,
    };
    // Reserve and flush BEFORE crossing the RPC boundary; uncertainty is never permission to resend.
    publish(location.file, { ...base, status: 'dispatching' });
    const task = Promise.resolve().then(async () => {
      try {
        const response = await dispatch(structuredClone(request));
        if (response?.accepted !== true) throw new Error('Acceptance not confirmed');
        publish(location.file, { ...base, status: 'accepted' });
        return { accepted: true, status: 'accepted', duplicate: false };
      } catch {
        publish(location.file, { ...base, status: 'unknown' });
        return { accepted: false, status: 'unknown', duplicate: false };
      }
    });
    this.#inflight.set(location.key, task);
    try { return await task; }
    finally { this.#inflight.delete(location.key); }
  }

  async reconcile(request, inspect) {
    const location = this.#location(request);
    const state = this.#read(location);
    if (!state.requestHash) throw new Error('Incomplete reservation requires manual review');
    if (this.#inflight.has(location.key)) throw new Error('Cannot reconcile a live dispatch');
    const observation = await inspect(request.sessionId, request.requestId);
    if (!Number.isInteger(observation?.occurrences) || observation.occurrences < 0) {
      throw new Error('Invalid reconciliation result');
    }
    const status = observation.occurrences > 1 ? 'conflict'
      : observation.occurrences === 1 ? (observation.completed ? 'completed' : 'accepted') : 'unknown';
    const next = { ...state, status };
    publish(location.file, next);
    return { status, occurrences: observation.occurrences };
  }
}

module.exports = { RequestAdmission, canonical, hash, publish };
