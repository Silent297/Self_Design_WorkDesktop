export function mountOwnedAgent(panel) {
  const open = document.createElement('button'); open.textContent = '合成会话验证'; open.dataset.ownedOpen = '';
  panel.querySelector('.agent-tools').append(open);
  const dialog = document.createElement('dialog'); dialog.className = 'owned-agent-dialog';
  dialog.innerHTML = `<h3>合成会话验证</h3><p>本地合成模型，用于验证对话功能；不会调用真实模型或读取原 DSH 会话。关闭此窗口会保留连接，断开按钮会停止宿主。</p>
    <div><button data-owned="connect">连接合成模型</button><button data-owned="disconnect">断开合成模型</button><button data-owned="reconcile">核对请求结果</button><button data-owned="close">关闭验证窗口</button></div>
    <p role="status" class="owned-status"></p><p class="owned-recovery"></p><p class="owned-session"></p><p>近期消息（重连加载最近 30 条，显示缓存最多 100 条/32K 字符）</p><div class="owned-history" aria-label="合成会话近期历史"></div><pre class="owned-output" aria-label="合成模型输出"></pre>
    <label>验证消息<textarea aria-label="验证消息" maxlength="16000"></textarea></label><div><button data-owned="send">发送验证消息</button><button data-owned="cancel">取消验证生成</button></div>`;
  let state, busy = false, message = '', request;
  const q = s => dialog.querySelector(s);
  function render(next) {
    if (next) state = next;
    const c = state?.conversation;
    q('.owned-status').textContent = message || `合成模型 · ${state?.phase || 'disconnected'} · ${c?.run || 'idle'}${c?.error ? ' · ' + c.error : ''}`;
    q('.owned-session').textContent = state?.sessions?.[0] || '尚未连接合成会话';
    q('.owned-recovery').textContent = state?.error === 'HOST_RECOVERY_REQUIRED' ? '上次任务中断，已停止连接并保留记录。不会自动重发；目前尚不支持恢复该任务，请保留数据等待恢复功能。' : c?.historyTruncated ? '历史显示已截取，原始记录保留。' : '';
    const history = q('.owned-history'); history.replaceChildren();
    for (const item of c?.messages || []) {
      const article = document.createElement('article'), label = document.createElement('strong'), body = document.createElement('pre');
      label.textContent = item.role === 'user' ? '你' : '合成模型'; body.textContent = item.text;
      article.dataset.seq = item.seq; article.append(label,body); history.append(article);
    }
    q('.owned-output').textContent = c?.liveText || c?.lastMessage?.text || '';
    q('[data-owned="connect"]').disabled = busy || state?.phase !== 'disconnected';
    q('[data-owned="disconnect"]').disabled = busy || state?.phase === 'disconnected';
    q('[data-owned="send"]').disabled = busy || !c?.canSend;
    q('[data-owned="cancel"]').disabled = !c?.canCancel;
    q('[data-owned="reconcile"]').disabled = busy || !c?.requestId || c.status !== 'ready';
  }
  async function call(method, input = {}) {
    busy = true; message = ''; render();
    try {
      const r = await window.workbench.ownedAgent(method, input);
      if (!r.ok) message = `操作未完成：${r.error.code}。消息草稿仍保留。`;
      render(r.data);
    } catch { message = '验证服务不可用，消息草稿仍保留。'; }
    finally { busy = false; render(); }
  }
  open.addEventListener('click', () => { panel.append(dialog); dialog.showModal(); void call('status'); });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', e => {
    const action = e.target.closest('[data-owned]')?.dataset.owned;
    if (action === 'close') dialog.close();
    else if (action === 'connect') void call('connect', { mode: 'synthetic-validation' });
    else if (action === 'send') {
      const text = q('textarea').value;
      if (!request || request.text !== text || state?.conversation?.canSend) request = { requestId: crypto.randomUUID(), text };
      void call('send', request);
    } else if (['disconnect','cancel','reconcile'].includes(action)) void call(action);
  });
  window.workbench.onOwnedAgentChanged(next => render(next));
}
