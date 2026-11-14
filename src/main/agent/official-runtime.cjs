// Runs only inside the owned DSH Electron/Node worker, never in the renderer.
const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url');
const INSTALL = 'D:\\DSHDesktop\\Official';
const installed = (name, file = 'lib/index.js') => import(pathToFileURL(path.join(INSTALL, 'resources/app.asar/dsh/node_modules/@deepseek-ai', name, file)).href);
const fail = code => { throw Object.assign(new Error(code), { code }); };
async function bootOfficial({ root, nonce, sessionId, modelConfig, validationProbe = false }) {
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
  const stats = { modelCalls: 0, blockedTools: 0, toolBodies: 0 };
  ctx.tools.guard(() => { stats.blockedTools++; return 'Workbench denies ordinary tools'; });
  const toolsBefore = ctx.tools.schemas().map(tool => tool.name);
  if (toolsBefore.length) fail('HOST_TOOLS_PRESENT');
  if (!modelConfig || validationProbe) ctx.tools.register({ name: 'workbench_guard_probe', description: 'Validation-only counter, denied by the global guard',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'object', properties: {} }, render: () => [] },
    async execute() { stats.toolBodies++; return {}; } });
  const { LlmAdapter } = await installed('dsh-llm');
  class ValidationAdapter extends LlmAdapter {
    async listModels() { return [{ provider: 'workbench-validation', id: 'deterministic', name: 'Synthetic validation model', contextWindow: 32768 }]; }
    async *stream(options) {
      stats.modelCalls++;
      const userMessages = options.messages.filter(m => m.role === 'user' && m.source?.kind === 'user');
      const text = userMessages.at(-1)?.content.filter(b => b.type === 'text').map(b => b.text).join('') || '';
      const toolAnswered = options.messages.at(-1)?.role === 'tool';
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
  const exists = await ctx.sessionPersistence.stat(sessionId);
  if (!exists) {
    const created = await controller.create({ sessionId, cwd: workspace });
    if (created.sessionId !== sessionId) fail('SESSION_ID_MISMATCH');
  }
  // Model selection may activate an existing Agent. Refuse interrupted work first.
  const initial = await ctx.sessionQuery.observeSession(sessionId);
  try {
    const lastStart = [...initial.events].reverse().find(e => e.type === 'turn/start');
    const lastEnd = [...initial.events].reverse().find(e => e.type === 'turn/end');
    const inbox = initial.projections?.values?.inbox;
    // Cold observations include synthetic interruptedTurnClosers. Their mere
    // presence must not be mistaken for proof that a request really completed.
    if ((lastStart && (!lastEnd || lastStart.seq > lastEnd.seq)) || lastEnd?.data.reason?.kind === 'interrupted'
      || (inbox && Object.values(inbox).some(v => Array.isArray(v) && v.length))) fail('HOST_RECOVERY_REQUIRED');
  } finally { initial[Symbol.dispose](); }
  await controller.selectModel({ sessionId, provider: modelConfig?'workbench-model':'workbench-validation', model: modelConfig?modelConfig.model:'deterministic' });
  return { runtime, ctx, controller, stats, toolsBefore, workspace };
}
module.exports = { bootOfficial, installed, INSTALL };
