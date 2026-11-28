const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const executableName = 'DeepSeek Harness.exe';
const legacyDirectory = 'D:\\DSHDesktop\\Official';
const supported = {
  executable: '7ae939b5a82b220fbd8ad04dfbafaaedb5a49ab43dc884a5db6381f678dd0cc4',
  archive: 'e1b6f25fa937da98086c3e77af77aa14791105963c4d337a1c42179d232c6915',
};
const failure = code => Object.assign(new Error(code), { code });

function digest(file) {
  const descriptor = fs.openSync(file, 'r');
  try {
    const hash = createHash('sha256');
    const chunk = Buffer.allocUnsafe(1024 * 1024);
    for (let length; (length = fs.readSync(descriptor, chunk, 0, chunk.length, null)) > 0;) {
      hash.update(chunk.subarray(0, length));
    }
    return hash.digest('hex');
  } finally { fs.closeSync(descriptor); }
}

function localExecutable(file) {
  return typeof file === 'string' && /^[A-Za-z]:[\\/]/.test(file)
    && path.win32.basename(file).toLowerCase() === executableName.toLowerCase();
}

function verifyRuntime(file) {
  if (!localExecutable(file)) throw failure('DSH_RUNTIME_UNSUPPORTED');
  try {
    const executable = fs.realpathSync(file);
    if (!localExecutable(executable) || !fs.statSync(executable).isFile()) throw failure('DSH_RUNTIME_UNSUPPORTED');
    const archive = path.join(path.dirname(executable), 'resources', 'app.asar');
    if (!fs.statSync(archive).isFile() || digest(executable) !== supported.executable || digest(archive) !== supported.archive) {
      throw failure('DSH_RUNTIME_UNSUPPORTED');
    }
    return executable;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw failure('DSH_RUNTIME_NOT_FOUND');
    throw failure('DSH_RUNTIME_UNSUPPORTED');
  }
}

function findRuntime(saved) {
  if (saved) return verifyRuntime(saved);
  const candidates = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', executableName),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'DeepSeek Harness', executableName),
    path.join(legacyDirectory, executableName),
  ];
  let code = 'DSH_RUNTIME_NOT_FOUND';
  for (const candidate of new Set(candidates.filter(Boolean))) {
    try { return verifyRuntime(candidate); }
    catch (error) { if (error.code === 'DSH_RUNTIME_UNSUPPORTED') code = error.code; }
  }
  throw failure(code);
}

function createRuntimeSettings(directory) {
  const filename = path.join(directory, 'dsh-runtime.json');
  return {
    read() {
      try {
        const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
        if (data?.version !== 1 || !localExecutable(data.executable)) throw failure('DSH_RUNTIME_SETTINGS');
        return data.executable;
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw failure('DSH_RUNTIME_SETTINGS');
      }
    },
    save(choice) {
      const executable = verifyRuntime(choice);
      const temp = `${filename}.${randomUUID()}.tmp`;
      try {
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(temp, JSON.stringify({ version: 1, executable }), { flag: 'wx' });
        fs.renameSync(temp, filename);
      } catch { throw failure('DSH_RUNTIME_SETTINGS'); }
      finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
      return executable;
    },
  };
}

module.exports = { createRuntimeSettings, findRuntime };
