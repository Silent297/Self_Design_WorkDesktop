// Main-process composition only. Roots and factories must never come from renderer input.
const path = require('node:path');
const { startOwnedHost } = require('./owned-host.cjs');
const { createRequestJournal } = require('./request-journal.cjs');
const { createControlledConversation } = require('./controlled-conversation.cjs');
const { journalDigest } = require('./recovery-summary.cjs');
const error = code => ({ ok: false, error: { code } });
const noncePattern = /^[a-f0-9-]{36}$/;
const runtimeErrors = new Set(['DSH_RUNTIME_NOT_FOUND', 'DSH_RUNTIME_UNSUPPORTED', 'DSH_RUNTIME_SETTINGS']);
function createOwnedConversationService({ root, changed = () => {}, startHost = startOwnedHost, mode = 'synthetic-validation', getModelConfig, scopedRoot = false, toolBroker = null }) {
  root = path.resolve(root);
  let host, core, starting, closing, streamedRequest, recoverySummary = null, inspectingRecovery = false;
  let phase = 'disconnected', lastError = null, recoveryEpoch = 0;
  const usedRecoveryNonces = new Set();
  const snapshot = () => {
    const state = core?.snapshot();
    return { mode, phase, error: lastError, hostId: host?.id ?? null, sessions: host ? [...host.sessions] : [],
      recovery: recoverySummary, recoveryInspecting: inspectingRecovery, recoveryEpoch,
      conversation: state ? { ...state, canCancel: state.canCancel && (host?.canCancelBeforeStream || streamedRequest === state.requestId) } : null };
  };
  const publish = () => { try { changed(snapshot()); } catch {} };
  function hostScope() {
    let hostRoot = root, modelConfig, scope = 'synthetic';
    if (mode === 'real-chat') {
      modelConfig = require('./model-config.cjs').validate(getModelConfig?.());
      const { apiKey, ...route } = modelConfig;
      scope = require('./host-storage.cjs').hash(JSON.stringify(route));
      if (!scopedRoot) hostRoot = path.join(root, scope);
    }
    return { hostRoot, modelConfig, scope };
  }
  function recoveryJournal(hostRoot, hostId, sessionId) {
    const journal = createRequestJournal(path.join(hostRoot, 'requests'));
    return journal.unsettled(hostId, sessionId).map(item => ({ requestId: item.requestId, status: item.status,
      accepted: item.accepted === true, outcome: item.outcome ?? null }));
  }
  function repairPrecheck(hostRoot) {
    // Called after native confirmation and before any repair worker starts.
    // Read the current journal independently of main's earlier inspection.
    const own = require('./host-storage.cjs').owner(hostRoot, false, mode);
    const pending = recoveryJournal(hostRoot, own.hostId, own.sessionId);
    if (pending.some(item => item.status === 'conflict')) throw Object.assign(new Error('RECOVERY_CORRUPT'), { code: 'RECOVERY_CORRUPT' });
    return { own, pending };
  }
  function recoveryContext({ hostRoot, scope, hostId, sessionId, summary, pending }) {
    return Object.freeze({
      version: 1, hostId, sessionId, mode, scope, serviceEpoch: recoveryEpoch,
      digest: summary.digest, revision: summary.revision, eventState: summary.eventState,
      journalDigest: journalDigest(pending),
    });
  }
  function confirmationContext(confirmation) {
    if (!confirmation || Object.keys(confirmation).sort().join(',') !== 'context,nonce' || !noncePattern.test(confirmation.nonce)
      || !confirmation.context || typeof confirmation.context !== 'object' || Array.isArray(confirmation.context)) {
      throw Object.assign(new Error('RECOVERY_CHANGED'), { code: 'RECOVERY_CHANGED' });
    }
    if (usedRecoveryNonces.has(confirmation.nonce)) throw Object.assign(new Error('RECOVERY_CHANGED'), { code: 'RECOVERY_CHANGED' });
    return confirmation.context;
  }
  const reject = code => Object.assign(new Error(code), { code });
  async function abandonContext(confirmation, current) {
    const context = confirmationContext(confirmation);
    const targetHost = host, targetCore = core, targetEpoch = recoveryEpoch, targetSession = targetHost?.sessions?.[0];
    if (!targetHost || !targetCore || !targetSession || context.version !== 1 || context.hostId !== targetHost.id
      || context.sessionId !== targetSession || context.mode !== mode || context.serviceEpoch !== targetEpoch
      || context.requestId !== current.requestId || context.run !== current.run || context.status !== current.status
      || typeof context.revision !== 'string' || !['detached', 'shared-frozen'].includes(context.eventState)) throw reject('RECOVERY_CHANGED');
    const targetScope = hostScope();
    if (context.scope !== targetScope.scope) throw reject('RECOVERY_CHANGED');
    // The native confirmation was issued before this await. Consume the nonce
    // now so a rejected race cannot be retried with the same confirmation.
    usedRecoveryNonces.add(confirmation.nonce);
    const raw = await targetHost.recoverySnapshot({ sessionId: targetSession });
    if (closing || inspectingRecovery) throw reject('REQUEST_BUSY');
    if (host !== targetHost || core !== targetCore || phase !== 'connected' || !host
      || host.sessions?.[0] !== targetSession || recoveryEpoch !== targetEpoch) throw reject('RECOVERY_CHANGED');
    const scope = hostScope();
    if (scope.scope !== targetScope.scope || context.scope !== scope.scope) throw reject('RECOVERY_CHANGED');
    const latest = targetCore.snapshot();
    if (latest.requestId !== current.requestId || latest.run !== current.run || latest.status !== current.status) throw reject('RECOVERY_CHANGED');
    const pending = recoveryJournal(scope.hostRoot, host.id, host.sessions[0]);
    if (raw.digest !== context.digest || raw.revision !== context.revision || raw.eventState !== context.eventState
      || raw.pendingInbox !== context.pendingInbox || context.journalDigest !== journalDigest(pending)) throw reject('RECOVERY_CHANGED');
    if (raw.pendingInbox) throw reject('RECOVERY_PENDING');
    return current.requestId;
  }
  async function cleanup() {
    try { toolBroker?.revokeMode?.(mode); } catch {}
    core?.dispose(); core = undefined;
    const old = host; host = undefined; streamedRequest = undefined;
    if (old) await old.close();
  }
  return Object.freeze({
    snapshot,
    connect(input) {
      if (!input || Object.keys(input).join(',') !== 'mode' || input.mode !== mode) return Promise.resolve(error('INVALID_REQUEST'));
      if (starting || closing || host || inspectingRecovery) return Promise.resolve(error('SERVICE_BUSY'));
      recoverySummary = null; phase = 'connecting'; lastError = null; publish();
      starting = (async () => {
        try {
          const { hostRoot, modelConfig, scope } = hostScope();
          host = await startHost({ root:hostRoot, mode: input.mode, ...(modelConfig?{modelConfig}:{}),
            onClosed: () => { if (!closing) { try { toolBroker?.revokeMode?.(mode); } catch {} core?.dispose(); core = undefined; phase = 'disconnected'; lastError = 'HOST_DISCONNECTED'; publish(); } },
            ...(toolBroker ? { tools: toolBroker.definitions, toolExecutor: context => toolBroker.execute(context, context.name, context.input) } : {}) });
          if (closing) return error('SERVICE_CLOSING');
          core = createControlledConversation({ host, journal: createRequestJournal(path.join(hostRoot, 'requests')),
            changed(state) { if (state.liveText) streamedRequest = state.requestId; publish(); } });
          const result = await core.open(host.sessions[0]);
          if (!result.ok) { await cleanup(); phase = 'disconnected'; return result; }
          if (host.canCancelBeforeStream && core.snapshot().run === 'unknown') await core.reconcile();
          if (host.recovery) {
            const pending = recoveryJournal(hostRoot, host.id, host.sessions[0]);
            recoverySummary = (host.recovery.unclosed || host.recovery.interruptedTurns || pending.length)
              ? { ...host.recovery, pendingJournal: pending,
                context: recoveryContext({ hostRoot, scope, hostId: host.id, sessionId: host.sessions[0], summary: host.recovery, pending }) }
              : null;
          } else recoverySummary = null;
          phase = 'connected'; publish(); return { ok: true, data: snapshot() };
        } catch (e) {
          await cleanup();
          lastError = e?.code === 'HOST_RECOVERY_REQUIRED' || runtimeErrors.has(e?.code) ? e.code : 'HOST_CONNECTION_FAILED';
          phase = lastError === 'HOST_RECOVERY_REQUIRED' ? 'recovery-required' : 'disconnected';
          publish(); return error(lastError);
        } finally { starting = undefined; }
      })();
      return starting;
    },
    inspectRecovery() {
      if (starting || closing || host || inspectingRecovery) return Promise.resolve(error('SERVICE_BUSY'));
      if (phase !== 'recovery-required' && phase !== 'disconnected') return Promise.resolve(error('SERVICE_BUSY'));
      inspectingRecovery = true; lastError = null; publish();
      return (async () => {
        let temp;
        try {
          const { hostRoot, modelConfig, scope } = hostScope();
          temp = await startHost({ root: hostRoot, mode, recovery: 'inspect', ...(modelConfig ? { modelConfig } : {}) });
          if (closing) return error('SERVICE_CLOSING');
          if (!temp.recovery || temp.recovery.version !== 1) throw Object.assign(new Error('RECOVERY_FAILED'), { code: 'RECOVERY_FAILED' });
          const pending = recoveryJournal(hostRoot, temp.id, temp.sessions[0]);
          recoveryEpoch += 1;
          const summary = { ...temp.recovery, pendingJournal: pending,
            context: recoveryContext({ hostRoot, scope, hostId: temp.id, sessionId: temp.sessions[0], summary: temp.recovery, pending }) };
          recoverySummary = summary; phase = 'recovery-required';
          return { ok: true, recovery: summary };
        } catch (e) {
          recoverySummary = null;
          const code = e?.code && typeof e.code === 'string' ? e.code : 'RECOVERY_FAILED';
          lastError = code.startsWith('JOURNAL_') ? 'RECOVERY_CORRUPT'
            : ['RECOVERY_NOT_FOUND', 'RECOVERY_LIMIT', 'RECOVERY_CORRUPT', 'RECOVERY_CHANGED', 'RECOVERY_FAILED'].includes(code) ? code : 'RECOVERY_FAILED';
          return error(lastError);
        } finally {
          if (temp) await temp.close().catch(() => {});
          inspectingRecovery = false; publish();
        }
      })();
    },
    inspectCurrentRecovery() {
      if (starting || closing || inspectingRecovery || !host || !core || phase !== 'connected') return Promise.resolve(error('SERVICE_BUSY'));
      inspectingRecovery = true; lastError = null; publish();
      return (async () => {
        try {
          const raw = await host.recoverySnapshot({ sessionId: host.sessions[0] });
          const scope = hostScope(), pending = recoveryJournal(scope.hostRoot, host.id, host.sessions[0]);
          recoveryEpoch += 1;
          const summary = { ...raw, pendingJournal: pending,
            context: recoveryContext({ hostRoot: scope.hostRoot, scope: scope.scope, hostId: host.id, sessionId: host.sessions[0], summary: raw, pending }) };
          recoverySummary = summary;
          return { ok: true, recovery: summary };
        } catch (e) {
          return error(e?.code === 'RECOVERY_PENDING' ? 'RECOVERY_PENDING' : 'RECOVERY_CORRUPT');
        } finally { inspectingRecovery = false; publish(); }
      })();
    },
    repairRecovery(confirmation) {
      if (starting || closing || host || inspectingRecovery) return Promise.resolve(error('SERVICE_BUSY'));
      if (phase !== 'recovery-required') return Promise.resolve(error('RECOVERY_CHANGED'));
      let scope, context;
      try {
        scope = hostScope();
        context = confirmationContext(confirmation);
        const own = repairPrecheck(scope.hostRoot);
        if (context.version !== 1 || context.hostId !== own.own.hostId || context.sessionId !== own.own.sessionId
          || context.mode !== mode || context.scope !== scope.scope || context.serviceEpoch !== recoveryEpoch
          || !/^[a-f0-9]{64}$/.test(context.digest || '') || !/^[a-f0-9]{64}$/.test(context.journalDigest || '')
          || typeof context.revision !== 'string' || !['detached', 'shared-frozen'].includes(context.eventState)
          || context.journalDigest !== journalDigest(own.pending)
          || !recoverySummary || context.digest !== recoverySummary.digest || context.revision !== recoverySummary.revision
          || context.eventState !== recoverySummary.eventState) throw Object.assign(new Error('RECOVERY_CHANGED'), { code: 'RECOVERY_CHANGED' });
        if (recoverySummary.pendingInbox) throw Object.assign(new Error('RECOVERY_PENDING'), { code: 'RECOVERY_PENDING' });
        if (!recoverySummary.unclosed) throw Object.assign(new Error('RECOVERY_NOT_NEEDED'), { code: 'RECOVERY_NOT_NEEDED' });
        usedRecoveryNonces.add(confirmation.nonce);
      } catch (e) {
        lastError = e?.code?.startsWith('JOURNAL_') || e?.code === 'RECOVERY_CORRUPT' ? 'RECOVERY_CORRUPT' : 'RECOVERY_CHANGED';
        publish(); return Promise.resolve(error(lastError));
      }
      const expectedDigest = context.digest;
      starting = (async () => {
        let next;
        try {
          const { hostRoot, modelConfig } = scope;
          next = await startHost({ root: hostRoot, mode, recovery: 'repair', expectedDigest,
            expectedJournalDigest: context.journalDigest, ...(modelConfig ? { modelConfig } : {}) });
          if (closing) { await next.close().catch(() => {}); return error('SERVICE_CLOSING'); }
          if (!next.recovery || next.recovery.repaired !== true) throw Object.assign(new Error('RECOVERY_NOT_NEEDED'), { code: 'RECOVERY_NOT_NEEDED' });
          host = next; next = undefined;
          core = createControlledConversation({ host, journal: createRequestJournal(path.join(hostRoot, 'requests')),
            changed(state) { if (state.liveText) streamedRequest = state.requestId; publish(); } });
          const result = await core.open(host.sessions[0]);
          if (!result.ok) { await cleanup(); phase = 'recovery-required'; return result; }
          const pending = recoveryJournal(hostRoot, host.id, host.sessions[0]);
          recoverySummary = { ...host.recovery, pendingJournal: pending,
            context: recoveryContext({ hostRoot, scope: scope.scope, hostId: host.id, sessionId: host.sessions[0], summary: host.recovery, pending }) };
          phase = 'connected'; lastError = null; publish();
          return { ok: true, recovery: recoverySummary };
        } catch (e) {
          if (next) await next.close().catch(() => {});
          await cleanup(); phase = 'recovery-required';
          lastError = e?.code === 'RECOVERY_PENDING' ? 'RECOVERY_PENDING' : e?.code === 'RECOVERY_CHANGED' ? 'RECOVERY_CHANGED' : 'RECOVERY_FAILED';
          publish(); return error(lastError);
        } finally { starting = undefined; publish(); }
      })();
      return starting;
    },
    async diagnostics() {
      if (!host) return error('DISCONNECTED');
      try { return { ok: true, data: await host.diagnostics() }; }
      catch (e) { return error(e?.code || 'HOST_ERROR'); }
    },
    async call(method, input = {}) {
      if (!['send', 'cancel', 'reconcile', 'loadEarlier', 'abandon'].includes(method) || !input || typeof input !== 'object' || Array.isArray(input)) return error('INVALID_REQUEST');
      if (!['send', 'abandon'].includes(method) && Object.keys(input).length) return error('INVALID_REQUEST');
      if (!core || starting || closing || phase !== 'connected') return error('DISCONNECTED');
      // Official cancel preserves inbox. Until queue removal exists, expose it
      // only after correlated text proves this request has begun generating.
      if (method === 'cancel' && !snapshot().conversation.canCancel) return error('CANCEL_NOT_STREAMING');
      let requestInput = input;
      if (method === 'abandon') {
        if (inspectingRecovery) return error('REQUEST_BUSY');
        const targetHost = host, targetCore = core, targetEpoch = recoveryEpoch;
        const current = targetCore.snapshot();
        try { requestInput = { requestId: await abandonContext(input.confirmation, current) }; }
        catch (e) { return error(e?.code === 'REQUEST_BUSY' ? 'REQUEST_BUSY' : 'RECOVERY_CHANGED'); }
        if (inspectingRecovery || closing) return error('REQUEST_BUSY');
        if (!core || core !== targetCore || host !== targetHost || phase !== 'connected' || recoveryEpoch !== targetEpoch) return error('RECOVERY_CHANGED');
        const latest = core.snapshot();
        if (latest.requestId !== current.requestId || latest.run !== current.run || latest.status !== current.status) return error('RECOVERY_CHANGED');
      }
      const result = method === 'send' ? await core.send(input) : method === 'abandon' ? await core.abandon(requestInput) : await core[method]();
      if (method === 'abandon' && result?.ok && recoverySummary) {
        try {
          const scope = hostScope(), pending = recoveryJournal(scope.hostRoot, host.id, host.sessions[0]);
          recoverySummary = { ...recoverySummary, pendingJournal: pending,
            context: recoveryContext({ hostRoot: scope.hostRoot, scope: scope.scope, hostId: host.id, sessionId: host.sessions[0], summary: recoverySummary, pending }) };
          publish();
        } catch {}
      }
      return result;
    },
    close() {
      if (closing) return closing;
      phase = 'closing'; publish();
      closing = Promise.resolve().then(async () => {
        if (starting) await starting;
        await cleanup(); phase = 'disconnected'; lastError = null; publish();
      }).finally(() => { closing = undefined; });
      return closing;
    },
  });
}
module.exports = { createOwnedConversationService };
