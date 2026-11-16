// Main-process-only human approval coordinator for P5-03. The model never
// reaches this module: the official tool surface still exposes only the ten
// read/proposal tools from P5-02. The renderer may request narrow actions
// (review/execute/withdraw/undo-preview/undo/history) but every binding,
// native confirmation and one-time nonce stays in the main process.
const { createHash, randomUUID } = require('node:crypto');
const { fail, canonical } = require('../time/rules.cjs');
const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
const MAX_REVIEW_BYTES = 2 * 1024 * 1024;
const MAX_PENDING = 256;
const STATUSES = new Set(['pending', 'approved', 'rejected', 'invalidated', 'executing', 'applied', 'failed', 'undone', 'undo_conflict']);

function exact(input, allowed) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_REQUEST', 'Invalid approval input');
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail('INVALID_REQUEST', 'Unknown approval field');
}
function modeOf(input) {
  if (input.mode !== 'synthetic-validation' && input.mode !== 'real-chat') fail('INVALID_REQUEST', 'Invalid mode');
  return input.mode;
}
function identifier(value, label) {
  if (typeof value !== 'string' || !value || value.length > 200 || !value.isWellFormed()) fail('INVALID_REQUEST', `Invalid ${label}`);
  return value;
}
function errorResult(error) {
  const known = error && typeof error.code === 'string';
  return { ok: false, error: { code: known ? error.code : 'INTERNAL',
    message: known && typeof error.message === 'string' ? error.message : 'Approval service failed',
    details: known && error.details && typeof error.details === 'object' ? error.details : {} } };
}
const summary = proposal => ({
  id: proposal.id, revision: proposal.revision, contentHash: proposal.contentHash,
  status: proposal.status, baseRevision: proposal.baseRevision, currentRevision: proposal.currentRevision,
  stale: proposal.stale, changeCount: proposal.changeCount,
  timeChangeCount: proposal.timeChangeCount, fileChangeCount: proposal.fileChangeCount,
  files: (proposal.files || []).map(file => ({ path: file.path, op: file.op, baseHash: file.baseHash,
    afterHash: file.afterHash, encoding: file.encoding, newline: file.newline })),
  preview: { summary: proposal.preview?.summary || '', warnings: proposal.preview?.warnings || [] },
  dryRun: proposal.dryRun, unknownDurations: proposal.unknownDurations,
  executionId: proposal.executionId,
});
const publicScope = scope => ({ mode: scope.mode, hostId: scope.hostId, sessionId: scope.sessionId,
  semesterId: scope.semesterId, from: scope.from, to: scope.to, activeSemester: scope.activeSemester,
  modelScope: scope.modelScope, serviceEpoch: scope.serviceEpoch, generation: scope.generation,
  grantEpoch: scope.grantEpoch, businessRevision: scope.businessRevision, grantRevision: scope.grantRevision,
  noteRoot: scope.noteRoot, notePaths: scope.notePaths, noteHashes: scope.noteHashes,
  noteScopeDigest: digest({ noteRoot: scope.noteRoot, noteToken: scope.noteToken,
    noteGeneration: scope.noteGeneration, notePaths: scope.notePaths, noteHashes: scope.noteHashes }),
  scopeDigest: digest(scope) });

