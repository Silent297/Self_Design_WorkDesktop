const fs = require('node:fs');
function createStartupStatus(output) {
  let status = 'starting';
  function finish(value) {
    if (status !== 'starting') return false;
    if (output) fs.writeFileSync(output, JSON.stringify({ ...value, pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' });
    status = value.status;
    return true;
  }
  return {
    ready(visible) { return visible === true && finish({ status: 'ready', visible: true }); },
    fail(stage, error) {
      return finish({ status: 'failed', stage, error: String(error?.stack || error).slice(0, 6000) });
    },
    get settled() { return status !== 'starting'; },
  };
}
module.exports = { createStartupStatus };
