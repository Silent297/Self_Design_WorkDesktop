// Runs only inside the owned DSH Electron/Node worker, never in the renderer.
const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url');
const INSTALL = path.dirname(process.execPath);
const installed = (name, file = 'lib/index.js') => import(pathToFileURL(path.join(INSTALL, 'resources/app.asar/dsh/node_modules/@deepseek-ai', name, file)).href);
const { MAX_RECOVERY_EVENTS, MAX_RECOVERY_CHARS, summarize, requireRepair, journalDigest } = require('./recovery-summary.cjs');
const { createRequestJournal } = require('./request-journal.cjs');
const { owner } = require('./host-storage.cjs');
const fail = code => { throw Object.assign(new Error(code), { code }); };
const BUSINESS_CLOSERS = new Set(['tool/result', 'step/end', 'turn/end']);
function validateToolInput(definition, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('VALIDATION_ERROR');
  const properties = definition.parameters.properties || {};
  for (const key of Object.keys(input)) if (!Object.hasOwn(properties, key)) fail('VALIDATION_ERROR');
  for (const key of definition.parameters.required || []) if (!Object.hasOwn(input, key)) fail('VALIDATION_ERROR');
  for (const [key, value] of Object.entries(input)) {
    const rule = properties[key];
    if (!rule) continue;
    if (rule.type === 'string' && typeof value !== 'string') fail('VALIDATION_ERROR');
    if (rule.type === 'integer' && !Number.isSafeInteger(value)) fail('VALIDATION_ERROR');
    if (rule.type === 'array' && !Array.isArray(value)) fail('VALIDATION_ERROR');
    if (rule.type === 'object' && (!value || typeof value !== 'object' || Array.isArray(value))) fail('VALIDATION_ERROR');
    if (rule.enum && !rule.enum.includes(value)) fail('VALIDATION_ERROR');
    if (rule.maxLength && typeof value === 'string' && value.length > rule.maxLength) fail('VALIDATION_ERROR');
    if (rule.maxItems && Array.isArray(value) && value.length > rule.maxItems) fail('VALIDATION_ERROR');
  }
}
function checkTools(tools, executor) {
  if (!Array.isArray(tools) || tools.length > 16 || typeof executor !== 'function') fail('HOST_SERVICES_MISSING');
  const names = new Set();
  for (const item of tools) {
    if (!item || !/^[a-z][a-z0-9_]{2,63}$/.test(item.name || '') || names.has(item.name) || !item.parameters || !item.output) fail('HOST_SERVICES_MISSING');
    names.add(item.name);
  }
}
// session/end-seed is runtime metadata, not a business closer. It may appear
// before, between or after business events; filtering it must never let a
// non-seed event bypass the close validation below.
function validateRepairClosers(appended, openTurn, lastOutcome = 'interrupted') {
  if (!Array.isArray(appended) || !appended.length || lastOutcome !== 'interrupted') fail('RECOVERY_FAILED');
  const business = [];
  for (const event of appended) {
    if (!event || typeof event !== 'object' || typeof event.type !== 'string') fail('RECOVERY_FAILED');
    if (event.type !== 'session/end-seed') business.push(event);
  }
  if (!business.length || business.some(event => !BUSINESS_CLOSERS.has(event.type))) fail('RECOVERY_FAILED');
  const turnEnds = business.filter(event => event.type === 'turn/end');
  if (turnEnds.length !== 1 || business.at(-1).type !== 'turn/end') fail('RECOVERY_FAILED');
  const end = turnEnds[0];
  if (end.data?.reason?.kind !== 'interrupted' || end.data?.turn !== openTurn
    || business.some(event => event.type === 'step/end' && event.data?.turn !== openTurn)) fail('RECOVERY_FAILED');
  return { business, businessCount: business.length, businessTypes: business.map(event => event.type),
    finalTypes: appended.map(event => event.type) };
}
const READ_CHUNK = 512, EVENT_STATES = new Set(['detached', 'shared-frozen']);
async function readRawSession(ctx, sessionId, { integrity = true } = {}) {
  const before = await ctx.sessionPersistence.stat(sessionId);
  if (!before) fail('RECOVERY_NOT_FOUND');
  if (Number.isSafeInteger(before.sizeBytes) && before.sizeBytes > MAX_RECOVERY_CHARS) fail('RECOVERY_LIMIT');
  let handle, stored;
  try {
    if (integrity) {
      // The public read handle intentionally omits the torn-tail metadata. The
      // installed backend's read-only requireStoredLog exposes it; use it as a
      // scanner and fail closed when the capability/shape is unavailable.
      if (typeof ctx.sessionPersistence.requireStoredLog !== 'function') fail('RECOVERY_CORRUPT');
      stored = await ctx.sessionPersistence.requireStoredLog(sessionId);
      if (!stored || !Array.isArray(stored.events)) fail('RECOVERY_CORRUPT');
      if (stored.tornTruncateTo !== undefined && stored.tornTruncateTo !== null) fail('RECOVERY_CORRUPT');
      if (Array.isArray(stored.recoveredTail) && stored.recoveredTail.length) fail('RECOVERY_CORRUPT');
      if (stored.events.length > MAX_RECOVERY_EVENTS) fail('RECOVERY_LIMIT');
    }
    handle = await ctx.sessionPersistence.open(sessionId, 'read');
    const events = []; let offset = 0, chars = 0, eventState;
    for (;;) {
      const result = await handle.read(offset, READ_CHUNK);
      if (!result || !Array.isArray(result.events)) {
        fail('RECOVERY_CORRUPT');
      }
      if (!EVENT_STATES.has(result.eventState)) {
        // The installed backend omits eventState for an empty current log.
        if (result.events.length === 0 && result.eventState === undefined) eventState = 'detached';
        else fail('RECOVERY_CORRUPT');
      } else eventState = result.eventState;
      if (!result.events.length) break;
      for (let index = 0; index < result.events.length; index++) {
        const event = result.events[index];
        if (!event || event.seq !== offset + index) fail('RECOVERY_CORRUPT');
        events.push(event);
        if (events.length > MAX_RECOVERY_EVENTS) fail('RECOVERY_LIMIT');
        chars += JSON.stringify(event).length;
        if (chars > MAX_RECOVERY_CHARS) fail('RECOVERY_LIMIT');
      }
      offset += result.events.length;
      if (result.events.length < READ_CHUNK) break;
    }
    if (stored && events.length !== stored.events.length) fail('RECOVERY_CHANGED');
    const after = await ctx.sessionPersistence.stat(sessionId);
    if (!after || after.revision !== before.revision) fail('RECOVERY_CHANGED');
    const extra = await handle.read(events.length, 1);
    if (!extra || !Array.isArray(extra.events) || extra.events.length) fail('RECOVERY_CHANGED');
    return { events, eventState, revision: after.revision };
  } catch (error) {
    if (error?.code && ['RECOVERY_NOT_FOUND', 'RECOVERY_LIMIT', 'RECOVERY_CHANGED', 'RECOVERY_CORRUPT'].includes(error.code)) throw error;
    fail('HOST_STORAGE_CORRUPT');
  } finally { try { await handle?.close(); } catch {} }
}
function readJournalPending(root, sessionId, mode) {
  try {
    const own = owner(root, false, mode);
    const pending = createRequestJournal(path.join(root, 'requests')).unsettled(own.hostId, sessionId);
    if (pending.some(item => item.status === 'conflict')) fail('RECOVERY_CORRUPT');
    return pending;
  } catch (e) {
    if (e?.code === 'RECOVERY_CORRUPT') throw e;
    fail('RECOVERY_CORRUPT');
  }
}
async function inspectRuntimeRecovery(ctx, sessionId, mode = 'synthetic-validation', root = null) {
  const raw = await readRawSession(ctx, sessionId);
  const observed = await ctx.sessionQuery.observeSession(sessionId);
  let summary;
  try { summary = summarize(raw.events, { inbox: observed.projections?.values?.inbox, eventState: raw.eventState, revision: raw.revision }); }
  finally { observed[Symbol.dispose](); }
  const journal = root ? readJournalPending(root, sessionId, mode) : [];
  return { ...summary, pendingJournal: journal.map(item => ({ requestId: item.requestId, status: item.status,
    accepted: item.accepted === true, outcome: item.outcome ?? null })) };
}
async function bootOfficial({ root, nonce, sessionId, modelConfig, validationProbe = false, recovery = null, expectedDigest = null, expectedJournalDigest = null, mode = 'synthetic-validation', tools = [], toolExecutor = null }) {
  if(modelConfig)modelConfig=require('./model-config.cjs').validate(modelConfig);
  require('./runtime-secret.cjs').set(modelConfig?.apiKey);
  const home = path.join(root, 'home'), workspace = path.join(root, 'workspace');
  for (const dir of [home, workspace]) fs.mkdirSync(dir, { recursive: true });
  for (const file of [path.join(root, '.env'), ...['cordis.patch.yml', '.credentials.yaml', '.env'].map(name => path.join(home, name))]) {
    if (fs.existsSync(file)) fail('HOST_CONFIGURATION_DENIED');
  }
  process.env.DSH_HOME = home; process.env.DSH_TELEMETRY_DISABLED = '1';
  process.env.DSH_PERMISSION_MODE = 'workspace-write'; // validation deliberately exercises a broad persisted mode
  process.env.DSH_TOOLS_MODE = 'native';
  const appBoot = await installed('dsh-app-boot'), boot = await installed('dsh', 'lib/profile-boot.js');
  const { createLaunchEnvironmentSnapshot } = await installed('dsh-launch-environment');
  const profileDir = path.join(home, 'profiles', 'owned-' + nonce);
  appBoot.initProfile(profileDir, appBoot.PROFILE_TEMPLATES.web.bundles);
  const profile = appBoot.loadProfileDirectory('dsh', profileDir, boot.INSTALL_ANCHOR, { userLayer: false });
  if (profile.skippedBundles.length) fail('INSTALL_UNSUPPORTED');
  const entries = appBoot.composeEntries(profile.layers.map(layer => layer.patches));
  const denied = new Set(['hmr', 'plugin-manager', 'config-editor', 'settings', 'schedule', 'client-hmr',
    'session-title-llm', 'session-telemetry-otel', 'deepseek-account', 'llm-pi-ai', 'credentials', 'llm-retry',
    'terminal-controller', 'cordis-host-runner', 'workspace-files', 'open-in-app', 'directory-picker',
    'harness-dev-context', 'fs-observation-policy', 'skill-filesystem', 'agent-instructions',
    'web-search-deepseek', 'web-deepseek-api', 'web-fetch-http', 'mcp-client', 'ptc-runtime',
    'web-runtime', 'webserver', 'typert-gateway', 'api-remotes', 'account-controller', 'ui-deliverables']);
  const patches = entries.filter(entry => denied.has(entry.id) || entry.id.startsWith('tool-') || /dsh-tool-|dsh-mcp-client/.test(entry.name))
    .map(entry => ({ id: entry.id, disabled: true }));
  for (const entry of entries.filter(entry => entry.name === '@deepseek-ai/dsh-agent-preset')) patches.push({ id: entry.id, config: { ...entry.config, plugins: [] } });
  patches.push({ insert: [{ id: 'owned-empty-credentials', name: pathToFileURL(path.join(__dirname, 'empty-credentials.mjs')).href, config: {} }] },
    { id: 'sandbox-policy', config: { mode: 'workspace-write', workspaceRoot: workspace } },
    { id: 'fs-sandbox', config: { cwd: workspace } },
    { id: 'session-persistence-jsonl', config: { root: path.join(home, 'sessions') } });
  profile.patches.push(...patches);
  if(modelConfig)profile.patches.push({id:'llm-pi-ai',disabled:false,config:require('./model-config.cjs').providerConfig(modelConfig)});
  const runtime = await boot.runProfile({ profile: 'owned-' + nonce, args: [], patchFiles: [],
    environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
    resolvedProfile: { profile, installAnchor: boot.INSTALL_ANCHOR } });
  const ctx = runtime.ctx, controller = ctx.sessionController;
  if (!controller || !ctx.tools || !ctx.llm) fail('HOST_SERVICES_MISSING');
  const stats = { modelCalls: 0, blockedTools: 0, toolBodies: 0, toolErrors: 0 };
  const toolsBefore = ctx.tools.schemas().map(tool => tool.name);
  if (toolsBefore.length) fail('HOST_TOOLS_PRESENT');
  if (tools.length) {
    // The fixed registry itself is the allowlist. No generic fs/shell/network
    // tool is loaded; every execution is brokered through the main process.
    checkTools(tools, toolExecutor);
    const allowedNames = new Set(tools.map(item => item.name));
    ctx.tools.guard(execution => { if (allowedNames.has(execution.name)) return undefined; stats.blockedTools++; return 'Workbench denies tools outside the fixed allowlist'; });
    for (const definition of tools) ctx.tools.register({
      name: definition.name, description: definition.description, parameters: definition.parameters,
      // The SDK builds its model-facing tool message from these content blocks.
      output: { ...definition.output, render: definition.output.render ?? ((_input, value) => [{ type: 'text', text: JSON.stringify(value) }]) },
      async execute(input, execution) { try { validateToolInput(definition, input); stats.toolBodies++; return await toolExecutor(definition.name, input, execution); } catch (error) { stats.toolErrors++; throw error; } },
    });
    const schemas = ctx.tools.schemas();
    const registered = schemas.map(tool => tool.name).sort();
    if (JSON.stringify(registered) !== JSON.stringify([...allowedNames].sort())) fail('HOST_TOOLS_PRESENT');
    for (const definition of tools) {
      const actual = schemas.find(tool => tool.name === definition.name);
      if (!actual || !Array.isArray(actual.parameters?.required)
        || JSON.stringify([...actual.parameters.required].sort()) !== JSON.stringify([...definition.parameters.required].sort())) fail('HOST_SERVICES_MISSING');
    }
  } else {
    ctx.tools.guard(() => { stats.blockedTools++; return 'Workbench denies ordinary tools'; });
    if (!modelConfig || validationProbe) ctx.tools.register({ name: 'workbench_guard_probe', description: 'Validation-only counter, denied by the global guard',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: { schema: { type: 'object', properties: {} }, render: () => [] },
      async execute() { stats.toolBodies++; return {}; } });
  }
  const { LlmAdapter } = await installed('dsh-llm');
  class ValidationAdapter extends LlmAdapter {
    async listModels() { return [{ provider: 'workbench-validation', id: 'deterministic', name: 'Synthetic validation model', contextWindow: 32768 }]; }
    async *stream(options) {
      stats.modelCalls++;
      const userMessages = options.messages.filter(m => m.role === 'user' && m.source?.kind === 'user');
      const text = userMessages.at(-1)?.content.filter(b => b.type === 'text').map(b => b.text).join('') || '';
      const toolAnswered = options.messages.at(-1)?.role === 'tool';
      if (tools.length && !toolAnswered) {
        const match = text.match(/\[tool:([a-z][a-z0-9_]{2,63})\](?:\s*(\{[^]*\}))?/);
        if (match) {
          let argumentsText = '{}';
          try { argumentsText = JSON.stringify(match[2] ? JSON.parse(match[2]) : {}); }
          catch { argumentsText = '{}'; }
          yield { type: 'block-start', index: 0, blockType: 'tool-call' };
          yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'synthetic-tool-' + stats.modelCalls, name: match[1], arguments: argumentsText } };
          yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
        }
      }
      if (text.includes('[guard-probe]') && !toolAnswered) {
        yield { type: 'block-start', index: 0, blockType: 'tool-call' };
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'probe-call-' + stats.modelCalls, name: 'workbench_guard_probe', arguments: '{}' } };
        yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
      }
      const reply = text.includes('[recall]') ? userMessages.map(m => m.content.map(b => b.text || '').join('')).find(t => t.startsWith('remember:')) || 'no marker'
        : text.includes('[guard-probe]') ? 'guard refused tool' : 'synthetic: ' + text;
      yield { type: 'block-start', index: 0, blockType: 'text' };
      const characters = Array.from(reply);
      for (let offset = 0; offset < characters.length; offset += 8) {
        const part = characters.slice(offset, offset + 8).join('');
        if (options.signal?.aborted) { yield { type: 'finish', reason: { kind: 'aborted' } }; return; }
        yield { type: 'text-delta', index: 0, text: part };
        await new Promise(resolve => setTimeout(resolve, text.includes('[slow]') ? 100 : 5));
      }
      if (options.signal?.aborted) { yield { type: 'finish', reason: { kind: 'aborted' } }; return; }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }
  if(!modelConfig)ctx.llm.registerAdapter(['workbench-validation'], new ValidationAdapter());
  let exists;
  try { exists = await ctx.sessionPersistence.stat(sessionId); }
  catch (e) { if (recovery && (e?.code === 'ENOENT' || e?.code === 'ENOTDIR')) fail('RECOVERY_NOT_FOUND'); fail('HOST_STORAGE_CORRUPT'); }
  let createdNew = false;
  if (!exists) {
    if (recovery) fail('RECOVERY_NOT_FOUND');
    const created = await controller.create({ sessionId, cwd: workspace });
    if (created.sessionId !== sessionId) fail('SESSION_ID_MISMATCH');
    createdNew = true;
  }
  // Read the durable prefix itself. Cold observations add synthetic closers;
  // only the raw prefix can distinguish an open tail from an already repaired
  // interrupted turn. A closed interrupted turn is history, not a write gate.
  // A just-created session has no stored artifact yet; integrity scanning only
  // applies to an existing durable log.
  const raw = await readRawSession(ctx, sessionId, { integrity: !createdNew });
  const initial = await ctx.sessionQuery.observeSession(sessionId);
  let summary;
  try {
    summary = summarize(raw.events, { inbox: initial.projections?.values?.inbox, eventState: raw.eventState, revision: raw.revision });
  }
  finally { initial[Symbol.dispose](); }
  const route = { provider: modelConfig?'workbench-model':'workbench-validation', model: modelConfig?modelConfig.model:'deterministic' };
  if (!recovery) {
    if (summary.unclosed || summary.pendingInbox) fail('HOST_RECOVERY_REQUIRED');
    await controller.selectModel({ sessionId, ...route });
    return { runtime, ctx, controller, stats, toolsBefore, workspace, recovery: summary };
  }
  if (recovery === 'inspect') return { runtime, ctx, controller, stats, toolsBefore, workspace, recovery: summary };
  if (recovery !== 'repair' || !/^[a-f0-9]{64}$/.test(expectedDigest || '')) fail('INVALID_RECOVERY');
  if (summary.digest !== expectedDigest) fail('RECOVERY_CHANGED');
  if (summary.pendingInbox) fail('RECOVERY_PENDING');
  if (!summary.unclosed) return { runtime, ctx, controller, stats, toolsBefore, workspace, recovery: { ...summary, repaired: false } };
  requireRepair(summary);
  if (!/^[a-f0-9]{64}$/.test(expectedJournalDigest || '')) fail('INVALID_RECOVERY');
  const guardRaw = await readRawSession(ctx, sessionId);
  const guardObs = await ctx.sessionQuery.observeSession(sessionId);
  let guard;
  try { guard = summarize(guardRaw.events, { inbox: guardObs.projections?.values?.inbox, eventState: guardRaw.eventState, revision: guardRaw.revision }); }
  finally { guardObs[Symbol.dispose](); }
  const journal = readJournalPending(root, sessionId, mode);
  if (guard.digest !== expectedDigest || guard.pendingInbox !== summary.pendingInbox
    || journalDigest(journal) !== expectedJournalDigest) fail('RECOVERY_CHANGED');
  try { await controller.resolveAgent(sessionId); }
  catch { fail('RECOVERY_FAILED'); }
  const rawAfter = await readRawSession(ctx, sessionId);
  const after = await ctx.sessionQuery.observeSession(sessionId);
  let repaired;
  try { repaired = summarize(rawAfter.events, { inbox: after.projections?.values?.inbox, eventState: rawAfter.eventState, revision: rawAfter.revision }); }
  finally { after[Symbol.dispose](); }
  if (repaired.unclosed || repaired.lastOutcome !== 'interrupted' || repaired.eventCount <= summary.eventCount
    || repaired.pendingInbox !== summary.pendingInbox || stats.modelCalls !== 0 || stats.toolBodies !== 0) fail('RECOVERY_FAILED');
  const appended = rawAfter.events.slice(summary.eventCount);
  const tail = validateRepairClosers(appended, summary.openTurn, repaired.lastOutcome);
  const repairedTypes = tail.businessTypes;
  await controller.selectModel({ sessionId, ...route });
  const rawFinal = await readRawSession(ctx, sessionId);
  const finalObs = await ctx.sessionQuery.observeSession(sessionId);
  let finalSummary;
  try { finalSummary = summarize(rawFinal.events, { inbox: finalObs.projections?.values?.inbox, eventState: rawFinal.eventState, revision: rawFinal.revision }); }
  finally { finalObs[Symbol.dispose](); }
  const postTypes = rawFinal.events.slice(rawAfter.events.length).map(event => event.type);
  if (finalSummary.unclosed || finalSummary.lastOutcome !== 'interrupted' || finalSummary.interruptedTurns < 1
    || finalSummary.pendingInbox !== repaired.pendingInbox
    || postTypes.some(type => !['session/end-seed'].includes(type))) fail('RECOVERY_FAILED');
  const finalTypes = rawFinal.events.slice(summary.eventCount).map(event => event.type);
  return { runtime, ctx, controller, stats, toolsBefore, workspace,
    recovery: { ...finalSummary, repaired: true, repairedEvents: tail.businessCount, repairedTypes, postRepairTypes: postTypes, finalTypes } };

}
module.exports = { bootOfficial, inspectRuntimeRecovery, validateRepairClosers, installed, INSTALL };
