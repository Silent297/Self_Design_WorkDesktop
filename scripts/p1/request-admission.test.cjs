const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { RequestAdmission } = require('./request-admission.cjs');

const request = () => ({
  sessionId: 'fixture-session', requestId: 'fixture-request',
  mode: 'queue', content: [{ type: 'text', text: 'fixture only' }],
});
const root = () => fs.mkdtempSync(path.join(os.tmpdir(), 'p1-admission-'));

test('concurrent retries dispatch once, including a second adapter instance', async () => {
  const dir = root();
  const first = new RequestAdmission(dir);
  const second = new RequestAdmission(dir);
  let dispatches = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const dispatch = async () => { dispatches++; await gate; return { accepted: true }; };
  const tasks = Array.from({ length: 12 }, () => first.submit(request(), dispatch));
  const other = await second.submit(request(), dispatch);
  assert.equal(other.status, 'unknown');
  release();
  assert.ok((await Promise.all(tasks)).every((item) => item.accepted));
  assert.equal(dispatches, 1);
  assert.equal((await second.submit(request(), dispatch)).accepted, true);
  assert.equal(dispatches, 1);
});

test('the same request ID with different content is rejected, even in flight', async () => {
  const service = new RequestAdmission(root());
  let release;
  const task = service.submit(request(), () => new Promise((resolve) => { release = resolve; }));
  await Promise.resolve();
  await assert.rejects(service.submit({ ...request(), content: [] }, () => assert.fail('redispatched')), /different content/);
  release({ accepted: true });
  await task;
});

test('lost acceptance stays unknown across restart and never blindly retries', async () => {
  const dir = root();
  let dispatches = 0;
  const lost = await new RequestAdmission(dir).submit(request(), async () => {
    dispatches++;
    throw new Error('response lost after server acceptance');
  });
  assert.equal(lost.status, 'unknown');
  const reopened = new RequestAdmission(dir);
  assert.equal((await reopened.submit(request(), () => assert.fail('unsafe retry'))).status, 'unknown');
  assert.equal((await reopened.reconcile(request(), async () => ({
    occurrences: 1, completed: true,
  }))).status, 'completed');
  assert.equal((await reopened.submit(request(), () => assert.fail('repeated after recovery'))).status, 'completed');
  assert.equal(dispatches, 1);
});

test('absence of a durable event is not proof that a request was never accepted', async () => {
  const service = new RequestAdmission(root());
  await service.submit(request(), async () => { throw new Error('timeout'); });
  assert.equal((await service.reconcile(request(), async () => ({ occurrences: 0 }))).status, 'unknown');
  assert.equal((await service.submit(request(), () => assert.fail('unsafe resend'))).accepted, false);
});

test('already duplicated server history is reported as conflict, not silently repaired', async () => {
  const service = new RequestAdmission(root());
  await service.submit(request(), async () => ({ accepted: true }));
  assert.equal((await service.reconcile(request(), async () => ({ occurrences: 2 }))).status, 'conflict');
  assert.equal((await service.submit(request(), () => assert.fail('redispatch conflict'))).status, 'conflict');
});

test('partial reservation left by a crash fails closed', async () => {
  const dir = root();
  const { canonical, hash } = require('./request-admission.cjs');
  fs.mkdirSync(path.join(dir, hash(canonical(['fixture-session', 'fixture-request']))));
  const service = new RequestAdmission(dir);
  assert.equal((await service.submit(request(), () => assert.fail('partial claim resent'))).status, 'unknown');
});

test('stable canonical form ignores key order but preserves content changes', async () => {
  const service = new RequestAdmission(root());
  await service.submit(request(), async () => ({ accepted: true }));
  const value = request();
  const reordered = { content: value.content, mode: value.mode, requestId: value.requestId, sessionId: value.sessionId };
  assert.equal((await service.submit(reordered, () => assert.fail('key order caused duplicate'))).duplicate, true);
});
