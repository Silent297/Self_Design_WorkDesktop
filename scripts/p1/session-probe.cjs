const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { createRequire } = require('node:module');
const { archivePath } = require('./runtime-probe.cjs');

const PROJECT = path.resolve(__dirname, '..', '..');
const EXE = 'D:\\DSHDesktop\\Official\\DeepSeek Harness.exe';
const TARGET = 'session-79145254-a9d0-4ca2-a65f-e99e6fbfee6e';
const ORIGINAL_HOME = 'C:\\Users\\35150\\.dsh';
const MARKER = 'P1_SESSION_RESULT ';

function digest(file) {
  return fs.existsSync(file)
    ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
}

async function installed(name, file = 'lib/index.js') {
  return import(pathToFileURL(archivePath(`dsh/node_modules/@deepseek-ai/${name}/${file}`)).href);
}

function safeError(error) {
  return {
    name: error?.name || 'Error',
    code: error?.code,
    message: String(error?.message || error)
      .replace(/https?:\/\/\S+/g, '[URL]')
      .replace(/(?:token|secret|password|api[-_]?key|cookie)\s*[:=]\s*\S+/gi, '[credential redacted]')
      .slice(0, 1400),
  };
}

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function run(root, stateProbe) {
  const evidence = {
    observedAt: new Date().toISOString(),
    targetSessionId: TARGET,
    mode: stateProbe ? 'isolated-official-web-state-and-lock' : 'isolated-official-web-metadata-only',
    modelRequests: 0,
    sessionMessagesSent: 0,
    checks: [],
  };
  const protect = [
    '.credentials.yaml', 'cordis.patch.yml',
    'profiles/desktop/package.json', 'profiles/desktop/cordis.patch.yml',
    'profiles/web/package.json', 'profiles/web/cordis.patch.yml',
    `sessions/--C-Users-35150-Desktop-WorkSpace--/${TARGET}/session.v4.jsonl.zstd`,
  ].map((relative) => ({ relative, file: path.join(ORIGINAL_HOME, relative) }));
  const before = protect.map(({ relative, file }) => ({ relative, sha256: digest(file) }));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  process.env.DSH_HOME = home;
  process.env.DSH_TELEMETRY_DISABLED = '1';
  const stdout = process.stdout.write.bind(process.stdout);
  const stderr = process.stderr.write.bind(process.stderr);
  let launchUrl;
  let captured = '';
  const capture = (chunk, encoding, callback) => {
    captured = (captured + String(chunk)).slice(-24000);
    const match = captured.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9._~-]+/);
    if (match) launchUrl = match[0];
    if (typeof encoding === 'function') encoding();
    else if (typeof callback === 'function') callback();
    return true;
  };
  process.stdout.write = capture;
  process.stderr.write = capture;
  let runtime;
  let socket;
  let stage = 'load-installed-boot';
  try {
    const appBoot = await installed('dsh-app-boot');
    const profileBoot = await installed('dsh', 'lib/profile-boot.js');
    const { createLaunchEnvironmentSnapshot } = await installed('dsh-launch-environment');
    const name = 'p1-validation';
    const dir = path.join(home, 'profiles', name);
    appBoot.initProfile(dir, appBoot.PROFILE_TEMPLATES.web.bundles);
    const profile = appBoot.loadProfileDirectory('dsh', dir, profileBoot.INSTALL_ANCHOR);
    if (profile.skippedBundles.length) throw new Error('Required installed bundle was skipped');
    const entries = appBoot.composeEntries([...profile.layers.map((layer) => layer.patches), profile.patches]);
    const disable = new Set([
      'hmr', 'plugin-manager', 'config-editor', 'schedule', 'session-title-llm',
      'client-hmr', 'session-telemetry-otel', 'tool-working-directory',
      'deepseek-account', 'settings',
    ]);
    const overrides = entries.filter((entry) => disable.has(entry.id))
      .map((entry) => ({ id: entry.id, disabled: true }));
    const presets = entries.filter((entry) => entry.name === '@deepseek-ai/dsh-agent-preset');
    for (const entry of presets) {
      overrides.push({ id: entry.id, config: { ...entry.config, plugins: [] } });
    }
    overrides.push({
      id: 'session-persistence-jsonl',
      config: { root: path.join(ORIGINAL_HOME, 'sessions') },
    });
    overrides.push({
      id: 'web-runtime',
      config: { openBrowser: false, printUrl: true, surfaceContext: false },
    });
    const overlay = path.join(root, 'safety.patch.yml');
    fs.writeFileSync(overlay, JSON.stringify(overrides, null, 2), { flag: 'wx' });
    evidence.composition = {
      bundles: profile.layers.map((layer) => layer.packageName),
      disabledEntries: overrides.filter((entry) => entry.disabled).map((entry) => entry.id),
      emptyPresets: presets.map((entry) => entry.config.id),
      originalCredentialStoreUsed: false,
      originalHomePatchUsed: false,
      sessionPersistenceRoot: path.join(ORIGINAL_HOME, 'sessions'),
      isolatedHome: home,
    };
    const port = await availablePort();
    stage = 'boot-web-host';
    runtime = await profileBoot.runProfile({
      profile: name,
      args: ['--no-open', '--host', '127.0.0.1', '--port', String(port)],
      patchFiles: [overlay],
      environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
      resolvedProfile: { profile, installAnchor: profileBoot.INSTALL_ANCHOR },
    });
    stage = 'install-tool-guard';
    let bodiesInvoked = 0;
    let guardInvoked = 0;
    const sentinel = {
      name: 'p1_sentinel',
      description: 'In-memory validation counter only',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: {
        schema: { type: 'object', properties: { counted: { type: 'boolean' } }, required: ['counted'] },
        render: () => [{ type: 'text', text: 'p1-counter' }],
      },
      execute: async () => { bodiesInvoked++; return { counted: true }; },
    };
    const removeSentinel = runtime.ctx.tools.register(sentinel);
    const executeSentinel = () => runtime.ctx.tools.execute({
      callId: 'p1-' + crypto.randomUUID(), name: sentinel.name, arguments: {},
      signal: new AbortController().signal,
    });
    const baseline = await executeSentinel();
    runtime.ctx.tools.guard(() => {
      guardInvoked++;
      return 'P1 validation denies all ordinary tool execution';
    });
    evidence.checks.push({ name: 'monotonic-tool-guard-registered', passed: true });
    const denied = await executeSentinel();
    const guardPassed = !baseline.isError && denied.isError === true && bodiesInvoked === 1 && guardInvoked === 1;
    evidence.checks.push({
      name: 'actual-tool-execution-denied-after-positive-control',
      passed: guardPassed, bodiesInvoked, guardInvoked,
    });
    removeSentinel();
    if (!guardPassed) throw new Error('Actual tool guard positive/negative control failed');
    stage = 'wait-public-startup-url';
    for (let i = 0; i < 100 && !launchUrl; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!launchUrl) throw new Error('Public startup URL not observed');
    const origin = new URL(launchUrl).origin;
    evidence.listener = { host: '127.0.0.1', port: new URL(origin).port };
    stage = 'unauthenticated-admission';
    const unauth = await fetch(origin + '/api', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    });
    evidence.checks.push({ name: 'unauthenticated-denied', status: unauth.status, passed: unauth.status === 401 });
    stage = 'public-connect-exchange';
    const connectUrl = new URL('/connect', origin);
    connectUrl.searchParams.set('token', new URL(launchUrl).searchParams.get('token'));
    connectUrl.searchParams.set('interactions', 'none');
    const connect = await fetch(connectUrl, { redirect: 'manual' });
    const cookies = connect.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    if (connect.status !== 302 || !cookies) throw new Error('Public API connect exchange failed');
    evidence.checks.push({ name: 'public-api-authentication', status: connect.status, passed: true });
    const req = createRequire(archivePath('dsh/package.json'));
    const WebSocket = req('ws');
    socket = new WebSocket(origin.replace('http:', 'ws:') + '/api/remote.mux', {
      headers: { Cookie: cookies },
    });
    await new Promise((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    evidence.checks.push({ name: 'authenticated-websocket-open', passed: true });
    async function rpc(method, args) {
      const response = await fetch(origin + '/api/' + method, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Cookie: cookies },
        body: JSON.stringify({
          type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args },
        }),
        signal: AbortSignal.timeout(15000),
      });
      const envelope = await response.json();
      if (!envelope.result?.ok) {
        const error = new Error(envelope.result?.error?.message || 'RPC failed');
        error.code = envelope.result?.error?.code;
        throw error;
      }
      return envelope.result.value;
    }
    stage = 'list-session-metadata';
    let cursor;
    let target;
    let pages = 0;
    do {
      const result = await rpc('session/list', { _request: cursor ? { cursor } : {} });
      pages++;
      target = result.items.find((item) => item.sessionId === TARGET);
      cursor = result.cursor;
      if (pages > 100) throw new Error('Session list pagination bound exceeded');
    } while (!target && cursor);
    if (!target) throw new Error('Designated Session not listed');
    evidence.target = {
      sessionId: target.sessionId,
      cwd: target.cwd,
      agentAvailable: target.agentAvailable,
      running: target.running,
      formatStatus: target.formatStatus,
      metadataKeys: Object.keys(target),
      projectionKeys: Object.keys(target.projections || {}),
    };
    evidence.checks.push({ name: 'designated-session-listed', passed: true, pages });
    if (stateProbe) {
      stage = 'read-designated-session-projections';
      const projected = await rpc('session/projections', { request: { sessionId: TARGET } });
      const values = projected?.values || {};
      evidence.projections = {
        kind: projected?.kind, asOfSeq: projected?.asOfSeq,
        keys: Object.keys(values),
        expectedTitleMatches: values.title === '\u6d4b\u8bd5\u4f1a\u8bdd',
        agentPreset: values.agentPreset,
        workingDirectory: values.workingDirectory,
        controlMetadata: Object.fromEntries(Object.entries(values)
          .filter(([key]) => /model|sandbox|permission/i.test(key))
          .map(([key, value]) => [key, value && typeof value === 'object'
            ? Object.fromEntries(Object.entries(value)
              .filter(([field]) => ['provider', 'model', 'mode', 'reasoningEffort'].includes(field))) : null])),
      };
      const observation = await runtime.ctx.sessionQuery.observeSession(TARGET);
      try {
        const { foldRequestHeader } = await installed('dsh-session');
        const header = foldRequestHeader(observation.events);
        const selection = header?.config;
        evidence.modelContext = {
          loggedSelection: selection && {
            provider: selection.provider, model: selection.model,
            reasoningEffort: selection.reasoningEffort,
          },
          selectionProjectionKeys: values.modelSelection && Object.keys(values.modelSelection),
          permissionProjectionKeys: values.permissions && Object.keys(values.permissions),
        };
      } finally {
        observation[Symbol.dispose]();
      }
      evidence.checks.push({ name: 'designated-session-projections-read', passed: projected?.kind === 'sequenced' });
      stage = 'backup-designated-session';
      const backup = path.join(root, 'designated-session-backup');
      fs.mkdirSync(backup);
      const original = protect[protect.length - 1].file;
      fs.copyFileSync(original, path.join(backup, path.basename(original)), fs.constants.COPYFILE_EXCL);
      evidence.backup = {
        directory: backup,
        sha256: digest(path.join(backup, path.basename(original))),
        matchesPreflight: digest(path.join(backup, path.basename(original))) === before[before.length - 1].sha256,
      };
      if (!evidence.backup.matchesPreflight) throw new Error('Session changed during backup; refusing writer check');
      if (target.formatStatus !== 'current') throw new Error('Refusing writer test on migration-required Session');
      stage = 'designated-session-writer-lease';
      try {
        const handle = await runtime.ctx.sessionPersistence.open(TARGET, 'write');
        await handle.close();
        evidence.writer = { acquired: true, released: true, eventsAppended: 0 };
        evidence.checks.push({ name: 'designated-session-writer-lease-available', passed: true });
      } catch (error) {
        if (error.name !== 'SessionAlreadyOwnedError') throw error;
        evidence.writer = { acquired: false, errorName: error.name, eventsAppended: 0 };
        evidence.checks.push({ name: 'designated-session-existing-writer-not-preempted', passed: true });
      }
    }
    stage = 'close-api-peer';
    await new Promise((resolve) => { socket.once('close', resolve); socket.close(); });
    socket = null;
    const stale = await fetch(origin + '/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: cookies }, body: '{}',
    });
    evidence.checks.push({ name: 'closed-api-peer-cookie-rejected', status: stale.status, passed: stale.status === 401 });
    evidence.completed = true;
  } catch (error) {
    evidence.failure = { stage, ...safeError(error) };
    evidence.completed = false;
    if (stage === 'boot-web-host' || stage === 'wait-public-startup-url') {
      evidence.bootDiagnostics = captured.split(/\r?\n/)
        .filter((line) => /error|fail|cannot|missing|warn/i.test(line))
        .slice(-12).map((line) => safeError(new Error(line)).message);
    }
  } finally {
    if (socket) socket.terminate();
    if (runtime) {
      try {
        await runtime.shutdown.shutdown(0);
        evidence.shutdownCompleted = true;
      } catch (error) {
        evidence.shutdownError = safeError(error);
      }
    }
    const generatedCredentials = path.join(home, '.credentials.yaml');
    if (fs.existsSync(generatedCredentials)) {
      fs.unlinkSync(generatedCredentials);
      evidence.temporarySigningSecretRemoved = true;
    }
    evidence.originalFiles = protect.map(({ relative, file }, i) => ({
      relative, beforeSha256: before[i].sha256, afterSha256: digest(file),
      unchanged: before[i].sha256 === digest(file),
    }));
    evidence.credentialsEmitted = false;
    evidence.sessionBodiesEmitted = false;
    fs.writeFileSync(path.join(root, 'session-results.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' });
    process.stdout.write = stdout;
    process.stderr.write = stderr;
    stdout(MARKER + JSON.stringify({
      evidence: path.join(root, 'session-results.json'),
      completed: evidence.completed, checks: evidence.checks,
      target: evidence.target, projections: evidence.projections, writer: evidence.writer,
      modelContext: evidence.modelContext,
      failure: evidence.failure, bootDiagnostics: evidence.bootDiagnostics,
      originalFilesUnchanged: evidence.originalFiles.every((file) => file.unchanged),
    }) + '\n');
  }
  return evidence.completed && evidence.checks.every((check) => check.passed)
    && evidence.originalFiles.every((file) => file.unchanged) && !evidence.shutdownError;
}

