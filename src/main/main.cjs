const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { runSqliteSmoke } = require('./sqlite-smoke.cjs');

const smokeOut = process.env.P2_SMOKE_OUT || '';
const isSmoke = Boolean(smokeOut);

function writeEvidence(result, exitCode) {
  if (!smokeOut) return;
  try {
    fs.mkdirSync(path.dirname(smokeOut), { recursive: true });
    fs.writeFileSync(smokeOut, JSON.stringify(result, null, 2), 'utf8');
  } catch (error) {
    console.error('Failed to write smoke evidence:', error);
  }
  app.exit(exitCode);
}

function baseEvidence() {
  return {
    observedAt: new Date().toISOString(),
    mode: app.isPackaged ? 'packaged' : 'development',
    processVersions: process.versions,
    electron: process.versions.electron,
    node: process.versions.node,
    chrome: process.versions.chrome,
    appVersion: app.getVersion(),
    appPath: app.getAppPath(),
    execPath: process.execPath,
    platform: process.platform,
    arch: process.arch,
  };
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    show: !isSmoke || process.env.P2_SHOW === '1',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));

  if (!isSmoke) return;

  const timeout = setTimeout(() => {
    writeEvidence({
      ...baseEvidence(),
      pass: false,
      stage: 'renderer-report',
      error: 'Timed out waiting for renderer smoke report',
    }, 1);
  }, 20000);

  ipcMain.once('p2-smoke-report', (_event, renderer) => {
    clearTimeout(timeout);
    try {
      const sqlite = runSqliteSmoke(path.dirname(smokeOut));
      const pass = sqlite.pass === true
        && renderer?.pass === true
        && renderer.editor?.docLength > 0
        && renderer.preview?.hasHeading === true
        && renderer.preview?.hasList === true;
      writeEvidence({
        ...baseEvidence(),
        pass,
        sqlite,
        renderer,
        smokes: {
          windowsStartup: true,
          editorMounted: renderer?.editor?.docLength > 0,
          markdownPreview: renderer?.preview?.hasHeading === true,
          sqliteReadWrite: sqlite.pass === true,
        },
      }, pass ? 0 : 1);
    } catch (error) {
      writeEvidence({
        ...baseEvidence(),
        pass: false,
        stage: 'sqlite-smoke',
        error: String(error?.stack || error),
      }, 1);
    }
  });
}

app.whenReady().then(() => {
  try {
    createWindow();
  } catch (error) {
    writeEvidence({ ...baseEvidence(), pass: false, stage: 'create-window', error: String(error?.stack || error) }, 1);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
