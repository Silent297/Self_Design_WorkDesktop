const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { archivePath } = require('./runtime-probe.cjs');
const { installed, availablePort, digest, safeError } = require('./session-probe.cjs');
const { followSession } = require('./session-follow.cjs');

const PROJECT = path.resolve(__dirname, '..', '..');
const EXE = 'D:\\DSHDesktop\\Official\\DeepSeek Harness.exe';
const HOME = 'C:\\Users\\35150\\.dsh';
const TARGET = 'session-79145254-a9d0-4ca2-a65f-e99e6fbfee6e';
const MODEL = { provider: 'ustc', model: 'qwen3.8-flash-next' };
const RESULT = 'P1_CHAT_RESULT ';
const CONFIG_FILES = [
  '.credentials.yaml', 'cordis.patch.yml',
  'profiles/desktop/package.json', 'profiles/desktop/cordis.patch.yml',
  'profiles/web/package.json', 'profiles/web/cordis.patch.yml',
];
const SESSION = path.join(HOME, 'sessions', '--C-Users-35150-Desktop-WorkSpace--', TARGET);

function modelConfiguration(appBoot, profile) {
  const layers = profile.layers.map((layer) => layer.patches);
  const sources = ['profiles/desktop/cordis.patch.yml', 'cordis.patch.yml'];
  for (const relative of sources) {
    const file = path.join(HOME, relative);
    if (fs.existsSync(file)) layers.push(appBoot.loadOverlayPatches('dsh', file));
  }
  const entries = appBoot.composeEntries(layers);
  const adapters = entries.filter((entry) => entry.name === '@deepseek-ai/dsh-llm-pi-ai');
  if (adapters.length !== 1) throw new Error('P1 requires one unambiguous installed pi-ai adapter');
  const route = adapters[0].config?.providers?.[MODEL.provider];
  if (!route || typeof route !== 'object') throw new Error('Logged model route absent from original profile configuration');
  const selected = structuredClone(route);
  selected.retryPolicy = { mode: 'normal', maxRetries: 0 };
  if (Array.isArray(selected.models)) {
    selected.models = selected.models.filter((model) => model.id === MODEL.model);
    if (selected.models.length !== 1) throw new Error('Logged model absent or ambiguous in configured route');
  }
  if (selected.apiKeyEnv !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(selected.apiKeyEnv)) {
    throw new Error('P1 refuses executable or invalid credential references');
  }
  return {
    patch: { id: adapters[0].id, config: { providers: { [MODEL.provider]: selected } } },
    reference: selected.apiKeyEnv,
    sources,
  };
}