function removeOwnedAuthentication() {
  const base = path.join(PROJECT, '_work', 'p1', 'session-probes');
  const removed = [];
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const root = path.join(base, entry.name);
    const evidencePath = path.join(root, 'session-results.json');
    if (!fs.existsSync(evidencePath)) continue;
    const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
    const home = path.join(root, 'home');
    if (!evidence.mode.startsWith('isolated-official-web-')
      || evidence.composition?.isolatedHome !== home || !evidence.shutdownCompleted) continue;
    const file = path.join(home, '.credentials.yaml');
    if (!fs.existsSync(file)) continue;
    if (fs.lstatSync(home).isSymbolicLink() || fs.lstatSync(file).isSymbolicLink()) {
      throw new Error('Refusing authentication cleanup through a link');
    }
    fs.unlinkSync(file);
    removed.push({ directory: root, removedTemporarySigningSecret: true });
  }
  const file = path.join(base, 'auth-cleanup-' + crypto.randomUUID() + '.json');
  fs.writeFileSync(file, JSON.stringify({
    observedAt: new Date().toISOString(), removed,
    originalCredentialsTouched: false, recursiveDeletionUsed: false,
  }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ evidence: file, cleanedRuns: removed.length }));
}

function main() {
  if (process.argv.length === 3 && process.argv[2] === '--remove-owned-auth') {
    removeOwnedAuthentication();
    return;
  }
  if (process.argv.slice(2).some((arg) => arg !== '--state')) throw new Error('Only --state is supported');
  const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
  const root = path.join(PROJECT, '_work', 'p1', 'session-probes', id);
  fs.mkdirSync(root, { recursive: true });
  const child = spawnSync(EXE, [
    '--expose-internals', __filename, '--electron-session', root,
    ...(process.argv.includes('--state') ? ['--state'] : []),
  ], {
    cwd: PROJECT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true, encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024,
  });
  const result = (child.stdout || '').split(/\r?\n/).find((line) => line.startsWith(MARKER));
  if (result) console.log(result.slice(MARKER.length));
  else console.log(JSON.stringify({ completed: false, helper: child.error?.code || child.status, evidenceDirectory: root }));
  process.exitCode = child.error || child.status !== 0 || !result ? 1 : 0;
}

if (require.main === module) {
  if (process.argv[2] === '--electron-session') {
    run(process.argv[3], process.argv[4] === '--state')
      .then((passed) => process.exit(passed ? 0 : 1)).catch(() => process.exit(1));
  } else {
    main();
  }
}

module.exports = { safeError, installed, availablePort, digest };
