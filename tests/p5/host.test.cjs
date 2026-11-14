const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
const { owner, directory, validateTree, lockAddress } = require('../../src/main/agent/host-storage.cjs');
const { environment, startOwnedHost } = require('../../src/main/agent/owned-host.cjs');
const { inspectEvents, createNormalizer } = require('../../src/main/agent/session-protocol.cjs');
const dir = () => path.resolve('_work/p5/host-unit', randomUUID());
test('a failed worker spawn releases IPC and settles termination even when close is missing', async () => {
  const {child,exit} = require('../../src/main/agent/owned-host.cjs').forkWorker(path.join(dir(),'missing'),randomUUID(),'synthetic-validation');
  let timer, failure;
  try { child.on('error',e=>{failure=e.code;});await Promise.race([exit,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('spawn cleanup deadline')),3000);})]); }
  finally { clearTimeout(timer);if(child.connected)child.disconnect();child.kill(); }
  assert.equal(failure,'ENOENT');assert.equal(child.connected,false);
});
test('private ownership persists across instances and refuses relocated or corrupt manifests', () => {
  const root = dir(), a = owner(root, true); assert.deepEqual(owner(root), a);
  const relocated = dir(); fs.cpSync(root, relocated, { recursive: true }); assert.throws(() => owner(relocated), { code: 'HOST_STORAGE_CORRUPT' });
  for (const raw of ['{}', 'null', '[]', '{']) { fs.writeFileSync(path.join(root, 'owner.json'), raw); assert.throws(() => owner(root), { code: 'HOST_STORAGE_CORRUPT' }); }
});
test('an existing unmanaged directory is refused without opening its files', () => {
  const root = dir(); fs.mkdirSync(root, { recursive: true }); const file = path.join(root, 'private.md'); fs.writeFileSync(file, 'synthetic untouched');
  assert.throws(() => owner(root, true), { code: 'HOST_STORAGE_UNMANAGED' }); assert.equal(fs.readFileSync(file, 'utf8'), 'synthetic untouched'); assert.equal(fs.readdirSync(root).length, 1);
});
test('owned roots and their persisted children reject junctions and hardlinks', () => {
  const root = dir(); owner(root, true); const linked = dir(); fs.symlinkSync(root, linked, 'junction'); assert.throws(() => directory(linked), { code: 'HOST_STORAGE_UNSAFE' });
  fs.mkdirSync(path.join(root, 'home')); fs.symlinkSync(root, path.join(root, 'home/linked'), 'junction'); assert.throws(() => validateTree(root), { code: 'HOST_STORAGE_UNSAFE' });
  const other = dir(); owner(other, true); fs.linkSync(path.join(other, 'owner.json'), path.join(other, 'other.json')); assert.throws(() => validateTree(other), { code: 'HOST_STORAGE_LIMIT' });
});
test('worker environment never inherits provider keys, proxy settings, Node hooks or original home', () => {
  const root = dir(), env = environment(root);
  for (const key of ['OPENAI_API_KEY', 'DEEPSEEK_API_KEY', 'NODE_OPTIONS', 'NODE_PATH', 'HTTPS_PROXY', 'HTTP_PROXY', 'DSH_PATCH']) assert.equal(env[key], undefined);
  assert.equal(env.USERPROFILE, path.join(root, 'user')); assert.equal(env.DSH_HOME, path.join(root, 'home')); assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(lockAddress(root), lockAddress(path.resolve(root))); assert.notEqual(lockAddress(root), lockAddress(dir()));
});
test('a real model or unspecified mode is rejected before creating any host storage', async () => {
  const root = dir(); for (const mode of [undefined, 'real-model']) await assert.rejects(startOwnedHost({ root, mode }), { code: 'INVALID_HOST' }); assert.equal(fs.existsSync(root), false);
});
const event = (seq, type, data) => ({ seq, type, data });
const history = () => [event(0, 'turn/start', { turn: 1 }), event(1, 'user/message', { source: { kind: 'user', rpcId: 'r1' }, content: [{ type: 'text', text: 'one' }] }), event(2, 'turn/end', { turn: 1, reason: { kind: 'completed' } })];
test('historical request evidence binds the user source to its own completed turn', () => {
  assert.deepEqual(inspectEvents(history(), 'r1'), { occurrences: 1, completed: true, outcome: 'completed' });
  assert.deepEqual(inspectEvents(history(), 'absent'), { occurrences: 0, completed: false });
  const h = history(); h[2].data.turn = 2; assert.deepEqual(inspectEvents(h, 'r1'), { occurrences: 1, completed: false });
});
test('cold synthetic interrupted closers are never accepted as actual terminal evidence', () => {
  const h = history(); h[2].data.reason.kind = 'interrupted'; assert.deepEqual(inspectEvents(h, 'r1'), { occurrences: 1, completed: false });
});
test('duplicate requests and multiple requests in one turn cannot be misclassified as completed', () => {
  const h = history(); h.splice(2, 0, event(2, 'user/message', { source: { kind: 'user', rpcId: 'r1' } })); assert.equal(inspectEvents(h, 'r1').occurrences, 2);
  h[2].data.source.rpcId = 'r2'; assert.equal(inspectEvents(h, 'r1').completed, false);
});
test('official normalization preserves all dense events and correlates text chunks through the actual user event', () => {
  const frames = [], normalize = createNormalizer('s', f => frames.push(f)); normalize({ type: 'snapshot', header: { id: 's' }, cursor: -1, records: [] });
  for (const e of history().slice(0, 2)) normalize({ type: 'event', event: e });
  normalize({ type: 'assistant-stream', frame: { type: 'chunk', chunk: { type: 'text-delta', text: 'answer' } } });
  normalize({ type: 'event', event: event(2, 'step/end', { turn: 1 }) }); normalize({ type: 'event', event: event(3, 'turn/end', { turn: 1, reason: { kind: 'aborted' } }) });
  assert.deepEqual(frames.filter(f => f.type === 'event').map(f => f.seq), [0, 1, 2, 3]); assert.equal(frames.find(f => f.type === 'delta').requestId, 'r1'); assert.equal(frames.at(-1).outcome, 'aborted');
});
test('foreign snapshots, event gaps and conflicting request sources fail closed', () => {
  assert.throws(() => createNormalizer('s', () => {})({ type: 'snapshot', header: { id: 'other' }, cursor: -1 }), { code: 'STREAM_PROTOCOL' });
  const n = createNormalizer('s', () => {}); n({ type: 'snapshot', header: { id: 's' }, cursor: -1 });
  assert.throws(() => n({ type: 'event', event: event(2, 'other', {}) }), { code: 'STREAM_GAP' });
  const m = createNormalizer('s', () => {}); m({ type: 'snapshot', header: { id: 's' }, cursor: -1 }); for (const e of history().slice(0, 2)) m({ type: 'event', event: e });
  assert.throws(() => m({ type: 'event', event: event(2, 'user/message', { source: { kind: 'user', rpcId: 'r2' } }) }), { code: 'STREAM_REQUEST_AMBIGUOUS' });
});
test('oversized event history is refused before indexing', () => {
  assert.throws(() => inspectEvents(Array(100001).fill(null), 'r'), { code: 'HISTORY_LIMIT' });
});
