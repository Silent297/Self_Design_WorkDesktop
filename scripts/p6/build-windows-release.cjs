const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { createHash } = require('node:crypto');
const { version, build: configuration } = require('../../package.json');

async function main() {
  if (process.platform !== 'win32') throw Error('请在 Windows 上构建 NSIS 安装包。');
  if (!process.env.npm_execpath) throw Error('请使用 npm run package:windows 构建。');
  const root = path.resolve(__dirname, '../..');
  const commit = childProcess.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const packagingPaths = ['package.json', 'package-lock.json', 'src', 'plugins/dsh-workbench-bridge', 'scripts/p2/build-renderer.mjs', 'scripts/p6/build-windows-release.cjs'];
  const pendingChanges = childProcess.execFileSync('git', ['status', '--porcelain', '--untracked-files=all', '--', ...packagingPaths],
    { cwd: root, encoding: 'utf8' }).trim();
  if (process.argv.includes('--release') && pendingChanges) throw Error('发布构建需要先提交全部打包输入。');

  const electronExecutable = path.join(root, configuration.electronDist, 'electron.exe');
  if (!fs.existsSync(electronExecutable)) {
    console.log('Installing the locked Electron Windows x64 runtime.');
    childProcess.execFileSync(process.execPath, [require.resolve('electron/install.js')], {
      cwd: root, stdio: 'inherit', env: { ...process.env, ELECTRON_INSTALL_PLATFORM: 'win32', ELECTRON_INSTALL_ARCH: 'x64' },
    });
  }
  if (!fs.existsSync(electronExecutable)) throw Error('未生成 Electron Windows 运行时。');

  const releases = path.join(root, '_work', 'releases');
  fs.mkdirSync(releases, { recursive: true });
  const output = fs.mkdtempSync(path.join(releases, `v${version}-`));
  const setupName = `SelfDesignWorkDesktop-${version}-windows-x64-setup.exe`;
  const setup = path.join(output, setupName);
  const temporary = path.join(output, 'build-tmp');
  fs.mkdirSync(temporary);
  const systemEnvironment = Object.fromEntries(['SystemRoot','WINDIR','SystemDrive','ComSpec','PATH','PATHEXT',
    'USERPROFILE','HOMEDRIVE','HOMEPATH','LOCALAPPDATA','APPDATA','ProgramData','ProgramFiles','ProgramFiles(x86)',
    'ProgramW6432','ALLUSERSPROFILE','PUBLIC','USERNAME','USERDOMAIN','OS','PROCESSOR_ARCHITECTURE']
    .filter(name => process.env[name]).map(name => [name, process.env[name]]));
  const execFile = childProcess.execFile;
  // electron-builder 26.18.0 supplies only __COMPAT_LAYER when running the
  // uninstaller generator. Give the stub its own writable temporary directory.
  childProcess.execFile = function (file, args, options, ...rest) {
    if (path.resolve(file).toLowerCase() === setup.toLowerCase() && options?.env?.__COMPAT_LAYER === 'RunAsInvoker') {
      options = { ...options, env: { ...systemEnvironment, ...options.env, TEMP: temporary, TMP: temporary } };
    }
    return execFile.call(this, file, args, options, ...rest);
  };
  console.log(`Windows build: ${output}`);
  try {
    const { build, Platform, Arch } = require('electron-builder');
    await build({ projectDir: root, targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), publish: 'never',
      config: { ...configuration, directories: { ...configuration.directories, output } } });
  } finally { childProcess.execFile = execFile; }

  const [plugin] = JSON.parse(childProcess.execFileSync(process.execPath, [process.env.npm_execpath, 'pack', './plugins/dsh-workbench-bridge',
    '--ignore-scripts', '--pack-destination', output, '--json'], { cwd: root, encoding: 'utf8' }));
  const assets = [setupName, plugin.filename].map(name => {
    const bytes = fs.readFileSync(path.join(output, name));
    return { name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  fs.writeFileSync(path.join(output, 'SHA256SUMS.txt'), assets.map(asset => `${asset.sha256} *${asset.name}\n`).join(''), { flag: 'wx' });
  fs.writeFileSync(path.join(output, 'source.json'), JSON.stringify({ version, commit: pendingChanges ? null : commit,
    assets }, null, 2), { flag: 'wx' });
  console.log(`Installer: ${setup}`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
