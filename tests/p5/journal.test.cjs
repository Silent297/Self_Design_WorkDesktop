const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { randomUUID, createHash } = require('node:crypto'), { spawn } = require('node:child_process');
const { createRequestJournal } = require('../../src/main/agent/request-journal.cjs');
const request = (extra = {}) => ({ hostId: 'host-fixture', sessionId: 'session-fixture', requestId: 'request-fixture', text: 'Synthetic private prompt', ...extra });
function fixture(options) {
  const base = path.resolve('_work/p5/journal-unit', randomUUID()); fs.mkdirSync(base, { recursive: true });
  const root = path.join(base, 'journal'); return { base, root, journal: createRequestJournal(root, options) };
}
const intentFile = root => path.join(root, fs.readdirSync(root)[0], 'intent.json');
test('admission is flushed before dispatch, stores only identity and digest, and does not mutate the request', async () => {
  const f = fixture(), input = request();
  const result = await f.journal.submit(input, async sent => {
    const raw = fs.readFileSync(intentFile(f.root), 'utf8'); assert.ok(!raw.includes(input.text));
    assert.equal(new Set(fs.readdirSync(path.dirname(intentFile(f.root)))).size, 1);
    sent.text = 'mutated by transport'; return { accepted: true };
  });
  assert.equal(result.status, 'accepted'); assert.equal(input.text, 'Synthetic private prompt');
  const files = fs.readdirSync(path.dirname(intentFile(f.root))).map(name => fs.readFileSync(path.join(path.dirname(intentFile(f.root)), name), 'utf8')).join('');
  assert.ok(!files.includes(input.text) && !files.includes('mutated by transport'));
});
test('same-instance concurrent duplicate joins exactly one dispatch', async () => {
  const f = fixture(); let release, calls = 0;
  const first = f.journal.submit(request(), () => { calls++; return new Promise(resolve => { release = resolve; }); });
  const second = f.journal.submit(request(), () => { calls++; });
  await new Promise(resolve => setImmediate(resolve)); release({ accepted: true });
  const result = await Promise.all([first, second]); assert.equal(calls, 1); assert.equal(result[1].duplicate, true); assert.ok(result.every(r => r.accepted));
});
test('fresh instance never retries a live or completed reservation', async () => {
  const f = fixture(); let release, calls = 0;
  const pending = f.journal.submit(request(), () => { calls++; return new Promise(resolve => { release = resolve; }); });
  const other = createRequestJournal(f.root);
  assert.equal((await other.submit(request(), () => { calls++; })).status, 'unknown');
  await new Promise(resolve => setImmediate(resolve)); release({ accepted: true }); await pending;
  f.journal.terminal(request(), 'completed'); assert.equal((await other.submit(request(), () => { calls++; })).status, 'completed'); assert.equal(calls, 1);
});
test('same ID with changed text or scope cannot become an accidental retry', async () => {
  const f = fixture(); await f.journal.submit(request(), async () => ({ accepted: true }));
  await assert.rejects(f.journal.submit(request({ text: 'changed' }), () => assert.fail('must not dispatch')), { code: 'REQUEST_MISMATCH' });
  // Different host identity is a different storage scope, not deduplication evidence.
  let calls = 0; await f.journal.submit(request({ hostId: 'other-host' }), async () => { calls++; return { accepted: true }; }); assert.equal(calls, 1);
});
test('timeout or missing/negative acceptance remains unknown and cannot authorize retry after restart', async () => {
  for (const dispatch of [async () => { throw Error('private URL/token must not escape'); }, async () => ({}), async () => ({ accepted: false })]) {
    const f = fixture(); assert.equal((await f.journal.submit(request(), dispatch)).status, 'unknown');
    const result = await createRequestJournal(f.root).submit(request(), () => assert.fail('must not retry')); assert.equal(result.status, 'unknown'); assert.equal(result.duplicate, true);
  }
});
test('crash after intent or immediately before RPC leaves an unreplayable reservation', async () => {
  for (const stage of ['after-intent', 'before-dispatch']) {
    const f = fixture({ fault(where) { if (where === stage) throw Error('synthetic crash'); } });
    await assert.rejects(f.journal.submit(request(), () => assert.fail('no RPC')));
    const recovered = createRequestJournal(f.root); assert.equal(recovered.lookup(request()).status, 'unknown');
    assert.equal((await recovered.submit(request(), () => assert.fail('no replay'))).duplicate, true);
  }
});
test('accepted receipt survives a caller crash, without resending the prompt', async () => {
  const f = fixture({ fault(where) { if (where === 'after-accepted') throw Error('synthetic crash'); } });
  await assert.rejects(f.journal.submit(request(), async () => ({ accepted: true })));
  assert.equal((await createRequestJournal(f.root).submit(request(), () => assert.fail('no retry'))).status, 'accepted');
});
test('manual abandonment keeps unknown evidence, releases only the send barrier and forbids the old ID', async () => {
  const f = fixture(); await f.journal.submit(request(), async () => ({}));
  const abandoned = f.journal.abandon(request());
  assert.equal(abandoned.status, 'abandoned'); assert.equal(abandoned.outcome, null); assert.equal(abandoned.accepted, false);
  assert.deepEqual(f.journal.unsettled('host-fixture', 'session-fixture'), []);
  assert.equal(f.journal.lookup(request()).status, 'abandoned');
  await assert.rejects(f.journal.submit(request(), () => assert.fail('abandoned ID must never dispatch')), { code: 'REQUEST_ABANDONED' });
  let calls = 0; assert.equal((await f.journal.submit(request({ requestId: 'request-new' }), async () => { calls++; return { accepted: true }; })).status, 'accepted'); assert.equal(calls, 1);
  assert.equal(createRequestJournal(f.root).abandon(request()).status, 'abandoned');
});
test('abandon is mutually exclusive with an inflight dispatch and never replays it', async () => {
  const f = fixture(); let release, dispatches = 0;
  const pending = f.journal.submit(request(), () => { dispatches++; return new Promise(resolve => { release = resolve; }); });
  await new Promise(resolve => setImmediate(resolve));
  assert.throws(() => f.journal.abandon(request()), { code: 'REQUEST_BUSY' });
  release({ accepted: true }); assert.equal((await pending).status, 'accepted');
  assert.equal(f.journal.abandon(request()).status, 'abandoned'); assert.equal(dispatches, 1);
  await assert.rejects(f.journal.submit(request(), () => { dispatches++; return { accepted: true }; }), { code: 'REQUEST_ABANDONED' });
  assert.equal(dispatches, 1);
});
test('reconciliation is explicit, monotonic, detects duplicates, and never dispatches', async () => {
  const f = fixture(); await f.journal.submit(request(), async () => ({}));
  assert.equal((await f.journal.reconcile(request(), async () => ({ occurrences: 0, completed: false }))).status, 'unknown');
  assert.equal((await f.journal.reconcile(request(), async scope => { assert.ok(!('text' in scope)); return { occurrences: 1, completed: false }; })).status, 'accepted');
  assert.equal((await f.journal.reconcile(request(), async () => ({ occurrences: 0, completed: false }))).status, 'accepted');
  assert.equal((await f.journal.reconcile(request(), async () => ({ occurrences: 1, completed: true, outcome: 'aborted' }))).outcome, 'aborted');
  assert.equal((await f.journal.reconcile(request(), async () => ({ occurrences: 2, completed: false }))).status, 'conflict');
  assert.equal((await f.journal.reconcile(request(), async () => ({ occurrences: 1, completed: true, outcome: 'aborted' }))).status, 'conflict');
});
test('reconciliation refuses incomplete or ambiguous evidence and live same-instance dispatch', async () => {
  const f = fixture(); let release;
  const pending = f.journal.submit(request(), () => new Promise(resolve => { release = resolve; }));
  await assert.rejects(f.journal.reconcile(request(), async () => assert.fail('no inspect')), { code: 'REQUEST_BUSY' });
  await new Promise(resolve => setImmediate(resolve)); release({}); await pending;
  for (const observed of [{ occurrences: -1, completed: false }, { occurrences: 0, completed: true }, { occurrences: 2, completed: true }, { occurrences: 1, completed: true }, { occurrences: 1 }]) {
    await assert.rejects(f.journal.reconcile(request(), async () => observed), { code: 'INVALID_EVIDENCE' });
  }
});
test('only selected host/session unsettled records are returned; completed requests leave the barrier', async () => {
  const f = fixture();
  await f.journal.submit(request(), async () => ({})); await f.journal.submit(request({ sessionId: 'other-session' }), async () => ({}));
  assert.equal(f.journal.unsettled('host-fixture', 'session-fixture').length, 1);
  f.journal.terminal(request(), 'failed'); assert.deepEqual(f.journal.unsettled('host-fixture', 'session-fixture'), []);
});
test('invalid IDs, extra fields and oversized/nontext bodies are rejected before disk admission', async () => {
  const f = fixture();
  for (const input of [request({ hostId: '../x' }), request({ requestId: '' }), request({ requestId: 'a'.repeat(201) }), request({ text: ' ' }), request({ text: 'x'.repeat(16001) }), request({ text: '\ud800' }), request({ text: '\0' }), request({ tool: 'shell' })]) {
    await assert.rejects(f.journal.submit(input, () => assert.fail('no dispatch')), { code: 'INVALID_REQUEST' });
  }
  assert.deepEqual(fs.readdirSync(f.root), []);
});
test('torn, oversized and checksum-invalid records fail closed without replacing the evidence', async () => {
  for (const raw of ['{', 'x'.repeat(4097), JSON.stringify({ data: {}, sha256: 'bad' })]) {
    const f = fixture(); await f.journal.submit(request(), async () => ({})); const file = intentFile(f.root); fs.writeFileSync(file, raw);
    await assert.rejects(createRequestJournal(f.root).submit(request(), () => assert.fail('no replay')), { code: 'JOURNAL_CORRUPT' }); assert.equal(fs.readFileSync(file, 'utf8'), raw);
  }
});
test('an empty reservation after a crash is preserved and refused', async () => {
  const f = fixture(); const key = createHash('sha256').update(JSON.stringify({ hostId: request().hostId, sessionId: request().sessionId, requestId: request().requestId })).digest('hex');
  fs.mkdirSync(path.join(f.root, key)); await assert.rejects(f.journal.submit(request(), () => assert.fail('no replay')), { code: 'JOURNAL_INCOMPLETE' });
});
test('root replacement, junctions and hard-linked records are refused', async () => {
  const f = fixture(); await f.journal.submit(request(), async () => ({}));
  const file = intentFile(f.root); fs.linkSync(file, path.join(f.base, 'hardlink.json')); assert.throws(() => f.journal.lookup(request()), { code: 'JOURNAL_CORRUPT' });
  const g = fixture(); fs.renameSync(g.root, g.root + '-original'); fs.mkdirSync(g.root); assert.throws(() => g.journal.unsettled('host-fixture', 'session-fixture'), { code: 'JOURNAL_REPLACED' });
  const linked = path.join(g.base, 'linked'); fs.symlinkSync(g.root, linked, process.platform === 'win32' ? 'junction' : 'dir'); assert.throws(() => createRequestJournal(linked), { code: 'JOURNAL_UNSAFE' });
});
test('real competing processes reserve the same request before at most one RPC boundary', async () => {
  const f = fixture(), log = path.join(f.base, 'dispatch.log');
  const child = () => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'journal-child.cjs'), f.root, log], { env: { ...process.env }, windowsHide: true, timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = ''; p.stdout.on('data', x => { out += x; }); p.stderr.on('data', x => { err += x; }); p.on('error', reject); p.on('close', code => code ? reject(Error(err || 'child failed')) : resolve(JSON.parse(out)));
  });
  const result = await Promise.all([child(), child()]); assert.equal(fs.readFileSync(log, 'utf8'), 'dispatch\n'); assert.equal(result.filter(x => !x.duplicate).length, 1);
});
test('storage flush failure cannot cross the initial RPC boundary or return a false acceptance', async () => {
  const native = process.versions.electron ? require('original-fs') : fs;
  for (const failAt of [1, 2]) {
    const f = fixture(), original = native.fsyncSync; let flushes = 0, calls = 0;
    native.fsyncSync = function(fd) { if (++flushes === failAt) throw Object.assign(Error('synthetic full disk'), { code: 'ENOSPC' }); return original.call(this, fd); };
    try { await assert.rejects(f.journal.submit(request(), async () => { calls++; return { accepted: true }; }), { code: 'ENOSPC' }); }
    finally { native.fsyncSync = original; }
    assert.equal(calls, failAt === 1 ? 0 : 1);
    assert.equal((await createRequestJournal(f.root).submit(request(), () => assert.fail('no replay after storage failure'))).duplicate, true);
  }
});
