// Persistent workbench-owned conversation surface. Each mode (real-chat or
// synthetic-validation) is mounted once into its own view and hidden via the
// mode switch, so drafts, subscriptions and in-flight streams survive layout
// rendering. Connections are always explicit; status merely reads a snapshot.
export function mountOwnedAgent(panel, { real = false, changed = () => {} } = {}) {
  const api = (method, input) => real ? window.workbench.realAgent(method, input) : window.workbench.ownedAgent(method, input);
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
    <p class="owned-recovery"></p>
    <p class="owned-session"></p>
    <div class="owned-history" aria-label="${real ? '模型' : '合成'}会话近期历史"></div>
    <pre class="owned-output" aria-label="${real ? '模型' : '合成'}输出"></pre>
    <div class="agent-compose">
      <label>${real ? '消息' : '验证消息'}<textarea aria-label="${real ? '模型消息' : '验证消息'}" maxlength="16000" placeholder="草稿按会话保留在当前窗口；切换模式或隐藏模块不会清空"></textarea></label>
      <div><button data-owned="send">${real ? '发送消息' : '发送验证消息'}</button><button data-owned="cancel">取消生成</button></div>
    </div>
  </section>`;
  const q = selector => panel.querySelector(selector);
  const textarea = q('textarea');
  let state, busy = false, message = '', request, draftSession = 'unconnected', createIntent;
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
    }
    const c = state?.conversation;
    q('.owned-status').textContent = message || `${real ? '所选模型' : '合成模型'} · ${state?.phase || 'disconnected'} · ${c?.run || 'idle'}${c?.error ? ' · ' + c.error : ''}`;
    q('.owned-session').textContent = state?.selectedSessionId || state?.sessions?.[0] || (real ? '尚未连接模型会话' : '尚未连接合成会话');
    q('.owned-recovery').textContent = state?.error === 'HOST_RECOVERY_REQUIRED'
      ? '上次任务中断，已停止连接并保留记录。不会自动重发；目前尚不支持恢复该任务，请保留数据等待恢复功能。'
      : c?.historyTruncated ? '历史显示已截取，原始记录保留。' : '';
    const sessions = q('.owned-sessions'); sessions.replaceChildren();
    for (const item of state?.sessionList || []) {
      const button = document.createElement('button'); button.textContent = item.title; button.dataset.ownedSession = item.id;
      button.setAttribute('aria-pressed', String(item.id === state.selectedSessionId)); button.disabled = busy || !state.canSelectSession;
      sessions.append(button);
    }
    q('[data-owned="createSession"]').disabled = busy || !state?.canSelectSession;
    const history = q('.owned-history'); history.replaceChildren();
    for (const item of c?.messages || []) {
      const article = document.createElement('article'), role = document.createElement('strong'), body = document.createElement('pre');
      role.textContent = item.role === 'user' ? '你' : real ? '模型' : '合成模型'; body.textContent = item.text;
      article.dataset.seq = item.seq; article.append(role, body); history.append(article);
    }
    q('.owned-output').textContent = c?.liveText || c?.lastMessage?.text || '';
    q('[data-owned="connect"]').disabled = busy || state?.phase !== 'disconnected';
    q('[data-owned="disconnect"]').disabled = busy || !state || state.phase === 'disconnected';
    q('[data-owned="send"]').disabled = busy || !c?.canSend;
    q('[data-owned="cancel"]').disabled = !c?.canCancel;
    q('[data-owned="reconcile"]').disabled = busy || !c?.requestId || c.status !== 'ready';
    try { changed(state); } catch {}
  }
  async function call(method, input = {}) {
    busy = true; message = ''; render();
    try {
      const result = await api(method, input);
      if (!result.ok) message = `操作未完成：${result.error.code}。草稿仍保留。`;
      render(result.data);
      return result;
    } catch { message = `${real ? '模型' : '验证'}服务不可用，草稿仍保留。`; }
    finally { busy = false; render(); }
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
    } else if (['disconnect', 'cancel', 'reconcile'].includes(action)) void call(action);
  });
  (real ? window.workbench?.onRealAgentChanged : window.workbench?.onOwnedAgentChanged)?.(next => render(next));
  render();
  if (real ? window.workbench?.realAgent : window.workbench?.ownedAgent) void call('status');
}
