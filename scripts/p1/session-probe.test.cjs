const { test } = require('node:test');
const assert = require('node:assert/strict');
const { safeError } = require('./session-probe.cjs');

test('removes startup URLs from diagnostics', () => {
  const result = safeError(new Error('failed http://127.0.0.1:1234/?token=private-token'));
  assert.equal(result.message, 'failed [URL]');
});

test('redacts named credential fields without dropping error codes', () => {
  const error = new Error('token=private-token cookie: private-cookie api_key=private-key');
  error.code = 'P1_TEST';
  const result = safeError(error);
  assert.equal(result.code, 'P1_TEST');
  assert.equal(result.message.includes('private-'), false);
});

test('limits diagnostic size', () => {
  assert.equal(safeError(new Error('x'.repeat(3000))).message.length, 1400);
});

test('preserves nonsecret runtime errors', () => {
  assert.equal(safeError(new TypeError('env.get is not a function')).name, 'TypeError');
  assert.equal(safeError(new Error('Session is busy')).message, 'Session is busy');
});
