const path = require('node:path');
const { EventEmitter } = require('node:events');
const { startOwnedHost } = require('./owned-host.cjs');
const { directory } = require('./host-storage.cjs');

function createStandaloneHost(utilityProcess) {
  function launchWorker(root, nonce, mode, recovery, digest, journalDigest) {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const temp = path.join(root, 'tmp');
    directory(temp, true);
    const processHandle = utilityProcess.fork(path.join(__dirname, 'standalone-worker.cjs'),
      [root, nonce, mode, recovery, digest, journalDigest], {
        serviceName: 'WorkDesktop Agent',
        cwd: root,
        env: {
          SystemRoot: systemRoot,
          WINDIR: systemRoot,
          TEMP: temp,
          TMP: temp,
        },
        stdio: 'ignore',
      });
    const child = new EventEmitter();
    child.connected = true;
    Object.defineProperty(child, 'pid', { get: () => processHandle.pid });
    child.send = (message, callback) => {
      try { processHandle.postMessage(message); callback?.(null); } catch (error) { callback?.(error); }
    };
    let killRequested = false;
    child.kill = () => {
      killRequested = true;
      return processHandle.kill();
    };
    processHandle.on('spawn', () => { if (killRequested) processHandle.kill(); });
    processHandle.on('message', message => child.emit('message', message));
    processHandle.on('exit', code => {
      child.connected = false;
      child.emit('close', code);
    });
    processHandle.on('error', () => child.emit('error', new Error('HOST_ERROR')));
    return { child, exit: new Promise(resolve => child.once('close', resolve)) };
  }
  return options => startOwnedHost({ ...options, launchWorker });
}

module.exports = { createStandaloneHost };