function createApprovalController({ getTime, getBroker, getContext, getActiveSemester, dialog,
  parent = null, ttlMs = 60 * 1000, now = () => Date.now(), nonce = randomUUID } = {}) {
  if (typeof getTime !== 'function' || typeof getBroker !== 'function'
    || typeof getContext !== 'function' || typeof getActiveSemester !== 'function'
    || !dialog || typeof dialog.showMessageBoxSync !== 'function') {
    throw new Error('Approval controller dependencies are required');
  }
  const reviews = new Map(), undos = new Map(), recoveries = new Map(), reviewVersions = new Map();

  function call(name, input) {
    const approval = getTime()?.approval;
    if (!approval || typeof approval[name] !== 'function') fail('SERVICE_UNAVAILABLE', 'Approval service is unavailable');
    const result = approval[name](input);
    if (!result?.ok) {
      const error = new Error(result?.error?.message || 'Time service error');
      error.code = result?.error?.code || 'INTERNAL';
      error.details = result?.error?.details;
      throw error;
    }
    return result.data;
  }
  function prune() {
    const stamp = now();
    for (const [key, record] of reviews) if (record.expiresAt < stamp) reviews.delete(key);
    for (const [key, record] of undos) if (record.expiresAt < stamp) undos.delete(key);
    for (const [key, record] of recoveries) if (record.expiresAt < stamp) recoveries.delete(key);
    for (const store of [reviews, undos, recoveries]) {
      while (store.size > MAX_PENDING) store.delete(store.keys().next().value);
    }
  }
  function scopeFor(mode) {
    const context = getContext(mode);
    if (!context) fail('DISCONNECTED', 'Connect the session before reviewing or executing a proposal');
    let activeSemester = null;
    try { activeSemester = getActiveSemester(); } catch { activeSemester = null; }
    if (typeof activeSemester !== 'string' || !activeSemester) fail('SEMESTER_UNAVAILABLE', 'The active semester is unavailable');
    const grant = getBroker(mode).approvalContext({ mode, sessionId: context.sessionId, hostId: context.hostId });
    if (grant.serviceEpoch !== context.serviceEpoch) fail('AUTHORIZATION_STALE', 'The service epoch changed; authorize again');
    return { mode, hostId: context.hostId, sessionId: context.sessionId, serviceEpoch: context.serviceEpoch,
      semesterId: grant.semesterId, from: grant.from, to: grant.to, activeSemester,
      modelScope: grant.modelScope, generation: grant.generation, grantEpoch: grant.grantEpoch,
      businessRevision: grant.revision, grantRevision: grant.grantRevision,
      noteRoot: grant.noteRoot, noteToken: grant.noteToken, noteGeneration: grant.noteGeneration,
      notePaths: grant.notePaths, noteHashes: grant.noteHashes };
  }
  function owned(scope, proposal) {
    if (proposal.sessionId !== scope.sessionId || proposal.semesterId !== scope.semesterId) {
      fail('PERMISSION_DENIED', 'Proposal belongs to another Session or semester');
    }
    if (proposal.hashScope !== 'p2-full-canonical' || typeof proposal.contentHash !== 'string') {
      fail('PERMISSION_DENIED', 'Proposal is not a full canonical time proposal');
    }
  }
  function assertSource(mode, context, proposal, requireHost = true) {
    const source = proposal.source;
    if (!source) fail('PROPOSAL_SOURCE_UNKNOWN', 'Proposal source is unknown; revise and review it again');
    if (source.origin.mode !== mode || source.last.mode !== mode) {
      fail('PERMISSION_DENIED', 'Proposal originated in another mode');
    }
    if (proposal.sessionId !== context.sessionId || source.origin.sessionId !== context.sessionId) {
      fail('PERMISSION_DENIED', 'Proposal originated in another Session');
    }
    if (requireHost && source.last.hostId !== context.hostId) {
      fail('PROPOSAL_SOURCE_STALE', 'Proposal source host changed; authorize again and revise the proposal');
    }
  }
  function humanScope(mode) {
    const context = getContext(mode);
    if (!context) fail('DISCONNECTED', 'Connect the session before reviewing history or undoing an execution');
    let activeSemester = null;
    try { activeSemester = getActiveSemester(); } catch { activeSemester = null; }
    if (typeof activeSemester !== 'string' || !activeSemester) fail('SEMESTER_UNAVAILABLE', 'The active semester is unavailable');
    return { mode, hostId: context.hostId, sessionId: context.sessionId, activeSemester };
  }
  function assertHumanExecution(mode, scope, execution) {
    const proposal = execution.proposal;
    if (!proposal) fail('PERMISSION_DENIED', 'Execution is not linked to a time proposal');
    const source = proposal.source;
    if (!source) fail('PROPOSAL_SOURCE_UNKNOWN', 'Execution source is unknown; it cannot be undone here');
    if (source.origin.mode !== mode || source.last.mode !== mode) fail('PERMISSION_DENIED', 'Execution originated in another mode');
    if (proposal.sessionId !== scope.sessionId || source.origin.sessionId !== scope.sessionId) {
      fail('PERMISSION_DENIED', 'Execution originated in another Session');
    }
    if (source.last.hostId !== scope.hostId
      || source.origin.hostId !== scope.hostId
      || (execution.approval && execution.approval.hostId !== scope.hostId)) {
      fail('PROPOSAL_SOURCE_STALE', 'Execution originated under a different stable owner host');
    }
    if (proposal.semesterId !== scope.activeSemester) fail('SEMESTER_CHANGED', 'Execution belongs to another semester');
  }
  function reviewDigest(scope, proposal) {
    // Status/executionId legitimately change when the human confirms; every
    // other canonical field (before/after, base versions, risks) remains bound.
    const { status, executionId, ...canonicalProposal } = proposal;
    return digest({ scope: digest(scope), proposal: canonicalProposal });
  }
  function assess(scope, proposal) {
    const issues = [];
    if (scope.businessRevision !== scope.grantRevision) {
      issues.push({ code: 'STALE_VERSION', message: '业务数据在授权后已变化，需重新授权并审核' });
    }
    if (scope.activeSemester !== scope.semesterId) {
      issues.push({ code: 'SEMESTER_CHANGED', message: '当前学期已切换，旧审核范围失效' });
    }
    if (proposal.baseRevision !== scope.businessRevision || proposal.stale) {
      issues.push({ code: 'STALE_VERSION', message: '提案基线业务版本已变化，需根据反馈修订后重新审核' });
    }
    const changed = (proposal.changes || []).filter(change => !change.matchesBase)
      .map(change => ({ entityType: change.entityType, entityId: change.entityId, baseVersion: change.baseVersion,
        currentVersion: change.currentVersion }));
    if (changed.length) issues.push({ code: 'STALE_VERSION', message: '提案中的实体版本已变化', details: { entities: changed.slice(0, 20) } });
    if (proposal.dryRun && proposal.dryRun.ok === false) {
      issues.push({ code: proposal.dryRun.conflict.code, message: proposal.dryRun.conflict.message,
        details: proposal.dryRun.conflict.details });
    }
    if (proposal.fileConflict) {
      issues.push({ code: proposal.fileConflict.code, message: proposal.fileConflict.message,
        details: proposal.fileConflict.details });
    }
    const fileChanged = (proposal.files || []).filter(file => !file.matchesBase)
      .map(file => ({ path: file.path, state: file.state, baseHash: file.baseHash, currentHash: file.currentHash }));
    if (fileChanged.length) issues.push({ code: 'EXTERNAL_CHANGE', message: '提案中的笔记文件已变化',
      details: { files: fileChanged.slice(0, 20) } });
    const fileTargets = proposal.files || [];
    if (fileTargets.length) {
      if (!scope.noteRoot || !Array.isArray(scope.notePaths) || scope.notePaths.length === 0) {
        issues.push({ code: 'PERMISSION_DENIED', message: '当前没有可用的笔记授权根/目标集合' });
      } else {
        const targetSet = new Set(scope.notePaths);
        if (proposal.fileScope && proposal.fileScope.root !== scope.noteRoot) {
          issues.push({ code: 'PROPOSAL_SOURCE_STALE', message: '提案原始笔记根与当前授权根不一致' });
        }
        for (const file of fileTargets) {
          if (!targetSet.has(file.path)) {
            issues.push({ code: 'PERMISSION_DENIED', message: `文件 ${file.path} 不在当前授权目标集合` });
          } else if (scope.noteHashes && scope.noteHashes[file.path] !== file.baseHash) {
            issues.push({ code: 'EXTERNAL_CHANGE', message: `文件 ${file.path} 的基线哈希与当前授权不一致` });
          }
        }
      }
    }
    return issues;
  }
  function reviewRecord(reviewId) {
    const record = reviews.get(reviewId);
    if (!record || record.expiresAt < now()) fail('REVIEW_STALE', 'The review expired; review the canonical proposal again');
    return record;
  }
  function sameRecord(record, scope, proposal) {
    const scopeDigest = digest(scope);
    if (record.mode !== scope.mode || record.hostId !== scope.hostId || record.sessionId !== scope.sessionId
      || record.semesterId !== scope.semesterId || record.modelScope !== scope.modelScope
      || record.serviceEpoch !== scope.serviceEpoch || record.generation !== scope.generation
      || record.grantEpoch !== scope.grantEpoch || record.businessRevision !== scope.businessRevision
      || record.activeSemester !== scope.activeSemester || record.scopeDigest !== scopeDigest
      || record.proposalId !== proposal.id || record.proposalRevision !== proposal.revision
      || record.contentHash !== proposal.contentHash
      || record.reviewDigest !== reviewDigest(scope, proposal)) {
      fail('REVIEW_STALE', 'The authorization scope, business revision, proposal or full review content changed; review again');
    }
  }
  function nativeConfirm(options) {
    try { return dialog.showMessageBoxSync(parent, options); } catch { return 0; }
  }
  function uiKey(proposal) {
    return `p5-ui:${proposal.id}:r${proposal.revision}:${proposal.contentHash}`;
  }
  function validReceipt(execution, proposal, mode, currentHostId) {
    const info = execution?.proposal;
    const approval = execution?.approval;
    if (!info || !approval) return false;
    const source = info.source;
    return execution.proposalId === proposal.id
      && info.sessionId === proposal.sessionId && info.semesterId === proposal.semesterId
      && info.revision === proposal.revision && info.contentHash === proposal.contentHash
      && approval.proposalId === proposal.id && approval.revision === proposal.revision
      && approval.contentHash === proposal.contentHash && approval.executionId === execution.id
      && approval.mode === mode && approval.sessionId === proposal.sessionId
      && approval.semesterId === proposal.semesterId
      && !!source && source.origin.mode === mode && source.last.mode === mode
      && source.origin.sessionId === proposal.sessionId
      && source.origin.hostId === currentHostId
      && source.last.hostId === currentHostId
      && approval.hostId === currentHostId;
  }
  function priorResult(execution, proposal) {
    if (execution.status === 'applied') return { ok: true, data: { alreadyExecuted: true, execution, proposal: summary(proposal) } };
    if (execution.status === 'undone') return { ok: true, data: { alreadyUndone: true, execution, proposal: summary(proposal) } };
    if (execution.status === 'failed') return { ok: false, error: { code: 'EXECUTION_FAILED',
      message: '该提案的持久执行记录为失败；请审核并修订新提案', details: { executionId: execution.id } } };
    if (execution.status === 'executing' || execution.status === 'needs_recovery') return { ok: false, error: {
      code: 'NEEDS_RECOVERY', message: '该提案存在未完成的执行；先恢复，不能自动新建执行意图',
      details: { executionId: execution.id } } };
    return { ok: false, error: { code: 'REQUEST_UNKNOWN', message: '执行结果未知，请先核对持久执行记录' } };
  }
  function review(input) {
    try {
      prune();
      exact(input, ['mode', 'proposalId']);
      const mode = modeOf(input);
      const proposalId = identifier(input.proposalId, 'proposalId');
      const scope = scopeFor(mode);
      const proposal = call('review', { id: proposalId });
      owned(scope, proposal);
      assertSource(mode, scope, proposal);
      if (!['pending', 'approved'].includes(proposal.status)) fail('CONFLICT', 'Only a pending or approved proposal can be reviewed');
      const issues = assess(scope, proposal);
      const reviewable = issues.length === 0;
      const fullReviewDigest = reviewDigest(scope, proposal);
      let reviewId = null;
      const reviewVersion = (reviewVersions.get(proposal.id) || 0) + 1;
      let expiresAt = null;
      if (reviewable || proposal.status === 'approved') {
        reviewId = nonce();
        expiresAt = now() + ttlMs;
        reviews.set(reviewId, { mode, hostId: scope.hostId, sessionId: scope.sessionId,
          semesterId: scope.semesterId, modelScope: scope.modelScope, serviceEpoch: scope.serviceEpoch,
          generation: scope.generation, grantEpoch: scope.grantEpoch, businessRevision: scope.businessRevision,
          activeSemester: scope.activeSemester, scopeDigest: digest(scope), proposalId: proposal.id,
          proposalRevision: proposal.revision, contentHash: proposal.contentHash, reviewVersion,
          reviewDigest: fullReviewDigest, reviewOnly: !reviewable, createdAt: now(), expiresAt });
        reviewVersions.set(proposal.id, reviewVersion);
      }
      const data = { reviewId, reviewVersion, reviewDigest: fullReviewDigest, expiresAt, reviewable,
        issues, scope: publicScope(scope), proposal };
      if (Buffer.byteLength(JSON.stringify(data), 'utf8') > MAX_REVIEW_BYTES) {
        fail('REVIEW_TOO_LARGE', 'The full canonical proposal exceeds the review limit; revise it into a smaller proposal');
      }
      return { ok: true, data };
    } catch (error) { return errorResult(error); }
  }
  function execute(input) {
    try {
      prune();
      exact(input, ['mode', 'proposalId', 'reviewId']);
      const mode = modeOf(input);
      const proposalId = identifier(input.proposalId, 'proposalId');
      const reviewId = input.reviewId === undefined ? null : identifier(input.reviewId, 'reviewId');
      // Receipt-first uses metadata only: an existing durable execution can be
      // reconciled after reconnect/result loss without a fresh ticket, but only
      // when identity, source, approval and root/owner checks pass. A missing
      // ticket with no durable receipt is always rejected before any write.
      const human = humanScope(mode);
      const metadata = typeof getTime()?.approval?.proposalMetadata === 'function'
        ? call('proposalMetadata', { id: proposalId }) : call('review', { id: proposalId });
      assertSource(mode, human, metadata, true);
      if (metadata.semesterId !== human.activeSemester) {
        if (reviewId) reviews.delete(reviewId);
        fail('SEMESTER_CHANGED', 'Proposal belongs to another semester');
      }
      const key = uiKey(metadata);
      const prior = call('executionByKey', { idempotencyKey: key });
      if (prior.found) {
        if (!validReceipt(prior.execution, metadata, mode, human.hostId)) {
          return { ok: false, error: { code: 'EXECUTION_CONFLICT',
            message: 'The durable execution under this key is not this proposal approval; no write was attempted',
            details: { executionId: prior.execution.id } } };
        }
        return priorResult(prior.execution, metadata);
      }
      if (!reviewId) fail('REVIEW_REQUIRED', 'A fresh human review is required before execution');
      // No durable execution exists, so a fresh grant, review and confirmation
      // are mandatory before any new intent may be created.
      let proposal = call('review', { id: proposalId });
      let scope = scopeFor(mode);
      owned(scope, proposal);
      assertSource(mode, scope, proposal);
      const record = reviewRecord(reviewId);
      try { sameRecord(record, scope, proposal); }
      catch (error) { reviews.delete(reviewId); throw error; }
      let issues = assess(scope, proposal);
      if (issues.length) { reviews.delete(reviewId); fail('REVIEW_STALE', 'The proposal can no longer be executed; review again', { issues }); }
      const unknown = (proposal.unknownDurations || []).length;
      const choice = nativeConfirm({ type: 'warning', noLink: true, defaultId: 1, cancelId: 0,
        buttons: ['取消', '批准并执行'], title: (proposal.files || []).length ? (proposal.timeChangeCount ? '批准并执行混合提案' : '批准并执行文件提案') : '批准并执行时间提案',
        message: '只会写入下方这一个已审核修订；批准仅对当前范围有效，不是永久权限。',
        detail: `会话：${scope.sessionId}\n学期：${scope.semesterId}\n提案：${proposal.id}\n修订：r${proposal.revision}\n完整哈希：${proposal.contentHash}\n审核摘要：${record.reviewDigest}\n变更：${proposal.changeCount} 项（时间 ${proposal.timeChangeCount ?? proposal.changeCount} / 文件 ${proposal.fileChangeCount ?? 0}）\n文件目标：${(proposal.files || []).map(file => `${file.path} ${file.baseHash || '—'}→${file.afterHash || '—'}`).join('；') || '无'}\n笔记根 identity：${proposal.fileScope?.root || '无'}\nprivateRoot identity：${proposal.fileScope?.privateRoot || '无'}\nnoteScopeDigest：${publicScope(scope).noteScopeDigest || '无'}\n基线业务版本：${proposal.baseRevision} / 当前：${proposal.currentRevision}\n未知耗时：${unknown} 项\n批准后如范围、学期、模型、授权代次、笔记 token/root 或实体版本变化，本次批准自动作废。` });
      if (choice !== 1) return { ok: false, error: { code: 'REVIEW_CANCELLED', message: '用户取消了本次批准' } };
      scope = scopeFor(mode);
      proposal = call('review', { id: proposalId });
      owned(scope, proposal);
      assertSource(mode, scope, proposal);
      if (record.expiresAt < now()) { reviews.delete(reviewId); fail('REVIEW_STALE', 'The review expired during confirmation; review again'); }
      try { sameRecord(record, scope, proposal); }
      catch (error) { reviews.delete(reviewId); throw error; }
      issues = assess(scope, proposal);
      if (issues.length) { reviews.delete(reviewId); fail('REVIEW_STALE', 'The proposal changed while awaiting confirmation; review again', { issues }); }
      reviews.delete(reviewId);
      const approvalId = nonce();
      if (!['pending', 'approved'].includes(proposal.status)) fail('CONFLICT', 'The proposal is no longer executable');
      call('approveWithSource', { id: proposal.id, revision: proposal.revision, contentHash: proposal.contentHash,
        approval: { id: approvalId, reviewDigest: record.reviewDigest, reviewVersion: record.reviewVersion,
          approvalSource: 'electron-native-dialog', mode, hostId: scope.hostId, sessionId: scope.sessionId,
          semesterId: scope.semesterId, grantGeneration: scope.generation, serviceEpoch: scope.serviceEpoch } });
      const finalScope = scopeFor(mode);
      const finalProposal = call('review', { id: proposalId });
      owned(finalScope, finalProposal);
      assertSource(mode, finalScope, finalProposal);
      sameRecord(record, finalScope, finalProposal);
      if (assess(finalScope, finalProposal).length) {
        fail('REVIEW_STALE', 'The proposal changed immediately before execution; review again');
      }
      const execution = call('execute', { id: proposal.id, revision: proposal.revision,
        contentHash: proposal.contentHash, idempotencyKey: key, approvalId });
      return { ok: true, data: { alreadyExecuted: false, execution,
        proposal: { ...summary(proposal), status: 'applied', executionId: execution.executionId } } };
    } catch (error) { return errorResult(error); }
  }
  function withdraw(input) {
    try {
      prune();
      exact(input, ['mode', 'proposalId', 'reviewId']);
      const mode = modeOf(input);
      const proposalId = identifier(input.proposalId, 'proposalId');
      const reviewId = identifier(input.reviewId, 'reviewId');
      let scope = scopeFor(mode);
      let proposal = call('review', { id: proposalId });
      owned(scope, proposal);
      assertSource(mode, scope, proposal);
      if (proposal.status !== 'approved') fail('CONFLICT', 'Only an unexecuted approval can be withdrawn');
      const record = reviewRecord(reviewId);
      try { sameRecord(record, scope, proposal); }
      catch (error) { reviews.delete(reviewId); throw error; }
      const choice = nativeConfirm({ type: 'warning', noLink: true, defaultId: 1, cancelId: 0,
        buttons: ['取消', '撤回批准'], title: '撤回已批准的时间提案',
        message: '撤回后该提案回到 pending；旧批准和旧审核都不能执行，模型可据反馈重新修订。',
        detail: `提案：${proposal.id}\n修订：r${proposal.revision}\n哈希：${proposal.contentHash}\n当前状态：approved\n本动作不会写入业务数据。` });
      if (choice !== 1) return { ok: false, error: { code: 'REVIEW_CANCELLED', message: '用户取消了撤回' } };
      scope = scopeFor(mode);
      proposal = call('review', { id: proposalId });
      owned(scope, proposal);
      assertSource(mode, scope, proposal);
      if (record.expiresAt < now()) { reviews.delete(reviewId); fail('REVIEW_STALE', 'The review expired during confirmation; review again'); }
      try { sameRecord(record, scope, proposal); }
      catch (error) { reviews.delete(reviewId); throw error; }
      if (proposal.status !== 'approved') fail('REVIEW_STALE', 'The approval changed before it could be withdrawn');
      reviews.delete(reviewId);
      const withdrawn = call('withdraw', { id: proposal.id, revision: proposal.revision, contentHash: proposal.contentHash });
      return { ok: true, data: { withdrawn, proposal: summary(call('review', { id: proposalId })) } };
    } catch (error) { return errorResult(error); }
  }
  function history(input) {
    try {
      prune();
      exact(input, ['mode']);
      const mode = modeOf(input);
      const scope = humanScope(mode);
      const currentRevision = call('read', { semesterId: scope.activeSemester })?.revision ?? null;
      const proposals = call('sessionProposals', { sessionId: scope.sessionId, semesterId: scope.activeSemester,
        statuses: [...STATUSES] }).filter(row => row.source && row.source.origin.mode === mode
          && row.source.last.mode === mode && row.source.origin.sessionId === scope.sessionId
          && row.source.origin.hostId === scope.hostId && row.source.last.hostId === scope.hostId)
        .slice(0, 20).map(row => {
        const entry = { id: row.id, revision: row.revision, contentHash: row.contentHash, status: row.status,
          baseRevision: row.baseRevision, executionId: row.executionId, changeCount: row.changeCount,
          preview: row.preview, stale: row.baseRevision !== currentRevision };
        if (row.executionId) {
          try {
            const execution = call('execution', { executionId: row.executionId });
            entry.execution = { id: execution.id, status: execution.status, result: execution.result,
              undoResult: execution.undoResult, error: execution.error, approval: execution.approval,
              recoveryRequired: execution.status === 'needs_recovery' };
            if (row.status !== 'undo_conflict' && execution.status === 'needs_recovery') entry.status = 'needs_recovery';
          } catch { entry.execution = null; }
        }
        return entry;
      });
      return { ok: true, data: { sessionId: scope.sessionId, semesterId: scope.activeSemester,
        revision: currentRevision, proposals } };
    } catch (error) { return errorResult(error); }
  }
  function undoPreview(input) {
    try {
      prune();
      exact(input, ['mode', 'executionId']);
      const mode = modeOf(input);
      const executionId = identifier(input.executionId, 'executionId');
      const scope = humanScope(mode);
      const execution = call('execution', { executionId });
      assertHumanExecution(mode, scope, execution);
      if (execution.status === 'undone') {
        return { ok: true, data: { undoId: null, alreadyUndone: true, preview: null,
          execution: { id: execution.id, status: execution.status }, scope: humanPublic(scope) } };
      }
      const preview = call('undoPreview', { executionId });
      const data = { undoId: null, alreadyUndone: false, preview, execution: { id: execution.id, status: execution.status },
        scope: humanPublic(scope) };
      if (!preview.undoable) return { ok: true, data };
      const undoId = nonce();
      undos.set(undoId, { mode, hostId: scope.hostId, sessionId: scope.sessionId,
        activeSemester: scope.activeSemester, executionId,
        previewDigest: digest({ executionId, revision: preview.revision,
          changes: preview.changes.map(change => ({ entityType: change.entityType, entityId: change.entityId,
            currentVersion: change.currentVersion, afterClock: change.afterClock, matches: change.matches })),
          files: (preview.files || []).map(file => ({ path: file.path, currentHash: file.currentHash,
            expectedHash: file.afterHash, state: file.state, matches: file.matches })) }),
        createdAt: now(), expiresAt: now() + ttlMs });
      data.undoId = undoId;
      return { ok: true, data };
    } catch (error) { return errorResult(error); }
  }
  function undo(input) {
    try {
      prune();
      exact(input, ['mode', 'executionId', 'undoId']);
      const mode = modeOf(input);
      const executionId = identifier(input.executionId, 'executionId');
      const undoId = identifier(input.undoId, 'undoId');
      const scope = humanScope(mode);
      const execution = call('execution', { executionId });
      assertHumanExecution(mode, scope, execution);
      const proposal = execution.proposal;
      if (execution.status === 'undone') {
        return { ok: true, data: { alreadyUndone: true, execution: { id: execution.id, status: execution.status },
          undoResult: execution.undoResult } };
      }
      const record = undos.get(undoId);
      if (!record || record.expiresAt < now()) fail('REVIEW_STALE', 'The undo preview expired; preview again');
      sameUndoRecord(record, scope, executionId);
      let preview = call('undoPreview', { executionId });
      if (!preview.undoable || !samePreview(record, executionId, preview)) {
        undos.delete(undoId);
        fail('REVIEW_STALE', 'The undo preview changed; preview again');
      }
      const choice = nativeConfirm({ type: 'warning', noLink: true, defaultId: 1, cancelId: 0,
        buttons: ['取消', '确认撤销'], title: '撤销时间执行批次',
        message: '只会按执行记录恢复受影响实体；若期间被编辑则拒绝覆盖并保留你的修改。',
        detail: `执行：${executionId}\n提案：${proposal.id}\n影响实体：${preview.changeCount} 个\n文件：${(preview.files || []).map(file => `${file.path} ${file.state} current ${file.currentHash?.slice(0, 20) || '—'} → before ${file.beforeHash?.slice(0, 20) || '—'}`).join('；') || '无'}\n当前业务版本：${preview.revision}\n撤销会保留审计，且不会删除之后无关的修改。` });
      if (choice !== 1) return { ok: false, error: { code: 'REVIEW_CANCELLED', message: '用户取消了撤销' } };
      if (record.expiresAt < now()) { undos.delete(undoId); fail('REVIEW_STALE', 'The undo preview expired during confirmation; preview again'); }
      const againScope = humanScope(mode);
      sameUndoRecord(record, againScope, executionId);
      preview = call('undoPreview', { executionId });
      if (!preview.undoable || !samePreview(record, executionId, preview)) {
        undos.delete(undoId);
        fail('REVIEW_STALE', 'The undo preview changed while awaiting confirmation; preview again');
      }
      undos.delete(undoId);
      const result = call('undo', { executionId });
      return { ok: true, data: { execution: result, proposal: { id: proposal.id,
        revision: proposal.revision, status: 'undone' } } };
    } catch (error) { return errorResult(error); }
  }
  function recoveryDigest(executionId, preview) {
    return digest({ executionId, direction: preview.direction, status: preview.status,
      files: (preview.files || []).map(file => ({ path: file.path, beforeHash: file.beforeHash,
        afterHash: file.afterHash, currentHash: file.currentHash, state: file.state })) });
  }
  function recoveryPreview(input) {
    try {
      prune();
      exact(input, ['mode', 'executionId']);
      const mode = modeOf(input);
      const executionId = identifier(input.executionId, 'executionId');
      const scope = humanScope(mode);
      const execution = call('execution', { executionId });
      assertHumanExecution(mode, scope, execution);
      const preview = call('recoveryPreview', { executionId });
      const recoveryId = nonce();
      recoveries.set(recoveryId, { mode, hostId: scope.hostId, sessionId: scope.sessionId,
        activeSemester: scope.activeSemester, executionId,
        previewDigest: recoveryDigest(executionId, preview), createdAt: now(), expiresAt: now() + ttlMs });
      return { ok: true, data: { recoveryId, preview, scope: humanPublic(scope),
        execution: { id: execution.id, status: execution.status } } };
    } catch (error) { return errorResult(error); }
  }
  function recover(input) {
    try {
      prune();
      exact(input, ['mode', 'executionId', 'recoveryId']);
      const mode = modeOf(input);
      const executionId = identifier(input.executionId, 'executionId');
      const recoveryId = identifier(input.recoveryId, 'recoveryId');
      const scope = humanScope(mode);
      const execution = call('execution', { executionId });
      assertHumanExecution(mode, scope, execution);
      const record = recoveries.get(recoveryId);
      if (!record || record.expiresAt < now()) fail('REVIEW_STALE', 'The recovery preview expired; preview again');
      sameRecoveryRecord(record, scope, executionId);
      let preview = call('recoveryPreview', { executionId });
      if (record.previewDigest !== recoveryDigest(executionId, preview)) {
        recoveries.delete(recoveryId);
        fail('REVIEW_STALE', 'The recovery preview changed; preview again');
      }
      const choice = nativeConfirm({ type: 'warning', noLink: true, defaultId: 1, cancelId: 0,
        buttons: ['取消', '确认恢复'], title: '恢复中断的文件执行',
        message: '只会按持久 journal 恢复该批次的文件/时间状态；后续外部编辑不会被覆盖。',
        detail: `执行：${executionId}\n提案：${execution.proposalId || '—'}\n文件：${(preview.files || []).map(file => `${file.path} ${file.state} before ${file.beforeHash?.slice(0, 16) || '—'} / after ${file.afterHash?.slice(0, 16) || '—'}`).join('；') || '无'}\n根 identity：${preview.roots?.root || '未提供'}\nprivateRoot identity：${preview.roots?.privateRoot || '未提供'}\n恢复会保留后续用户修改与审计，不会自动新建执行。` });
      if (choice !== 1) return { ok: false, error: { code: 'REVIEW_CANCELLED', message: '用户取消了恢复' } };
      if (record.expiresAt < now()) { recoveries.delete(recoveryId); fail('REVIEW_STALE', 'The recovery preview expired during confirmation; preview again'); }
      const againScope = humanScope(mode);
      sameRecoveryRecord(record, againScope, executionId);
      preview = call('recoveryPreview', { executionId });
      if (record.previewDigest !== recoveryDigest(executionId, preview)) {
        recoveries.delete(recoveryId);
        fail('REVIEW_STALE', 'The recovery preview changed while awaiting confirmation; preview again');
      }
      recoveries.delete(recoveryId);
      const result = call('recover', { executionId });
      return { ok: true, data: { execution: result,
        proposal: execution.proposalId ? { id: execution.proposalId, status: result.status } : null } };
    } catch (error) { return errorResult(error); }
  }
  function sameRecoveryRecord(record, scope, executionId) {
    if (record.mode !== scope.mode || record.hostId !== scope.hostId || record.sessionId !== scope.sessionId
      || record.activeSemester !== scope.activeSemester || record.executionId !== executionId) {
      fail('REVIEW_STALE', 'The Session, semester or view changed; preview recovery again');
    }
  }
  function humanPublic(scope) {
    return { mode: scope.mode, hostId: scope.hostId, sessionId: scope.sessionId,
      activeSemester: scope.activeSemester };
  }
  function sameUndoRecord(record, scope, executionId) {
    if (record.mode !== scope.mode || record.hostId !== scope.hostId || record.sessionId !== scope.sessionId
      || record.activeSemester !== scope.activeSemester || record.executionId !== executionId) {
      fail('REVIEW_STALE', 'The Session, semester or view changed; preview undo again');
    }
  }
  function samePreview(record, executionId, preview) {
    const previewDigest = digest({ executionId, revision: preview.revision,
      changes: preview.changes.map(change => ({ entityType: change.entityType, entityId: change.entityId,
        currentVersion: change.currentVersion, afterClock: change.afterClock, matches: change.matches })),
      files: (preview.files || []).map(file => ({ path: file.path, currentHash: file.currentHash,
        expectedHash: file.afterHash, state: file.state, matches: file.matches })) });
    return record.previewDigest === previewDigest;
  }
  function invalidate(mode) {
    for (const [key, record] of reviews) if (!mode || record.mode === mode) reviews.delete(key);
    for (const [key, record] of undos) if (!mode || record.mode === mode) undos.delete(key);
    for (const [key, record] of recoveries) if (!mode || record.mode === mode) recoveries.delete(key);
  }

  return Object.freeze({ review, execute, withdraw, history, undoPreview, undo, recoveryPreview, recover, invalidate });
}
module.exports = { createApprovalController, MAX_REVIEW_BYTES };