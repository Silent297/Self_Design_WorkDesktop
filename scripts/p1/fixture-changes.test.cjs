const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FixtureChanges } = require('./fixture-changes.cjs');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p1-changes-'));
  const file = path.join(root, 'fixture.md');
  fs.writeFileSync(file, 'original fixture\n');
  const service = new FixtureChanges(root);
  const controller = service.controller();
  const propose = (after = 'approved fixture\n') => service.propose({
    target: 'fixture.md', after, sessionId: 'fixture-session',
  });
  return { root, file, service, controller, propose };
}

test('preview alone does not change the target and a model cannot forge approval', () => {
  const { file, controller, propose } = fixture();
  propose();
  assert.equal(fs.readFileSync(file, 'utf8'), 'original fixture\n');
  assert.throws(() => controller.apply({}), /capability/);
});

test('approval binds exact revision; apply and undo are idempotent', () => {
  const { file, service, controller, propose } = fixture();
  const preview = propose();
  const capability = controller.approve(preview);
  assert.equal(controller.apply(capability).duplicate, false);
  assert.equal(controller.apply(capability).duplicate, true);
  assert.equal(service.read(), preview.after);
  controller.undo(preview.id);
  assert.equal(controller.undo(preview.id).duplicate, true);
  assert.equal(fs.readFileSync(file, 'utf8'), preview.before);
});

test('revising an approved proposal invalidates its capability', () => {
  const { service, controller, propose } = fixture();
  const preview = propose();
  const capability = controller.approve(preview);
  const revised = service.propose({
    target: 'fixture.md', after: 'revised fixture\n', sessionId: 'fixture-session',
  }, preview.id);
  assert.equal(revised.revision, 2);
  assert.throws(() => controller.apply(capability), /Stale/);
  controller.apply(controller.approve(revised));
  assert.equal(service.read(), revised.after);
});

test('rejecting approval prevents writing', () => {
  const { service, controller, propose } = fixture();
  const preview = propose();
  const capability = controller.approve(preview);
  controller.reject(preview.id);
  assert.throws(() => controller.apply(capability), /not approved/);
  assert.equal(service.read(), preview.before);
});

test('external edits block apply and undo without overwriting newer content', () => {
  const { file, service, controller, propose } = fixture();
  const preview = propose();
  const capability = controller.approve(preview);
  fs.writeFileSync(file, 'external\n');
  assert.throws(() => controller.apply(capability), /External change/);
  assert.equal(service.read(), 'external\n');
  const fresh = propose();
  controller.apply(controller.approve(fresh));
  fs.writeFileSync(file, 'newer external\n');
  assert.throws(() => controller.undo(fresh.id), /conflicts/);
  assert.equal(service.read(), 'newer external\n');
});

test('restart permits undo but never restores an in-memory approval capability', () => {
  const { root, service, controller, propose } = fixture();
  const preview = propose();
  const capability = controller.approve(preview);
  assert.throws(() => new FixtureChanges(root).controller().apply(capability), /capability/);
  controller.apply(capability);
  new FixtureChanges(root).controller().undo(preview.id);
  assert.equal(service.read(), preview.before);
});

test('path traversal, ADS, alternate targets and approval fields are rejected', () => {
  const { service } = fixture();
  for (const target of ['../fixture.md', 'fixture.md:stream', 'C:\\outside.md', 'else.md', 'fixture.md\\child']) {
    assert.throws(() => service.propose({ target, after: 'denied', sessionId: 's' }), /outside/);
  }
  assert.throws(() => service.propose({
    target: 'fixture.md', after: 'denied', sessionId: 's', approved: true,
  }), /Invalid proposal/);
});

test('hard-linked targets are rejected even after a valid preview', () => {
  const { root, file, controller, propose } = fixture();
  const preview = propose();
  const capability = controller.approve(preview);
  fs.linkSync(file, path.join(root, 'alias.md'));
  assert.throws(() => controller.apply(capability), /Linked/);
  assert.equal(fs.readFileSync(file, 'utf8'), preview.before);
});
