export function mountGatewayAgent(panel) {
  panel.innerHTML = `<aside class="session-sidebar"><h3>外部 DSH 会话</h3><button data-agent="list">刷新列表</button><div class="agent-sessions"></div></aside>
  <section class="agent-main"><div class="agent-tools"><button data-agent="bridge-connection">连接运行中的 DSH</button><button data-agent="connection">浏览 Web Host</button><button data-agent="disconnect">断开</button><button data-agent="refresh">刷新当前会话</button><button data-agent="older">更早消息</button></div>
  <p class="agent-description"></p>
  <p class="agent-status" role="status"></p><p class="agent-selected"></p><div class="agent-messages" aria-label="会话历史"></div>
  <div class="agent-compose"><label><span>本地草稿（外部会话只读）</span><textarea aria-label="对话草稿" maxlength="16000" placeholder="草稿暂存于当前窗口；隐藏模块后仍保留"></textarea></label><div><button data-agent="prompt" disabled>发送</button><button data-agent="checkPrompt" hidden>核对发送状态</button></div></div>
  <dialog class="agent-connect-dialog"><form><h3></h3><p></p><label><span></span><input type="password" aria-label="DSH 启动链接" autocomplete="off" spellcheck="false" placeholder="http://127.0.0.1:端口/?token=…" required></label><p>连接凭据只在本次运行中使用。</p><div><button type="button" data-agent="cancel-connection">取消</button><button type="submit">连接并读取列表</button></div></form></dialog></section>`;
  const q = selector => panel.querySelector(selector), dialog = q('dialog'), url = q('input');
  dialog.remove();
  let state = { status: 'disconnected', rows: [], messages: [], selected: null }, message = '', bridgeDialog = false, submitted;
  function render(next) {
    if (next) state = next;
    const bridge = state.transport === 'bridge';
    const live = { active: state.running ? '活动会话 · 正在生成' : '活动会话 · 等待消息',
      inactive: 'DSH 已关闭或重新打开该会话，请在 DSH 中打开后重新选择',
      error: '实时同步暂停，请刷新当前会话' };
    q('.agent-description').textContent = state.bridgeCanPrompt ? '发送后，DSH 会使用该会话已有的模型、工具和权限。' :
      bridge ? '通过桥接插件实时查看在 DSH 中打开的指定会话。' : '连接桥接插件查看 DSH 活动会话，或使用 Web Host 链接浏览历史。';
    const connected = bridge ? (live[state.live] || '桥接插件已连接，请选择会话') : '已连接 · 只读会话浏览（不恢复 Agent）';
    const pending = state.deliveryPending ? '发送结果待确认，请核对状态或在 DSH 中查看。' : '';
    q('.agent-status').textContent = message || pending || ({disconnected:'尚未连接 DSH',connecting:'正在连接…',connected,offline:'连接已断开；当前显示为缓存，请重新连接'}[state.status] || '状态未知');
    const list = q('.agent-sessions'); list.replaceChildren();
    for (const row of state.rows) {
      const b = document.createElement('button'); b.dataset.session = row.id; b.textContent = row.title + (!bridge && row.running ? ' · 运行中' : ''); b.title = row.cwd || ''; b.setAttribute('aria-pressed', String(state.selected === row.id)); b.disabled = state.busy || state.status !== 'connected'; list.append(b);
    }
    q('.agent-selected').textContent = state.rows.find(r => r.id === state.selected)?.title || '请选择 Session';
    const history = q('.agent-messages');
    const follow = bridge && (history.scrollHeight - history.scrollTop - history.clientHeight < 40);
    history.replaceChildren();
    for (const item of state.messages) {
      const article = document.createElement('article'), label = document.createElement('strong'), body = document.createElement('pre');
      article.dataset.seq = item.seq; label.textContent = item.role === 'user' ? '你' : 'Agent'; body.textContent = item.text; article.append(label, body); history.append(article);
    }
    if (state.partial) {
      const article = document.createElement('article'), label = document.createElement('strong'), body = document.createElement('pre');
      article.dataset.live = ''; label.textContent = 'Agent · 正在生成'; body.textContent = state.partial; article.append(label, body); history.append(article);
    }
    if (follow) history.scrollTop = history.scrollHeight;
    for (const method of ['list','refresh','older']) q(`[data-agent="${method}"]`).disabled = state.busy || state.status !== 'connected' || (method === 'older' && !state.hasMore);
    q('[data-agent="connection"]').disabled = state.busy;
    q('[data-agent="bridge-connection"]').disabled = state.busy;
    q('[data-agent="disconnect"]').disabled = state.status === 'disconnected';
    q('.agent-compose label span').textContent = state.bridgeCanPrompt ? '消息' : '本地草稿（外部会话只读）';
    q('[data-agent="prompt"]').disabled = !state.canPrompt || state.busy || !q('textarea').value.trim();
    q('[data-agent="checkPrompt"]').hidden = !state.deliveryPending;
    q('[data-agent="checkPrompt"]').disabled = state.busy || state.status !== 'connected' || !state.bridgeCanPrompt;
  }
  async function call(method, input = {}) {
    message = '';
    try {
      const result = await window.workbench.agent(method, input);
      if (result.delivery === 'accepted' && q('textarea').value === submitted) q('textarea').value = '';
      if (result.delivery) submitted = undefined;
      if (!result.ok && result.error.code !== 'REQUEST_UNKNOWN') message = `${result.error.code}：${result.error.message}`;
      render(result.data);
    }
    catch { message = '会话服务不可用，草稿仍保留在窗口中。'; render(); }
  }
  panel.addEventListener('click', e => {
    const session = e.target.closest('[data-session]'); if (session) { void call('select', { id: session.dataset.session }); return; }
    const action = e.target.closest('[data-agent]')?.dataset.agent;
    if (action === 'connection' || action === 'bridge-connection') {
      bridgeDialog = action === 'bridge-connection';
      const label = bridgeDialog ? '桥接配对链接' : 'DSH 启动链接';
      dialog.querySelector('h3').textContent = bridgeDialog ? '连接运行中的 DSH' : '浏览本机 DSH Web Host';
      dialog.querySelector('p').textContent = bridgeDialog ? '填写 DSH 桥接插件配置中的端口和配对密钥。' : '填写本机 Web Host 的启动链接以读取历史。';
      dialog.querySelector('label span').textContent = label;
      url.setAttribute('aria-label', label);
      q('.agent-main').append(dialog); dialog.showModal(); url.focus();
    }
    else if (action === 'cancel-connection') { url.value = ''; dialog.close(); }
    else if (action === 'prompt') { submitted = q('textarea').value; void call(action, { text: submitted }); }
    else if (['list','refresh','older','disconnect','checkPrompt'].includes(action)) void call(action);
  });
  q('textarea').addEventListener('input', () => {
    q('[data-agent="prompt"]').disabled = !state.canPrompt || state.busy || !q('textarea').value.trim();
  });
  dialog.addEventListener('cancel', () => { url.value = ''; });
  dialog.addEventListener('close', () => { url.value = ''; dialog.remove(); });
  dialog.querySelector('form').addEventListener('submit', e => { e.preventDefault(); const value = url.value; url.value = ''; dialog.close(); void call(bridgeDialog ? 'connectBridge' : 'connect', { url: value }); });
  window.workbench?.onAgentChanged(next => render(next));
  if (window.workbench?.agent) void call('status'); else render();
}
