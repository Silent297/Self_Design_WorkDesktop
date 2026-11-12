const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { testDirectory } = require('../p2/test-directory.cjs');
const { createStartupStatus } = require('../../src/main/startup-status.cjs');
test('startup: a hidden window cannot report success', () => {
  const output = path.join(testDirectory('startup-hidden-'), 'status.json');
  const status = createStartupStatus(output);
  assert.equal(status.ready(false), false);
  assert.equal(fs.existsSync(output), false);
  assert.equal(status.ready(true), true);
  assert.equal(JSON.parse(fs.readFileSync(output)).status, 'ready');
});
test('startup: failure cannot be overwritten by a late ready event', () => {
  const output = path.join(testDirectory('startup-failed-'), 'status.json');
  const status = createStartupStatus(output);
  status.fail('renderer', new Error('synthetic failure'));
  assert.equal(status.ready(true), false);
  const result = JSON.parse(fs.readFileSync(output));
  assert.equal(result.status, 'failed');
  assert.equal(result.stage, 'renderer');
  assert.match(result.error, /synthetic failure/);
});
test('startup: later runtime errors do not replace the startup receipt', () => {
  const output = path.join(testDirectory('startup-ready-'), 'status.json');
  const status = createStartupStatus(output);
  status.ready(true);
  assert.equal(status.fail('later', 'failure'), false);
  assert.equal(JSON.parse(fs.readFileSync(output)).status, 'ready');
});