async function waitIdle(agent, timeout = 90000) {
  let timer;
  try {
    await Promise.race([
      agent.whenIdle(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('P1 turn deadline exceeded')), timeout); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function observe(ctx, callback) {
  const observation = await ctx.sessionQuery.observeSession(TARGET);
  try { return await callback(observation); }
  finally { observation[Symbol.dispose](); }
}

async function run(root, phase) {
  const dir = path.join(root, phase);
  fs.mkdirSync(dir);
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  process.env.DSH_HOME = home;
  process.env.DSH_TELEMETRY_DISABLED = '1';
  process.env.DSH_PERMISSION_MODE = 'read-only';
  const result = {
    observedAt: new Date().toISOString(), phase, sessionId: TARGET,
    model: MODEL, checks: [], promptApiCalls: 0,
    scope: 'minimal-P1-no-ordinary-tools-no-real-note-writes',
  };
  const originals = CONFIG_FILES.map((relative) => ({ relative, sha256: digest(path.join(HOME, relative)) }));
  const logFile = path.join(SESSION, 'session.v4.jsonl.zstd');
  const logBefore = digest(logFile);
  const stdout = process.stdout.write.bind(process.stdout);
  const stderr = process.stderr.write.bind(process.stderr);
  let launchUrl;
  let tail = '';
  const suppress = (chunk, encoding, callback) => {
    tail = (tail + String(chunk)).slice(-24000);
    const match = tail.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9._~-]+/);
    if (match) launchUrl = match[0];
    if (typeof encoding === 'function') encoding();
    else if (typeof callback === 'function') callback();
    return true;
  };
  process.stdout.write = suppress;
  process.stderr.write = suppress;
  let runtime;
  let peer;
  let agent;
  let follower;
  let stage = 'compose-isolated-profile';
  try {
    const appBoot = await installed('dsh-app-boot');
    const profileBoot = await installed('dsh', 'lib/profile-boot.js');
    const { createLaunchEnvironmentSnapshot } = await installed('dsh-launch-environment');
    const profileDir = path.join(home, 'profiles', 'p1-chat');
    appBoot.initProfile(profileDir, appBoot.PROFILE_TEMPLATES.web.bundles);
    const profile = appBoot.loadProfileDirectory('dsh', profileDir, profileBoot.INSTALL_ANCHOR);
    if (profile.skippedBundles.length) throw new Error('Required bundle unavailable');
    const config = modelConfiguration(appBoot, profile);
    const entries = appBoot.composeEntries(profile.layers.map((layer) => layer.patches));
    const disable = new Set([
      'hmr', 'plugin-manager', 'config-editor', 'settings', 'schedule', 'client-hmr',
      'session-title-llm', 'session-telemetry-otel', 'tool-working-directory', 'deepseek-account',
    ]);
    const patches = entries.filter((entry) => disable.has(entry.id)).map((entry) => ({ id: entry.id, disabled: true }));
    for (const entry of entries.filter((entry) => entry.name === '@deepseek-ai/dsh-agent-preset')) {
      patches.push({ id: entry.id, config: { ...entry.config, plugins: [] } });
    }
    patches.push(
      config.patch,
      { id: 'credentials', disabled: true },
      { insert: [{
        id: 'p1-memory-credentials', name: pathToFileURL(path.join(__dirname, 'memory-credentials.mjs')).href,
        config: {
          sourcePath: path.join(HOME, '.credentials.yaml'),
          reference: config.reference, recordKey: 'llm-pi-ai/' + MODEL.provider,
        },
      }] },
      { id: 'session-persistence-jsonl', config: { root: path.join(HOME, 'sessions') } },
      { id: 'web-runtime', config: { openBrowser: false, printUrl: true, surfaceContext: false } },
    );
    // Keep original model configuration in memory; never serialize it into the temporary profile.
    profile.patches.push(...patches);
    result.configuration = {
      readOnlySources: config.sources,
      modelRouteOnly: MODEL.provider, credentialReference: config.reference,
      credentialRecord: 'llm-pi-ai/' + MODEL.provider,
      credentialProvider: 'scoped-in-memory',
      originalBrowserCredentialReused: false,
      emptyPresets: true, ordinaryToolsGuarded: true, providerRetries: 0,
    };
    const port = await availablePort();
    stage = 'boot-isolated-model-host';
    runtime = await profileBoot.runProfile({
      profile: 'p1-chat', args: ['--no-open', '--host', '127.0.0.1', '--port', String(port)],
      patchFiles: [],
      environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
      resolvedProfile: { profile, installAnchor: profileBoot.INSTALL_ANCHOR },
    });
    let blockedTools = 0;
    runtime.ctx.tools.guard(() => {
      blockedTools++;
      return 'P1 denies ordinary tools; no note or business file changes permitted';
    });
    result.globalToolNames = runtime.ctx.tools.schemas().map((tool) => tool.name);
    for (let i = 0; i < 100 && !launchUrl; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    if (!launchUrl) throw new Error('Public startup URL unavailable');
    const origin = new URL(launchUrl).origin;
    result.listener = { host: '127.0.0.1', port };
    const req = createRequire(archivePath('dsh/package.json'));
    const WebSocket = req('ws');
    async function connect() {
      const url = new URL('/connect', origin);
      url.searchParams.set('token', new URL(launchUrl).searchParams.get('token'));
      url.searchParams.set('interactions', 'none');
      const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
      const cookie = response.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
      if (response.status !== 302 || !cookie) throw new Error('Public authentication failed');
      const socket = new WebSocket(origin.replace('http:', 'ws:') + '/api/remote.mux', {
        headers: { Cookie: cookie },
      });
      await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
      return { cookie, socket };
    }
    async function rpc(method, args = {}) {
      const response = await fetch(origin + '/api/' + method, {
        method: 'POST', headers: { 'content-type': 'application/json', Cookie: peer.cookie },
        body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }),
        signal: AbortSignal.timeout(20000),
      });
      const envelope = await response.json();
      if (!envelope.result?.ok) {
        const error = new Error(envelope.result?.error?.message || 'RPC failed');
        error.code = envelope.result?.error?.code;
        throw error;
      }
      return envelope.result.value;
    }
    async function closePeer() {
      if (!peer) return;
      const old = peer;
      peer = undefined;
      await new Promise((resolve) => { old.socket.once('close', resolve); old.socket.close(); });
    }
    stage = 'authenticate-and-check-model';
    peer = await connect();
    const catalog = await rpc('session/modelCatalog');
    const modelAvailable = catalog.groups.some((group) =>
      group.id === MODEL.provider && group.models.some((model) => model.id === MODEL.model));
    result.checks.push({ name: 'original-model-routable-with-memory-credentials', passed: modelAvailable });
    if (!modelAvailable) throw new Error('Original model route is unavailable; refusing fallback');
    const baseline = await rpc('session/projections', { request: { sessionId: TARGET } });
    result.initialSeq = baseline.asOfSeq;
    const pending = baseline.values.inbox;
    if (pending && Object.values(pending).some((items) => Array.isArray(items) && items.length)) {
      throw new Error('Pending original inbox work found; refusing automatic execution');
    }
    await observe(runtime.ctx, async (observation) => {
      const { foldRequestHeader } = await installed('dsh-session');
      const selected = foldRequestHeader(observation.events)?.config;
      if (selected?.provider !== MODEL.provider || selected?.model !== MODEL.model) {
        throw new Error('Logged model changed; refusing automatic model switch');
      }
      result.originalPermissions = baseline.values.permissions?.currentValue;
    });
    if (phase !== 'prepare') {
      const plan = JSON.parse(fs.readFileSync(path.join(root, 'test-plan.json'), 'utf8'));
      stage = 'backup-designated-session';
      const backup = path.join(dir, 'designated-session-backup');
      fs.mkdirSync(backup);
      fs.copyFileSync(logFile, path.join(backup, path.basename(logFile)), fs.constants.COPYFILE_EXCL);
      if (digest(logFile) !== logBefore) throw new Error('Session changed during preflight');
      result.backup = { directory: backup, sha256: logBefore };
      const handle = await runtime.ctx.sessionPersistence.open(TARGET, 'write');
      await handle.close();
      const requestId = phase === 'control' ? plan.firstRequestId + '-cancel'
        : phase === 'first' ? plan.firstRequestId : plan.secondRequestId;
      const text = phase === 'first'
        ? 'P1 connectivity test only. Do not use tools or access files. Reply with exactly this marker and nothing else: ' + plan.marker
        : phase === 'control'
          ? 'P1 cancellation test only. Do not use tools or access files. Print the integers from 1 through 2000, one per line.'
          : 'P1 context recovery test only. Do not use tools or access files. What exact P1 marker did I ask you to return in my previous connectivity test? Reply with only that marker.';
      if (phase === 'control') {
        stage = 'open-official-session-follow';
        follower = await followSession(peer.socket, TARGET, result.initialSeq);
        await follower.ready();
        result.stream = follower.stats;
        if (!result.stream.sessionIdMatches || !result.stream.initialSeqMatches) {
          throw new Error('Session follow snapshot does not match the designated baseline');
        }
      }
      stage = 'send-designated-session-prompt';
      const prompt = { requestId, sessionId: TARGET, mode: 'queue', content: [{ type: 'text', text }] };
      await rpc('session/prompt', { request: prompt });
      result.promptApiCalls++;
      agent = runtime.ctx.agents.get(TARGET);
      if (!agent || agent.id !== TARGET) throw new Error('Expected original Agent identity unavailable');
      if (phase === 'first') {
        await rpc('session/prompt', { request: prompt });
        result.promptApiCalls++;
      }
      if (phase === 'control') {
        stage = 'await-actual-stream-chunk-and-cancel';
        await follower.firstChunk();
        result.cancelResult = await rpc('session/cancel', { request: { sessionId: TARGET } });
      }
      stage = 'await-model-response';
      await waitIdle(agent);
      await runtime.ctx.sessions.flush(agent.session);
      await observe(runtime.ctx, (observation) => {
        const events = observation.events;
        const added = events.filter((event) => event.seq > result.initialSeq);
        const prompts = events.filter((event) => event.type === 'user/message'
          && event.data.source?.rpcId === requestId);
        const replies = added.filter((event) => event.type === 'assistant/message');
        const reply = replies.at(-1)?.data.message.content
          .filter((block) => block.type === 'text').map((block) => block.text).join('') || '';
        if (phase !== 'control') {
          result.checks.push({
            name: phase === 'first' ? 'fixed-marker-response' : 'marker-recalled-after-host-restart',
            passed: reply.trim() === plan.marker,
          });
        }
        result.checks.push({
          name: 'one-durable-message-per-request-id', passed: prompts.length === 1, occurrences: prompts.length,
        });
        result.turns = added.filter((event) => event.type === 'turn/end').map((event) => ({
          turn: event.data.turn, reason: event.data.reason,
        }));
        result.assistantResponses = replies.length;
        result.toolCalls = added.filter((event) => event.type === 'tool/call').length;
        result.finalSeq = observation.projections.asOfSeq;
        result.replyMatches = reply.trim() === plan.marker;
      });
      if (phase === 'control') {
        for (let i = 0; i < 100 && follower.stats.lastSeq < result.finalSeq; i++) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        result.checks.push({
          name: 'real-session-follow-receives-chunks-and-dense-events',
          passed: follower.stats.chunks > 0 && follower.stats.gaps === 0
            && follower.stats.lastSeq === result.finalSeq,
        });
        result.checks.push({
          name: 'cancel-active-model-turn-via-public-api',
          passed: result.cancelResult?.accepted === true
            && result.turns.some((turn) => turn.reason.kind === 'aborted'),
        });
        follower.dispose();
        follower = undefined;
      }
      await observe(runtime.ctx, async (observation) => {
        const { foldRequestHeader } = await installed('dsh-session');
        const header = foldRequestHeader(observation.events);
        result.effectiveModel = { provider: header.config.provider, model: header.config.model };
        result.effectiveToolCount = header.tools?.length || 0;
        result.checks.push({
          name: 'restored-model-preserved-and-tools-empty',
          passed: header.config.provider === MODEL.provider && header.config.model === MODEL.model
            && result.effectiveToolCount === 0,
        });
      });
      if (phase === 'second') {
        const beforeRetry = result.finalSeq;
        await rpc('session/prompt', { request: {
          requestId: plan.firstRequestId, sessionId: TARGET, mode: 'queue',
          content: [{
            type: 'text',
            text: 'P1 connectivity test only. Do not use tools or access files. Reply with exactly this marker and nothing else: ' + plan.marker,
          }],
        } });
        result.promptApiCalls++;
        await waitIdle(agent);
        await runtime.ctx.sessions.flush(agent.session);
        await observe(runtime.ctx, (observation) => result.checks.push({
          name: 'completed-request-retry-after-restart-has-no-new-events',
          passed: observation.projections.asOfSeq === beforeRetry,
        }));
      }
      stage = 'reconnect-same-live-host';
      await closePeer();
      peer = await connect();
      const reconnected = await rpc('session/projections', { request: { sessionId: TARGET } });
      result.checks.push({
        name: 'fresh-api-peer-sees-same-session-state',
        passed: reconnected.asOfSeq === result.finalSeq && reconnected.values.title === '\u6d4b\u8bd5\u4f1a\u8bdd',
      });
      if (phase === 'control') {
        follower = await followSession(peer.socket, TARGET, result.finalSeq);
        await follower.ready();
        result.reconnectedStream = follower.stats;
        result.checks.push({
          name: 'fresh-peer-session-follow-snapshot-after-cancel',
          passed: follower.stats.sessionIdMatches && follower.stats.initialSeqMatches,
        });
        follower.dispose();
        follower = undefined;
      }
      result.blockedTools = blockedTools;
      result.checks.push({ name: 'ordinary-tools-not-called', passed: result.toolCalls === 0 });
    }
    stage = 'close-api-peer';
    await closePeer();
    result.completed = result.checks.every((check) => check.passed);
  } catch (error) {
    result.completed = false;
    result.failure = { stage, ...safeError(error) };
    if (phase !== 'prepare' && stage === 'await-model-response') {
      result.failure.message = 'Model response verification failed; private runtime logs withheld';
    }
  } finally {
    if (follower) follower.dispose();
    if (peer) peer.socket.terminate();
    if (agent) {
      try {
        agent.cancel({ kind: 'user' }, { keepInbox: true });
        await waitIdle(agent, 15000);
      } catch { result.agentDrainFailed = true; }
    }
    if (runtime) {
      await runtime.shutdown.shutdown(0);
      result.shutdownCompleted = true;
    }
    result.configFiles = originals.map(({ relative, sha256 }) => ({
      relative, beforeSha256: sha256, afterSha256: digest(path.join(HOME, relative)),
      unchanged: sha256 === digest(path.join(HOME, relative)),
    }));
    result.sessionBeforeSha256 = logBefore;
    result.sessionAfterSha256 = digest(logFile);
    result.authenticationFileAbsent = !fs.existsSync(path.join(home, '.credentials.yaml'));
    if (!result.authenticationFileAbsent) {
      fs.unlinkSync(path.join(home, '.credentials.yaml'));
      result.unexpectedTemporaryAuthFileRemoved = true;
    }
    result.configurationUnchanged = result.configFiles.every((file) => file.unchanged);
    result.secretsEmitted = false;
    result.sessionBodiesEmitted = false;
    result.completed = result.completed && result.configurationUnchanged && result.authenticationFileAbsent;
    const file = path.join(dir, 'chat-results.json');
    fs.writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' });
    process.stdout.write = stdout;
    process.stderr.write = stderr;
    stdout(RESULT + JSON.stringify({
      evidence: file, completed: result.completed, checks: result.checks,
      failure: result.failure, configurationUnchanged: result.configurationUnchanged,
      authenticationFileAbsent: result.authenticationFileAbsent,
      assistantResponses: result.assistantResponses, toolCalls: result.toolCalls,
    }) + '\n');
  }
  return result.completed;
}

