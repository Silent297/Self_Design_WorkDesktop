const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { archivePath } = require('./runtime-probe.cjs');

test('installation reads remain below the archive', () => {
  const archive = 'D:\\DSHDesktop\\Official\\resources\\app.asar';
  assert.equal(archivePath('package.json'), path.join(archive, 'package.json'));
  assert.equal(archivePath('dsh/../package.json'), path.join(archive, 'package.json'));
});

for (const input of ['', '..', '../outside', '..\\app.asar.other\\file',
  'C:\\Windows\\win.ini', '\\\\host\\share\\file', 'D:relative', 'file:stream', 'bad\0file']) {
  test(`rejects unsafe archive path ${JSON.stringify(input)}`, () => {
    assert.throws(() => archivePath(input));
  });
}
