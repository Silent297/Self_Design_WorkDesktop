// Persistent workbench-owned conversation surface. Each mode (real-chat or
// synthetic-validation) is mounted once into its own view and hidden via the
// mode switch, so drafts, subscriptions and in-flight streams survive layout
// rendering. Connections are always explicit; status merely reads a snapshot.
export function mountOwnedAgent(panel, { real = false, changed = () => {} } = {}) {
  const api = (method, input) => real ? window.workbench.realAgent(method, input) : window.workbench.ownedAgent(method, input);
  const toolApi = (method, input) => window.workbench.businessTools(method, { ...input, mode: real ? 'real-chat' : 'synthetic-validation' });
  const label = real ? '模型' : '合成';
  panel.innerHTML = `<aside class="session-sidebar">
    <h3>${real ? '模型会话' : '验证会话'}</h3>
    <div class="owned-sessions" aria-label="${label}会话列表"></div>
    <label>新会话名称<input class="owned-session-title" aria-label="新会话名称" maxlength="80"></label>
    <button data-owned="createSession">新建会话</button>
    <p class="owned-session-hint">工作台自有会话，独立于外部 DSH；不会恢复或续聊原 DSH 会话。</p>
  </aside>
  <section class="agent-main">
    <div class="agent-tools">
      <button data-owned="connect">${real ? '连接已配置模型' : '连接合成模型'}</button>
      <button data-owned="disconnect">${real ? '断开模型' : '断开合成模型'}</button>
      <button data-owned="reconcile">核对请求结果</button>
    </div>
    <p class="agent-description">${real
      ? '先在模型配置中填写 HTTPS 接口和密钥。发送会把本会话上下文传给所选接口，可能产生费用；普通工具全部禁用。'
      : '本地合成模型，用于验证对话功能；不会调用真实模型或读取原 DSH 会话。'}</p>
    <p role="status" class="owned-status"></p>
    <section class="owned-authorization" aria-label="业务工具授权">
      <p class="owned-auth-status">业务工具：未授权，默认不能读取待办、课程、日程或笔记。</p>
      <button data-owned="authorizeTools">授权业务读取与提案</button>
      <button data-owned="revokeTools">撤销授权</button>
      <div class="owned-proposals"></div>
    </section>
    <div class="owned-recovery" role="region" aria-label="会话恢复"></div>
    <p class="owned-session"></p>
    <div class="owned-history-tools">
      <button data-owned="loadEarlier" hidden>加载更早消息</button>
      <span class="owned-history-status" role="status"></span>
    </div>
    <div class="owned-history" aria-label="${real ? '模型' : '合成'}会话历史"></div>
    <pre class="owned-output" aria-label="${real ? '模型' : '合成'}输出"></pre>
    <div class="agent-compose">
      <label>${real ? '消息' : '验证消息'}<textarea aria-label="${real ? '模型消息' : '验证消息'}" maxlength="16000" placeholder="草稿按会话保留在当前窗口；切换模式或隐藏模块不会清空"></textarea></label>
      <div><button data-owned="send">${real ? '发送消息' : '发送验证消息'}</button><button data-owned="cancel">取消生成</button></div>
    </div>
  </section>`;
  const q = selector => panel.querySelector(selector);
  const textarea = q('textarea');
  let state, business, busy = false, message = '', request, draftSession = 'unconnected', createIntent, scrollAnchor = null;
  const drafts = new Map();
  function render(next) {
    if (next) state = next;
    const selected = state?.selectedSessionId || 'unconnected';
    // Per-Session drafts live only in this window. Loading a different
    // selection is the only reason to replace the textarea value. A draft
    // typed before the first connection follows into the first Session.
    if (selected !== draftSession) {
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
    q('.owned-session').textContent = state?.selectedSessionId || state?.sessions?.[0] || (real ? '尚未连接模型会话' : '尚未连接合成会话');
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
        ? `基础数据已变化，需重新核对并修订。提案基线 rev ${proposal.baseRevision ?? '—'}，当前 rev ${proposal.currentRevision ?? '—'}；这不会让旧草案自动生效。仅提案元数据，批准、执行与撤销在后续阶段提供。`
        : '仅提案元数据；不会写入业务数据或笔记正文。批准、执行与撤销在后续阶段提供。';
      card.append(title, summary, stateLine); proposals.append(card);
    }
    if (business?.granted && !(business?.proposals || []).length) {
      const empty = document.createElement('p'); empty.className = 'owned-proposal-empty'; empty.textContent = '当前没有未批准提案。'; proposals.append(empty);
    }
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
    history.replaceChildren();
    for (const item of c?.messages || []) {
      const article = document.createElement('article'), role = document.createElement('strong'), body = document.createElement('pre');
      role.textContent = item.role === 'user' ? '你' : real ? '模型' : '合成模型'; body.textContent = item.text;
      article.dataset.seq = item.seq; if (item.truncated) article.dataset.truncated = 'true';
      article.append(role, body);
      if (item.truncated) {
        const boundary = document.createElement('small');
        boundary.textContent = `原记录 ${item.originalLength} 字符；显示开头 ${item.shownStart} 字符与末尾 ${item.shownEnd} 字符。`;
        article.append(boundary);
      }
      history.append(article);
    }
    if (anchor) history.scrollTop = anchor.top + history.scrollHeight - anchor.height;
    q('.owned-output').textContent = c?.liveText || c?.lastMessage?.text || '';
    q('[data-owned="connect"]').disabled = busy || state?.phase !== 'disconnected';
    q('[data-owned="disconnect"]').disabled = busy || !state || state.phase === 'disconnected';
    q('[data-owned="send"]').disabled = busy || !c?.canSend;
    q('[data-owned="cancel"]').disabled = !c?.canCancel;
    q('[data-owned="reconcile"]').disabled = busy || !c?.requestId || c.status !== 'ready';
    try { changed(state); } catch {}
  }
  async function refreshBusiness() {
    if (!window.workbench?.businessTools) return;
    const result = await toolApi('status');
    if (result?.ok) business = result.data;
    if (business?.granted) { const list = await toolApi('proposals'); if (list?.ok) business = { ...business, proposals: list.data.proposals || [] }; }
    if (state) render();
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
      const history = q('.owned-history');
      scrollAnchor = { top: history.scrollTop, height: history.scrollHeight };
    }
    busy = true; message = ''; render();
    try {
      const result = await api(method, input);
      if (!result.ok) message = `操作未完成：${result.error.code}。草稿仍保留。`;
      render(result.data);
      return result;
    } catch { message = `${real ? '模型' : '验证'}服务不可用，草稿仍保留。`; }
    finally { busy = false; render(); if (options.preserveScroll) scrollAnchor = null; }
  }
  panel.addEventListener('click', event => {
    const session = event.target.closest('[data-owned-session]')?.dataset.ownedSession;
    if (session) { void call('selectSession', { sessionId: session }); return; }
    const action = event.target.closest('[data-owned]')?.dataset.owned;
    if (action === 'connect') void call('connect', { mode: real ? 'real-chat' : 'synthetic-validation' });
    else if (action === 'send') {
      const text = textarea.value;
      // Reuse the same intent while a result is unknown; never auto-resend.
      if (!request || request.text !== text || state?.conversation?.canSend) request = { requestId: crypto.randomUUID(), text };
      void call('send', request);
    } else if (action === 'createSession') {
      const title = q('.owned-session-title').value;
      if (!createIntent || createIntent.title !== title) createIntent = { requestId: crypto.randomUUID(), title };
      void call('createSession', createIntent).then(result => { if (result?.ok) { q('.owned-session-title').value = ''; createIntent = undefined; } });
    } else if (action === 'loadEarlier') void call('loadEarlier', {}, { preserveScroll: true });
    else if (action === 'inspectRecovery') void call('inspectRecovery');
    else if (action === 'repairRecovery') void call('repairRecovery');
    else if (action === 'reconnectRecovery') void call('connect', { mode: real ? 'real-chat' : 'synthetic-validation' });
    else if (action === 'abandon' && state?.conversation?.requestId) void call('abandon');
    else if (action === 'authorizeTools') void call('authorizeTools');
    else if (action === 'revokeTools') void call('revokeTools');
    else if (['disconnect', 'cancel', 'reconcile'].includes(action)) void call(action);
  });
  (real ? window.workbench?.onRealAgentChanged : window.workbench?.onOwnedAgentChanged)?.(next => render(next));
  window.workbench?.onBusinessToolsChanged?.(() => { void refreshBusiness(); });
  window.workbench?.onTimeChanged?.(() => { if (business?.granted) void refreshBusiness(); });
  render();
  if (real ? window.workbench?.realAgent : window.workbench?.ownedAgent) void call('status');
  void refreshBusiness();
}
