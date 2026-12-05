// Persistent workbench-owned conversation surface. Each mode (real-chat or
// synthetic-validation) is mounted once into its own view and hidden via the
// mode switch, so drafts, subscriptions and in-flight streams survive layout
// rendering. Connections are always explicit; status merely reads a snapshot.

import MarkdownIt from 'markdown-it';

// Model replies are rendered as Markdown. Raw HTML stays escaped, and links and
// images become inert text so a reply can never navigate the window or load remote content.
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true });
markdown.renderer.rules.link_open = () => '<span class="owned-link">';
markdown.renderer.rules.link_close = () => '</span>';
markdown.renderer.rules.image = (tokens, index) => `<span class="owned-resource">${markdown.utils.escapeHtml(tokens[index].content || tokens[index].attrGet('src') || '')}</span>`;
const renderMarkdown = text => markdown.render(String(text ?? ''));

export function mountOwnedAgent(panel, { real = false, changed = () => {} } = {}) {
  const api = (method, input) => real ? window.workbench.realAgent(method, input) : window.workbench.ownedAgent(method, input);
  const toolApi = (method, input) => window.workbench.businessTools(method, { ...input, mode: real ? 'real-chat' : 'synthetic-validation' });
  const label = real ? '模型' : '合成';
  const sessions = `
    <div class="owned-sessions" aria-label="${label}会话列表"></div>
    <label>新会话名称<input class="owned-session-title" aria-label="新会话名称" maxlength="80"></label>
    <button data-owned="createSession">新建会话</button>
    <p class="owned-session-hint">会话由工作台保存在本机。</p>
  `;
  const tools = `<section class="owned-authorization" aria-label="业务工具授权">
    <p class="owned-auth-status">业务工具：未授权，默认不能读取待办、课程、日程或笔记。</p>
    <button data-owned="authorizeTools">授权业务读取与提案</button>
    <button data-owned="revokeTools">撤销授权</button>
    <div class="owned-proposals"></div>
    <div class="owned-review" aria-live="polite"></div>
    <div class="owned-executions" aria-label="已执行时间批次"></div>
  </section><div class="owned-recovery" role="region" aria-label="会话恢复"></div>`;
  const transcript = `<div class="owned-history-tools">
    <button data-owned="loadEarlier" hidden>加载更早消息</button>
    <span class="owned-history-status" role="status"></span>
  </div>
  <div class="owned-history" aria-label="${real ? '模型' : '合成'}会话历史"></div>
  <${real ? 'div class="owned-output owned-md"' : 'pre class="owned-output"'} aria-label="${real ? '模型' : '合成'}输出"></${real ? 'div' : 'pre'}>`;
  const reconcile = '<button data-owned="reconcile">核对请求结果</button>';
  panel.innerHTML = `${real ? '' : `<aside class="session-sidebar"><h3>验证会话</h3>${sessions}</aside>`}
  <section class="agent-main">
    <div class="agent-tools">
      ${real ? '<label class="owned-model-picker">模型<select aria-label="当前模型" data-active-model></select></label>' : ''}
      <button class="primary" data-owned="connect" ${real ? 'aria-label="连接已配置模型"' : ''}>${real ? '连接' : '连接合成模型'}</button>
      <button class="ghost" data-owned="disconnect" ${real ? 'aria-label="断开模型"' : ''}>${real ? '断开' : '断开合成模型'}</button>
      ${real ? '<button type="button" class="ghost" data-owned="openSessions">会话</button><button type="button" class="ghost" data-owned="openTools">业务工具</button>' : reconcile}
    </div>
    ${real ? '<p class="owned-model-status" role="status"></p>' : '<p class="agent-description">本地合成模型，用于验证对话功能。</p>'}
    <div class="owned-context"><p role="status" class="owned-status"></p><p class="owned-session"></p></div>
    ${real ? `<div class="owned-transcript" tabindex="0" aria-label="对话记录"><p class="owned-empty">选择模型并连接后即可发送消息。</p>${transcript}</div>` : tools + transcript}
    <div class="agent-compose">
      <label>${real ? '' : '验证消息'}<textarea aria-label="${real ? '模型消息' : '验证消息'}" maxlength="16000" placeholder="${real ? '输入消息…' : '草稿按会话保留在当前窗口；切换模式或隐藏模块不会清空'}"></textarea></label>
      <div><button class="primary" data-owned="send">${real ? '发送消息' : '发送验证消息'}</button><button class="ghost" data-owned="cancel">取消生成</button></div>
    </div>
  </section>
  ${real ? `<dialog class="owned-session-dialog" aria-label="模型会话">
    <div class="agent-dialog-heading"><h3>模型会话</h3><button type="button" data-owned="closeSessions">关闭</button></div>
    ${sessions}
  </dialog>
  <dialog class="owned-tools-dialog" aria-label="业务工具与恢复">
    <div class="agent-dialog-heading"><h3>业务工具与恢复</h3><button type="button" data-owned="closeTools">关闭</button></div>
    <p role="status" class="owned-tools-status"></p>${reconcile}${tools}
  </dialog>` : ''}`;
  const q = selector => panel.querySelector(selector);
  const textarea = q('textarea');
  const scrollView = real ? q('.owned-transcript') : q('.owned-history');
  const nearEnd = () => scrollView.scrollHeight - scrollView.clientHeight - scrollView.scrollTop < 24;
  if (real) {
    let following = true;
    scrollView.addEventListener('scroll', () => { following = nearEnd(); });
    new ResizeObserver(() => {
      if (following) scrollView.scrollTop = scrollView.scrollHeight;
    }).observe(scrollView);
  }
  let state, business, busy = false, message = '', request, draftSession = 'unconnected', createIntent, scrollAnchor = null;
  // P5-03 human review state. Every field here is a main-process projection;
  // the renderer never sets approved/scope/path or a proposal hash itself.
  let review = null, undo = null, recovery = null, executions = [];
  const drafts = new Map();
  function render(next) {
    if (next) state = next;
    const selected = state?.selectedSessionId || 'unconnected';
    const sessionChanged = selected !== draftSession;
    // Per-Session drafts live only in this window. Loading a different
    // selection is the only reason to replace the textarea value. A draft
    // typed before the first connection follows into the first Session.
    if (sessionChanged) {
      const previous = draftSession;
      drafts.set(previous, textarea.value);
      const existing = drafts.get(selected);
      const carried = previous === 'unconnected' ? drafts.get(previous) : '';
      textarea.value = existing ?? carried ?? '';
      draftSession = selected;
      request = undefined;
      scrollAnchor = null;
    }
    const c = state?.conversation;
    q('.owned-status').textContent = message || `${real ? '所选模型' : '合成模型'} · ${state?.phase || 'disconnected'} · ${c?.run || 'idle'}${c?.error ? ' · ' + c.error : ''}`;
    q('.owned-session').textContent = real
      ? state?.sessionList?.find(item => item.id === state.selectedSessionId)?.title || ''
      : state?.selectedSessionId || state?.sessions?.[0] || '尚未连接合成会话';
    if (real) {
      q('.owned-tools-status').textContent = message;
      const pending = business?.proposals?.length || 0;
      q('[data-owned="openTools"]').textContent = state?.phase === 'recovery-required'
        ? '会话恢复' : pending ? `业务工具 (${pending})` : '业务工具';
    }
    const auth = q('.owned-auth-status');
    if (!auth) { /* older panel shape */ }
    else if (business?.granted) {
      auth.textContent = `业务工具：已授权 · 学期 ${business.semesterId?.slice(0,8) || '—'} · ${business.from || '—'} 至 ${business.to || '—'} · 笔记 ${business.noteCount || 0} 个。模型只能读取和创建未批准提案，不能批准/执行/撤销。`;
      q('[data-owned="authorizeTools"]').textContent = '重新授权当前范围';
    } else {
      auth.textContent = '业务工具：未授权，默认不能读取待办、课程、日程或笔记。';
      q('[data-owned="authorizeTools"]').textContent = '授权业务读取与提案';
    }
    q('[data-owned="authorizeTools"]').disabled = busy || state?.phase !== 'connected';
    q('[data-owned="revokeTools"]').disabled = busy || !business?.granted;
    const proposals = q('.owned-proposals'); proposals.replaceChildren();
    for (const proposal of business?.proposals || []) {
      const card = document.createElement('article'); card.className = 'owned-proposal';
      const title = document.createElement('strong'); title.textContent = `未批准提案 ${String(proposal.id).slice(0,8)} · rev ${proposal.revision}`;
      const summary = document.createElement('p'); summary.textContent = proposal.preview?.summary || '等待审核的提案预览';
      const stateLine = document.createElement('small');
      const stale = proposal.stale || proposal.baseRevisionStale || proposal.requiresRevalidation;
      stateLine.textContent = stale
        ? `基础数据已变化，需重新核对并修订。提案基线 rev ${proposal.baseRevision ?? '—'}，当前 rev ${proposal.currentRevision ?? '—'}；这不会让旧草案自动生效。`
        : '仅提案元数据；批准与执行必须在完整审核后由你确认，模型不能自行批准。';
      const reviewButton = document.createElement('button');
      reviewButton.textContent = '审核完整提案'; reviewButton.dataset.owned = 'reviewProposal'; reviewButton.dataset.id = proposal.id;
      reviewButton.disabled = busy;
      card.append(title, summary, stateLine, reviewButton); proposals.append(card);
    }
    if (business?.granted && !(business?.proposals || []).length) {
      const empty = document.createElement('p'); empty.className = 'owned-proposal-empty'; empty.textContent = '当前没有未批准提案。'; proposals.append(empty);
    }
    renderReview();
    renderExecutions();
    const recovery = q('.owned-recovery'); recovery.replaceChildren();
    const addRecovery = (tag, text, props = {}) => { const node = document.createElement(tag); node.textContent = text; Object.assign(node, props); recovery.append(node); return node; };
    const note = state?.recovery;
    const recoveryIssue = state?.phase === 'recovery-required' && (state?.error || note);
    if (state?.error === 'HOST_RECOVERY_REQUIRED' || recoveryIssue || note) {
      if (note?.repaired) addRecovery('p', `已按官方 AgentLoop 修复原始 Session 尾部：新增 ${note.repairedEvents ?? 0} 条关闭记录；未重发旧消息，模型/工具调用均为 0。`);
      else if (note) addRecovery('p', `已读取原始记录：${note.eventCount} 条；未闭合 ${note.unclosed ? '是' : '否'}；已闭合中断轮次 ${note.interruptedTurns}；待处理队列 ${note.pendingInbox}。`);
      else addRecovery('p', state?.error && state.error !== 'HOST_RECOVERY_REQUIRED'
        ? `检查未完成：${state.error}。原始记录仍保留；可重新只读检查，不会自动绕过损坏。`
        : '上次任务中断，已停止连接并保留记录。不会自动重发。可先只读检查原始尾部，再决定是否人工修复。');
      if (note?.preview) {
        const preview = addRecovery('pre', `原请求（预览）：\n${note.preview.request || '（未找到用户请求）'}\n\n部分输出（预览）：\n${note.preview.assistant || '（尚无部分输出）'}${note.preview.truncated ? '\n（预览有界截断；完整原记录仍保留）' : ''}`);
        preview.className = 'owned-recovery-preview';
      }
      if (!note) {
        const inspect = addRecovery('button', '检查中断记录', { disabled: busy });
        inspect.dataset.owned = 'inspectRecovery';
      } else if (note.pendingInbox > 0) {
        addRecovery('p', '存在未执行的排队消息，本版本保持发送屏障；不会清空队列或把它当作已恢复。');
      } else if (note.state === 'repair-available') {
        const repair = addRecovery('button', '人工修复并继续', { disabled: busy });
        repair.dataset.owned = 'repairRecovery';
      } else {
        addRecovery('p', note.interruptedTurns ? '该中断轮次在原始记录中已经闭合；不会再次追加关闭记录。' : '没有未闭合的中断尾部。');
        if (state?.phase === 'recovery-required') {
          const reconnect = addRecovery('button', '重新连接（不重复修复）', { disabled: busy });
          reconnect.dataset.owned = 'reconnectRecovery';
        }
      }
      if (note?.pendingJournal?.length) {
        addRecovery('p', `未知请求 ${note.pendingJournal.length} 个；结果仍保留为未知，旧请求 ID 不能重发。`);
        if (state?.conversation?.requestId && state.conversation.run !== 'abandoned') {
          const abandon = addRecovery('button', '放弃等待并继续', { disabled: busy });
          abandon.dataset.owned = 'abandon';
        }
      }
    }
    const sessions = q('.owned-sessions'); sessions.replaceChildren();
    for (const item of state?.sessionList || []) {
      const button = document.createElement('button'); button.textContent = item.title; button.dataset.ownedSession = item.id;
      button.setAttribute('aria-pressed', String(item.id === state.selectedSessionId)); button.disabled = busy || !state.canSelectSession;
      sessions.append(button);
    }
    q('[data-owned="createSession"]').disabled = busy || !state?.canSelectSession;
    const loadEarlier = q('[data-owned="loadEarlier"]');
    loadEarlier.hidden = !c?.historyHasMore && !c?.historyLoading;
    loadEarlier.disabled = busy || !c?.canLoadEarlier;
    loadEarlier.textContent = c?.historyLoading ? '正在加载更早消息…' : '加载更早消息';
    const historyNote = c?.historySkipped
      ? `已跳过 ${c.historySkipped} 个仅含工具或上下文记录的分页。`
      : c?.historyHasMore ? '' : (c?.messages?.length ? '已到最早记录。' : '');
    q('.owned-history-status').textContent = [historyNote,
      c?.historyTruncated ? '部分超长消息已截取显示，原记录保留；边界见该条消息。' : '']
      .filter(Boolean).join(' ');
    const history = q('.owned-history');
    const anchor = scrollAnchor && !c?.historyLoading ? { ...scrollAnchor } : null;
    const oldTop = scrollView.scrollTop;
    const atEnd = nearEnd();
    history.replaceChildren();
    for (const item of c?.messages || []) {
      const article = document.createElement('article'), role = document.createElement('strong');
      role.className = 'owned-role';
      let body;
      if (real && item.role !== 'user') { body = document.createElement('div'); body.className = 'owned-md'; body.innerHTML = renderMarkdown(item.text); }
      else { body = document.createElement('pre'); body.textContent = item.text; }
      role.textContent = item.role === 'user' ? '你' : real ? '模型' : '合成模型';
      article.dataset.role = item.role;
      article.dataset.seq = item.seq; if (item.truncated) article.dataset.truncated = 'true';
      article.append(role, body);
      if (item.truncated) {
        const boundary = document.createElement('small');
        boundary.textContent = `原记录 ${item.originalLength} 字符；显示开头 ${item.shownStart} 字符与末尾 ${item.shownEnd} 字符。`;
        article.append(boundary);
      }
      history.append(article);
    }
    const output = q('.owned-output');
    const liveText = c?.liveText || c?.lastMessage?.text || '';
    if (real) output.innerHTML = renderMarkdown(liveText); else output.textContent = liveText;
    if (real) {
      const last = c?.messages?.at(-1);
      // The live card only exists while text is still streaming; once the reply is in the history it must not repeat it.
      output.hidden = !liveText || (last?.role === 'assistant' && last.text === liveText);
      q('.owned-empty').hidden = !!c?.messages?.length || !output.hidden;
    }
    if (anchor) scrollView.scrollTop = anchor.top + scrollView.scrollHeight - anchor.height;
    else if (real) scrollView.scrollTop = atEnd || sessionChanged ? scrollView.scrollHeight : oldTop;
    q('[data-owned="connect"]').disabled = busy || state?.phase !== 'disconnected';
    q('[data-owned="disconnect"]').disabled = busy || !state || state.phase === 'disconnected';
    q('[data-owned="send"]').disabled = busy || !c?.canSend;
    q('[data-owned="cancel"]').disabled = !c?.canCancel;
    q('[data-owned="reconcile"]').disabled = busy || !c?.requestId || c.status !== 'ready';
    try { changed(state); } catch {}
  }
  function renderReview() {
    const box = q('.owned-review'); box.replaceChildren();
    if (!review || !business?.granted) return;
    const proposal = review.proposal;
    const card = document.createElement('article'); card.className = 'owned-review-card';
    const heading = document.createElement('h4');
    heading.textContent = `完整提案审核 · ${String(proposal.id).slice(0, 8)} · r${proposal.revision}`;
    const meta = document.createElement('p'); meta.className = 'owned-review-meta';
    meta.textContent = `状态 ${proposal.status} · 审核版本 ${review.reviewVersion} · 完整 canonical 哈希 ${proposal.contentHash}`;
    const scope = document.createElement('p'); scope.className = 'owned-review-meta';
    scope.textContent = `Session ${review.scope.sessionId} · 学期 ${review.scope.semesterId} · 授权代次 ${review.scope.generation}`
      + ` · 服务 epoch ${review.scope.serviceEpoch} · 模型 scope ${String(review.scope.modelScope || '').slice(0, 12)}…`
      + ` · 业务 rev ${review.scope.businessRevision} · 提案基线 ${proposal.baseRevision} / 当前 ${proposal.currentRevision}`
      + ` · 笔记根 ${review.scope.noteRoot || '无'} · 目标 ${(review.scope.notePaths || []).join('、') || '无'}`
      + ` · noteScopeDigest ${String(review.scope.noteScopeDigest || '').slice(0, 24)}…`;
    card.append(heading, meta, scope);
    if (review.issues?.length) {
      const issues = document.createElement('ul'); issues.className = 'owned-review-issues';
      for (const issue of review.issues) {
        const item = document.createElement('li'); item.textContent = `${issue.code}：${issue.message}`; issues.append(item);
      }
      card.append(issues);
    }
    const unknown = document.createElement('p'); unknown.className = 'owned-review-meta';
    unknown.textContent = `未知耗时 ${(proposal.unknownDurations || []).length} 项；不会自动填入默认耗时。`;
    card.append(unknown);
    const changes = document.createElement('ol'); changes.className = 'owned-review-changes';
    for (const change of proposal.changes || []) {
      const item = document.createElement('li'); item.className = 'owned-review-change';
      const head = document.createElement('strong');
      head.textContent = `${change.entityType} ${change.op} ${change.entityId || ''} · 基线 v${change.baseVersion ?? '—'}`
        + ` · 当前 v${change.currentVersion ?? '—'}${change.matchesBase ? '' : ' · 已变化'}`;
      const before = document.createElement('pre'); before.textContent = `before: ${JSON.stringify(change.before, null, 2)}`;
      const after = document.createElement('pre'); after.textContent = `after: ${JSON.stringify(change.after, null, 2)}`;
      const duration = document.createElement('small');
      duration.textContent = change.duration?.known === false
        ? `耗时未知（estimatedMinutes=${change.duration.estimatedMinutes ?? 'null'}）`
        : change.duration?.kind === 'estimated' ? `预计 ${change.duration.estimatedMinutes} 分钟`
          : `时段 ${change.duration?.start || '—'}–${change.duration?.end || '—'}（${change.duration?.minutes ?? '—'} 分钟）`;
      item.append(head, before, after, duration); changes.append(item);
    }
    card.append(changes);
    if (proposal.files?.length) {
      const filesHeading = document.createElement('h4'); filesHeading.textContent = '笔记文件变更';
      const files = document.createElement('ol'); files.className = 'owned-review-files';
      for (const file of proposal.files) {
        const item = document.createElement('li'); item.className = 'owned-review-file';
        const head = document.createElement('strong');
        head.textContent = `${file.path} · ${file.op} · ${file.encoding || '—'}/${file.newline || '—'}`
          + ` · BOM ${file.preview?.bom ? '是' : '否'}`
          + `${file.preview?.leadingBomCharacter ? ' / 正文首 U+FEFF 须人工确认' : ''}`
          + ` · ${file.beforeBytes ?? '—'}→${file.afterBytes ?? '—'} bytes · ${file.state || 'unknown'}`;
        const hashes = document.createElement('small');
        hashes.textContent = `base ${file.baseHash || '—'} → after ${file.afterHash || '—'} · current ${file.currentHash || '—'}`;
        const before = document.createElement('pre');
        before.textContent = `before:\n${file.preview?.before ?? '（不存在/未读取）'}`;
        const after = document.createElement('pre');
        after.textContent = `after:\n${file.preview?.after ?? '（删除/未读取）'}`;
        item.append(head, hashes, before, after); files.append(item);
      }
      card.append(filesHeading, files);
    }
    const actions = document.createElement('div'); actions.className = 'owned-review-actions';
    if (review.reviewable && review.reviewId) {
      const approve = document.createElement('button');
      approve.textContent = '批准并执行'; approve.dataset.owned = 'approveExecute'; approve.dataset.id = proposal.id;
      approve.disabled = busy; actions.append(approve);
    }
    if (proposal.status === 'approved' && review.reviewId) {
      const withdraw = document.createElement('button');
      withdraw.textContent = '撤回批准'; withdraw.dataset.owned = 'withdrawApproval'; withdraw.dataset.id = proposal.id;
      withdraw.disabled = busy; actions.append(withdraw);
    }
    if (!review.reviewable && proposal.status !== 'approved') {
      const blocked = document.createElement('p'); blocked.className = 'owned-review-blocked';
      blocked.textContent = '当前不能执行：需按反馈修订提案，或重新授权/切换回原学期后重新审核。';
      actions.append(blocked);
    }
    const close = document.createElement('button'); close.textContent = '关闭审核';
    close.dataset.owned = 'closeReview'; close.disabled = busy; actions.append(close);
    card.append(actions); box.append(card);
  }
  function renderExecutions() {
    const box = q('.owned-executions'); box.replaceChildren();
    // Human history/undo follows the current connected Session and active
    // semester, not the model grant. Review/approve remain grant-gated.
    if (state?.phase !== 'connected' || !state?.selectedSessionId) return;
    const approved = executions.filter(item => item.status === 'approved' && !item.executionId);
    if (approved.length) {
      const heading = document.createElement('h4'); heading.textContent = '已批准待执行（仅当前 Session 与学期）';
      box.append(heading);
      for (const item of approved) {
        const card = document.createElement('article'); card.className = 'owned-execution owned-approved';
        const title = document.createElement('strong');
        title.textContent = `提案 ${String(item.id).slice(0, 8)} · r${item.revision} · 已批准待执行`;
        const meta = document.createElement('small');
        meta.textContent = `变更 ${item.changeCount} 项${item.stale ? ' · 基线已变化，审核时会显示冲突或陈旧状态' : ''}`;
        const action = document.createElement('button');
        action.textContent = '审核/撤回'; action.title = '打开完整审核后可撤回该批准';
        action.dataset.owned = 'reviewProposal'; action.dataset.id = item.id;
        action.disabled = busy || !business?.granted;
        card.append(title, meta, action);
        if (!business?.granted) {
          const hint = document.createElement('small'); hint.textContent = '需重新授权后才能审核/撤回。';
          card.append(hint);
        }
        box.append(card);
      }
    }
    const executed = executions.filter(item => item.execution && ['applied', 'undone', 'undo_conflict', 'needs_recovery'].includes(item.status));
    if (executed.length) {
      const heading = document.createElement('h4'); heading.textContent = '已执行时间批次（仅当前 Session 与学期）';
      box.append(heading);
      for (const item of executed) {
        const card = document.createElement('article'); card.className = 'owned-execution';
        const title = document.createElement('strong');
        title.textContent = `批次 ${String(item.id).slice(0, 8)} · r${item.revision} · ${item.status}`;
        const meta = document.createElement('small');
        meta.textContent = `执行 ${String(item.execution.id).slice(0, 8)} · ${item.execution.status} · 变更 ${item.changeCount} 项`;
        card.append(title, meta);
        if (item.execution.status === 'applied' || item.execution.status === 'undone') {
          const check = document.createElement('button');
          check.textContent = '核对结果'; check.dataset.owned = 'checkReceipt'; check.dataset.id = item.id;
          check.disabled = busy; card.append(check);
        }
        if (item.execution.status === 'applied') {
          const preview = document.createElement('button');
          preview.textContent = '预览撤销'; preview.dataset.owned = 'undoPreview'; preview.dataset.id = item.execution.id;
          preview.disabled = busy; card.append(preview);
        } else if (item.execution.status === 'needs_recovery') {
          const preview = document.createElement('button');
          preview.textContent = '预览恢复'; preview.dataset.owned = 'recoveryPreview'; preview.dataset.id = item.execution.id;
          preview.disabled = busy; card.append(preview);
        }
        box.append(card);
      }
    }
    if (recovery) {
      const rp = document.createElement('article'); rp.className = 'owned-undo';
      const rtitle = document.createElement('h4');
      rtitle.textContent = `恢复预览 · ${recovery.preview?.files?.length ?? 0} 个文件`;
      const rstate = document.createElement('p');
      rstate.textContent = `执行 ${String(recovery.execution?.id || '').slice(0, 8)} · ${recovery.preview?.status || 'needs_recovery'}；只按 journal 恢复，不覆盖后续外部编辑。`;
      rp.append(rtitle, rstate);
      const rlist = document.createElement('ul'); rlist.className = 'owned-undo-files';
      for (const file of recovery.preview?.files || []) {
        const item = document.createElement('li');
        item.textContent = `${file.path} · ${file.state} · before ${file.beforeHash || '—'} / after ${file.afterHash || '—'}`;
        rlist.append(item);
      }
      rp.append(rlist);
      const ractions = document.createElement('div'); ractions.className = 'owned-review-actions';
      if (recovery.recoveryId) {
        const confirm = document.createElement('button');
        confirm.textContent = '确认恢复'; confirm.dataset.owned = 'recoverConfirm'; confirm.disabled = busy;
        ractions.append(confirm);
      }
      const close = document.createElement('button');
      close.textContent = '关闭恢复预览'; close.dataset.owned = 'closeRecovery'; close.disabled = busy;
      ractions.append(close); rp.append(ractions); box.append(rp);
    }
    if (!undo) return;
    const panel = document.createElement('article'); panel.className = 'owned-undo';
    const title = document.createElement('h4');
    title.textContent = `撤销预览 · ${undo.preview?.changeCount ?? 0} 项受影响实体`;
    panel.append(title);
    const conflicts = undo.preview?.conflicts || [];
    const status = document.createElement('p');
    status.textContent = undo.alreadyUndone ? '该批次已经撤销。'
      : conflicts.length ? `发现 ${conflicts.length} 个后续编辑冲突；撤销将拒绝覆盖并保留你的修改。`
        : '撤销只恢复该执行批次影响的实体，并保留审计和之后无关的修改。';
    panel.append(status);
    const list = document.createElement('ol'); list.className = 'owned-undo-changes';
    for (const change of undo.preview?.changes || []) {
      const item = document.createElement('li');
      item.textContent = `${change.entityType} ${change.op} ${change.entityId} · ${change.matches ? '可恢复' : '已被后续编辑'}`;
      list.append(item);
    }
    panel.append(list);
    if (undo.preview?.files?.length) {
      const fileList = document.createElement('ul'); fileList.className = 'owned-undo-files';
      for (const file of undo.preview.files) {
        const item = document.createElement('li');
        item.textContent = `${file.path} · ${file.state} · ${file.currentHash || '—'}`;
        fileList.append(item);
      }
      panel.append(fileList);
    }
    const actions = document.createElement('div'); actions.className = 'owned-review-actions';
    if (undo.undoId) {
      const confirm = document.createElement('button');
      confirm.textContent = '确认撤销'; confirm.dataset.owned = 'undoConfirm'; confirm.dataset.id = undo.execution?.id || '';
      confirm.disabled = busy; actions.append(confirm);
    }
    const close = document.createElement('button'); close.textContent = '关闭预览';
    close.dataset.owned = 'closeUndo'; close.disabled = busy; actions.append(close);
    panel.append(actions); box.append(panel);
  }
  async function refreshBusiness() {
    if (!window.workbench?.businessTools) return;
    const result = await toolApi('status');
    if (result?.ok) business = result.data;
    if (business?.granted) {
      const list = await toolApi('proposals');
      if (list?.ok) business = { ...business, proposals: list.data.proposals || [] };
    } else {
      business = { ...business, proposals: [] };
      review = null;
    }
    if (state?.phase === 'connected' && state?.selectedSessionId) {
      const historyResult = await toolApi('history');
      executions = historyResult?.ok ? historyResult.data.proposals || [] : [];
    } else {
      executions = [];
      undo = null;
    }
    if (state) render();
  }
  async function reviewProposal(proposalId) {
    busy = true; message = ''; render();
    try {
      const result = await toolApi('review', { proposalId });
      if (!result?.ok) { message = `完整审核未完成：${result?.error?.code || 'ERROR'}。`; review = null; }
      else review = result.data;
    } catch { message = '审核服务不可用。'; }
    finally { busy = false; render(); }
  }
  async function executeReviewed() {
    if (!review?.reviewId) return;
    const proposalId = review.proposal.id;
    busy = true; message = ''; render();
    try {
      const result = await toolApi('execute', { proposalId, reviewId: review.reviewId });
      if (!result?.ok) {
        message = `批准执行未完成：${result?.error?.code || 'ERROR'}。${result?.error?.message || ''}`;
        if (['REVIEW_STALE', 'REVIEW_CANCELLED', 'AUTHORIZATION_STALE', 'STALE_VERSION'].includes(result?.error?.code)) review = null;
      } else {
        message = result.data.alreadyExecuted ? '该批次已在持久执行记录中完成；未重复写入。' : '已执行，时间视图正在刷新。';
        review = null; undo = null;
      }
      await refreshBusiness();
    } catch { message = '批准执行服务不可用。'; }
    finally { busy = false; render(); }
  }
  async function withdrawReviewed() {
    if (!review?.reviewId) return;
    const proposalId = review.proposal.id;
    busy = true; message = ''; render();
    try {
      const result = await toolApi('withdraw', { proposalId, reviewId: review.reviewId });
      if (!result?.ok) { message = `撤回未完成：${result?.error?.code || 'ERROR'}。`; if (result?.error?.code === 'REVIEW_STALE') review = null; }
      else { message = '已撤回批准；提案已回到 pending，模型可按反馈修订。'; review = null; }
      await refreshBusiness();
    } catch { message = '撤回服务不可用。'; }
    finally { busy = false; render(); }
  }
  async function previewUndo(executionId) {
    busy = true; message = ''; render();
    try {
      const result = await toolApi('undoPreview', { executionId });
      if (!result?.ok) message = `撤销预览未完成：${result?.error?.code || 'ERROR'}。`;
      else undo = { ...result.data, execution: { id: executionId } };
    } catch { message = '撤销预览服务不可用。'; }
    finally { busy = false; render(); }
  }
  async function confirmUndo() {
    if (!undo?.undoId) return;
    const executionId = undo.execution.id;
    busy = true; message = ''; render();
    try {
      const result = await toolApi('undo', { executionId, undoId: undo.undoId });
      if (!result?.ok) { message = `撤销未完成：${result?.error?.code || 'ERROR'}。${result?.error?.message || ''}`; undo = null; }
      else { message = '已按执行记录撤销；受影响的日历与待办正在刷新。'; undo = null; }
      await refreshBusiness();
    } catch { message = '撤销服务不可用。'; }
    finally { busy = false; render(); }
  }
  async function checkReceipt(proposalId) {
    busy = true; message = ''; render();
    try {
      const result = await toolApi('execute', { proposalId });
      if (!result?.ok) message = `结果核对未完成：${result?.error?.code || 'ERROR'}。`;
      else message = result.data.alreadyUndone ? '持久记录显示该批次已撤销；未重新执行。' : '持久记录显示该批次已完成；未重复写入。';
      await refreshBusiness();
    } catch { message = '结果核对服务不可用。'; }
    finally { busy = false; render(); }
  }
  async function previewRecovery(executionId) {
    busy = true; message = ''; render();
    try {
      const result = await toolApi('recoveryPreview', { executionId });
      if (!result?.ok) message = `恢复预览未完成：${result?.error?.code || 'ERROR'}。`;
      else recovery = { ...result.data, execution: { id: executionId, ...result.data.execution } };
    } catch { message = '恢复预览服务不可用。'; }
    finally { busy = false; render(); }
  }
  async function confirmRecovery() {
    if (!recovery?.recoveryId) return;
    const executionId = recovery.execution.id;
    busy = true; message = ''; render();
    try {
      const result = await toolApi('recover', { executionId, recoveryId: recovery.recoveryId });
      if (!result?.ok) { message = `恢复未完成：${result?.error?.code || 'ERROR'}。${result?.error?.message || ''}`; recovery = null; }
      else { message = '已按持久 journal 恢复；文件/时间视图正在刷新。'; recovery = null; }
      await refreshBusiness();
    } catch { message = '恢复服务不可用。'; }
    finally { busy = false; render(); }
  }
  async function call(method, input = {}, options = {}) {
    if (method === 'authorizeTools' || method === 'revokeTools') {
      busy = true; message = ''; render();
      try {
        const result = await toolApi(method === 'authorizeTools' ? 'authorize' : 'revoke');
        if (!result.ok) message = `授权操作未完成：${result.error.code}。`;
        else { business = result.data.grant || business; await refreshBusiness(); }
      } catch { message = '业务授权服务不可用。'; }
      finally { busy = false; render(); }
      return;
    }
    if (options.preserveScroll) {
      scrollAnchor = { top: scrollView.scrollTop, height: scrollView.scrollHeight };
    }
    busy = true; message = ''; render();
    try {
      const result = await api(method, input);
      if (!result.ok) message = `操作未完成：${result.error.code}。草稿仍保留。`;
      render(result.data);
      if (result.ok && ['connect', 'disconnect', 'selectSession'].includes(method)) await refreshBusiness();
      return result;
    } catch { message = `${real ? '模型' : '验证'}服务不可用，草稿仍保留。`; }
    finally { busy = false; render(); if (options.preserveScroll) scrollAnchor = null; }
  }
  panel.addEventListener('click', event => {
    const session = event.target.closest('[data-owned-session]')?.dataset.ownedSession;
    if (session) {
      void call('selectSession', { sessionId: session }).then(result => {
        if (real && result?.ok) q('.owned-session-dialog').close();
      });
      return;
    }
    const action = event.target.closest('[data-owned]')?.dataset.owned;
    if (action === 'openSessions') q('.owned-session-dialog').showModal();
    else if (action === 'closeSessions') q('.owned-session-dialog').close();
    else if (action === 'openTools') q('.owned-tools-dialog').showModal();
    else if (action === 'closeTools') q('.owned-tools-dialog').close();
    else if (action === 'connect') void call('connect', { mode: real ? 'real-chat' : 'synthetic-validation' });
    else if (action === 'send') {
      const text = textarea.value;
      // Reuse the same intent while a result is unknown; never auto-resend.
      if (!request || request.text !== text || state?.conversation?.canSend) request = { requestId: crypto.randomUUID(), text };
      void call('send', request);
    } else if (action === 'createSession') {
      const title = q('.owned-session-title').value;
      if (!createIntent || createIntent.title !== title) createIntent = { requestId: crypto.randomUUID(), title };
      void call('createSession', createIntent).then(result => {
        if (!result?.ok) return;
        q('.owned-session-title').value = '';
        createIntent = undefined;
        if (real) q('.owned-session-dialog').close();
      });
    } else if (action === 'loadEarlier') void call('loadEarlier', {}, { preserveScroll: true });
    else if (action === 'inspectRecovery') void call('inspectRecovery');
    else if (action === 'repairRecovery') void call('repairRecovery');
    else if (action === 'reconnectRecovery') void call('connect', { mode: real ? 'real-chat' : 'synthetic-validation' });
    else if (action === 'abandon' && state?.conversation?.requestId) void call('abandon');
    else if (action === 'authorizeTools') void call('authorizeTools');
    else if (action === 'revokeTools') void call('revokeTools');
    else if (action === 'reviewProposal') void reviewProposal(event.target.closest('[data-id]')?.dataset.id);
    else if (action === 'approveExecute') void executeReviewed();
    else if (action === 'withdrawApproval') void withdrawReviewed();
    else if (action === 'closeReview') { review = null; render(); }
    else if (action === 'undoPreview') void previewUndo(event.target.closest('[data-id]')?.dataset.id);
    else if (action === 'undoConfirm') void confirmUndo();
    else if (action === 'closeUndo') { undo = null; render(); }
    else if (action === 'checkReceipt') void checkReceipt(event.target.closest('[data-id]')?.dataset.id);
    else if (action === 'recoveryPreview') void previewRecovery(event.target.closest('[data-id]')?.dataset.id);
    else if (action === 'recoverConfirm') void confirmRecovery();
    else if (action === 'closeRecovery') { recovery = null; render(); }
    else if (['disconnect', 'cancel', 'reconcile'].includes(action)) void call(action);
  });
  (real ? window.workbench?.onRealAgentChanged : window.workbench?.onOwnedAgentChanged)?.(next => render(next));
  window.workbench?.onBusinessToolsChanged?.(() => { void refreshBusiness(); });
  window.workbench?.onTimeChanged?.(() => { if (state?.phase === 'connected') void refreshBusiness(); });
  window.workbench?.onNotesChanged?.(() => { if (state?.phase === 'connected') void refreshBusiness(); });
  render();
  if (real ? window.workbench?.realAgent : window.workbench?.ownedAgent) void call('status');
  void refreshBusiness();
}