function main() {
  const mode = process.argv[2];
  if (!['--prepare', '--chat', '--reopen', '--control'].includes(mode)) {
    throw new Error('Explicit --prepare, --chat, --reopen or --control required');
  }
  const base = path.join(PROJECT, '_work', 'p1', 'chat-probes');
  let root;
  if (mode === '--reopen' || mode === '--control') {
    root = path.resolve(process.argv[3] || '');
    if (path.dirname(root) !== base || fs.lstatSync(root).isSymbolicLink()) throw new Error('Invalid existing test run');
    const plan = JSON.parse(fs.readFileSync(path.join(root, 'test-plan.json'), 'utf8'));
    const prior = JSON.parse(fs.readFileSync(path.join(root, 'first', 'chat-results.json'), 'utf8'));
    if (plan.sessionId !== TARGET || !prior.replyMatches || !prior.configurationUnchanged
      || prior.toolCalls !== 0 || !prior.shutdownCompleted
      || fs.existsSync(path.join(root, mode === '--control' ? 'control' : 'second'))) {
      throw new Error('Existing run is not eligible for a single reopen test');
    }
    if (mode === '--control') {
      const second = JSON.parse(fs.readFileSync(path.join(root, 'second', 'chat-results.json'), 'utf8'));
      if (!second.completed) throw new Error('Context recovery must pass before control tests');
    }
  } else {
    const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
    root = path.join(base, id);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'test-plan.json'), JSON.stringify({
      sessionId: TARGET, marker: 'P1-' + crypto.randomUUID(),
      firstRequestId: 'p1-first-' + crypto.randomUUID(), secondRequestId: 'p1-second-' + crypto.randomUUID(),
    }, null, 2), { flag: 'wx' });
  }
  const phases = mode === '--prepare' ? ['prepare'] : mode === '--reopen' ? ['second']
    : mode === '--control' ? ['control'] : ['first', 'second'];
  for (const phase of phases) {
    const child = spawnSync(EXE, ['--expose-internals', __filename, '--electron-chat', root, phase], {
      cwd: PROJECT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true,
      encoding: 'utf8', timeout: 180000, maxBuffer: 4 * 1024 * 1024,
    });
    const line = (child.stdout || '').split(/\r?\n/).find((value) => value.startsWith(RESULT));
    if (line) console.log(line.slice(RESULT.length));
    else console.log(JSON.stringify({ phase, completed: false, helperCode: child.error?.code || child.status, root }));
    if (child.error || child.status !== 0 || !line || !JSON.parse(line.slice(RESULT.length)).completed) {
      process.exitCode = 1;
      break;
    }
  }
}

if (require.main === module) {
  if (process.argv[2] === '--electron-chat') {
    run(process.argv[3], process.argv[4]).then((ok) => process.exit(ok ? 0 : 1)).catch(() => process.exit(1));
  } else {
    main();
  }
}

module.exports = { modelConfiguration };
