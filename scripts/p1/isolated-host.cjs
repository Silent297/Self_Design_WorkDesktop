const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { installed, availablePort } = require('./session-probe.cjs');

async function isolatedHost(root) {
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  process.env.DSH_HOME = home;
  process.env.DSH_TELEMETRY_DISABLED = '1';
  process.env.DSH_PERMISSION_MODE = 'workspace-write';
  process.env.DSH_TOOLS_MODE = 'native';
  const appBoot = await installed('dsh-app-boot');
  const profileBoot = await installed('dsh', 'lib/profile-boot.js');
  const { createLaunchEnvironmentSnapshot } = await installed('dsh-launch-environment');
  const profileDir = path.join(home, 'profiles', 'p1-tool-gate');
  appBoot.initProfile(profileDir, appBoot.PROFILE_TEMPLATES.web.bundles);
  const profile = appBoot.loadProfileDirectory('dsh', profileDir, profileBoot.INSTALL_ANCHOR);
  if (profile.skippedBundles.length) throw new Error('Installed bundle missing');
  const entries = appBoot.composeEntries(profile.layers.map((layer) => layer.patches));
  const disable = new Set([
    'hmr', 'plugin-manager', 'config-editor', 'settings', 'schedule', 'client-hmr',
    'session-title-llm', 'session-telemetry-otel', 'tool-working-directory', 'deepseek-account',
    'terminal-controller', 'cordis-host-runner', 'file-upload', 'workspace-files',
    'open-in-app', 'directory-picker', 'harness-dev-context', 'fs-observation-policy',
  ]);
  const patches = entries.filter((entry) => disable.has(entry.id)).map((entry) => ({ id: entry.id, disabled: true }));
  for (const entry of entries.filter((entry) => entry.name === '@deepseek-ai/dsh-agent-preset')) {
    patches.push({ id: entry.id, config: { ...entry.config, plugins: [] } });
  }
  patches.push(
    { id: 'credentials', disabled: true },
    { insert: [{
      id: 'p1-memory-credentials', name: pathToFileURL(path.join(__dirname, 'memory-credentials.mjs')).href,
      config: {},
    }] },
    { id: 'tool-fs', disabled: false, config: { readImage: false } },
    { id: 'tool-pwsh', disabled: false, config: { enableRunInBackground: false, promoteOnTimeout: false } },
    { id: 'sandbox-policy', config: { mode: 'workspace-write', workspaceRoot: root } },
    { id: 'fs-sandbox', config: { cwd: root } },
    { id: 'session-persistence-jsonl', config: { root: path.join(home, 'sessions') } },
    { id: 'web-runtime', config: { openBrowser: false, printUrl: false, surfaceContext: false } },
  );
  profile.patches.push(...patches);
  const port = await availablePort();
  const runtime = await profileBoot.runProfile({
    profile: 'p1-tool-gate', args: ['--no-open', '--host', '127.0.0.1', '--port', String(port)],
    patchFiles: [],
    environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
    resolvedProfile: { profile, installAnchor: profileBoot.INSTALL_ANCHOR },
  });
  return { ...runtime, home, port };
}

module.exports = { isolatedHost };
