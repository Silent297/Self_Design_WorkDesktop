const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { defaults, validate } = require('../shared/layout.cjs');
function createPreferences(directory) {
  const filename = path.join(directory, 'layout.json');
  return {
    read() {
      try { return { state: validate(JSON.parse(fs.readFileSync(filename, 'utf8'))), recovered: false }; }
      catch (error) {
        if (error.code === 'ENOENT') return { state: defaults(), recovered: false };
        if (error instanceof SyntaxError || error.message === 'Invalid layout') {
          fs.renameSync(filename, `${filename}.invalid-${randomUUID()}`);
          return { state: defaults(), recovered: true };
        }
        throw error;
      }
    },
    write(input) {
      const state = validate(input);
      fs.mkdirSync(directory, { recursive: true });
      const temp = `${filename}.${randomUUID()}.tmp`;
      try {
        fs.writeFileSync(temp, JSON.stringify(state), { flag: 'wx' });
        fs.renameSync(temp, filename);
      } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
      return state;
    },
  };
}
module.exports = { createPreferences };
