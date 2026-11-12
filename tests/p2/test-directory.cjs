const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function testDirectory(prefix) {
  const root = path.resolve(process.env.P2_TEST_ROOT || os.tmpdir());
  fs.mkdirSync(root, { recursive: true });
  const dir = path.join(root, `${prefix}${randomUUID()}`);
  // mkdir (without recursive) refuses collisions and works in the target Electron runtime.
  fs.mkdirSync(dir);
  return dir;
}

module.exports = { testDirectory };
