export function mountOwnedAgent(panel, {real=false}={}) {
  const api=(method,input)=>real?window.workbench.realAgent(method,input):window.workbench.ownedAgent(method,input);
  const open = document.createElement('button'); open.textContent = real?'模型对话':'合成会话验证'; if(real)open.dataset.realOpen='';else open.dataset.ownedOpen = '';
  panel.querySelector('.agent-tools').append(open);
  const dialog = document.createElement('dialog'); dialog.className = 'owned-agent-dialog';
  dialog.innerHTML = `<h3>合成会话验证</h3><p>本地合成模型，用于验证对话功能；不会调用真实模型或读取原 DSH 会话。关闭此窗口会保留连接，断开按钮会停止宿主。</p>
    <div><button data-owned="connect">连接合成模型</button><button data-owned="disconnect">断开合成模型</button><button data-owned="reconcile">核对请求结果</button><button data-owned="close">关闭验证窗口</button></div>
    <p role="status" class="owned-status"></p><p class="owned-recovery"></p><p class="owned-session"></p>
    <section class="owned-session-controls"><h4>工作台会话</h4><div class="owned-sessions" aria-label="工作台会话列表"></div><label>新会话名称<input class="owned-session-title" aria-label="新会话名称" maxlength="80"></label><button data-owned="createSession">新建会话</button><p>生成中或请求结果不确定时，请先结束或核对请求；草稿按会话保留在当前窗口。</p></section>
    <p>近期消息（重连加载最近 30 条，显示缓存最多 100 条/32K 字符）</p><div class="owned-history" aria-label="合成会话近期历史"></div><pre class="owned-output" aria-label="合成模型输出"></pre>
    <label>验证消息<textarea aria-label="验证消息" maxlength="16000"></textarea></label><div><button data-owned="send">发送验证消息</button><button data-owned="cancel">取消验证生成</button></div>`;
  if(real){
    dialog.classList.add('real-agent-dialog');dialog.querySelector('h3').textContent='模型对话';
    dialog.querySelector('p').textContent='先在模型配置中填写接口和密钥。连接使用独立会话，不读取原 DSH 会话；发送会把本会话上下文传给所选接口，可能产生费用。普通工具全部禁用。关闭此窗口保留连接，断开会停止宿主。';
    for(const [m,text]of Object.entries({connect:'连接已配置模型',disconnect:'断开模型',send:'发送消息',cancel:'取消生成',close:'关闭模型窗口'}))dialog.querySelector(`[data-owned="${m}"]`).textContent=text;
    dialog.querySelector('textarea').setAttribute('aria-label','模型消息');
    dialog.querySelector('label').firstChild.textContent='消息';dialog.querySelector('.owned-output').setAttribute('aria-label','模型输出');
    dialog.querySelector('.owned-history').setAttribute('aria-label','模型会话近期历史');
  }
  let state, busy = false, message = '', request, draftSession = 'unconnected', createIntent;
  const drafts = new Map();
  const q = s => dialog.querySelector(s);
  function render(next) {
    if (next) state = next;
    const selected = state?.selectedSessionId || 'unconnected';
    if (selected !== draftSession) {
      drafts.set(draftSession,q('textarea').value);
      q('textarea').value = drafts.get(selected) ?? (draftSession === 'unconnected' ? drafts.get(draftSession) : '') ?? '';
      draftSession = selected; request = undefined;
    }
    const c = state?.conversation;
    q('.owned-status').textContent = message || `${real?'所选模型':'合成模型'} · ${state?.phase || 'disconnected'} · ${c?.run || 'idle'}${c?.error ? ' · ' + c.error : ''}`;
    q('.owned-session').textContent = state?.selectedSessionId || state?.sessions?.[0] || (real?'尚未连接模型会话':'尚未连接合成会话');
    const sessions = q('.owned-sessions'); sessions.replaceChildren();
    for (const item of state?.sessionList || []) {
      const button = document.createElement('button'); button.textContent = item.title; button.dataset.ownedSession = item.id;
      button.setAttribute('aria-pressed',String(item.id === state.selectedSessionId)); button.disabled = busy || !state.canSelectSession;
      sessions.append(button);
    }
    q('[data-owned="createSession"]').disabled = busy || !state?.canSelectSession;
    q('.owned-recovery').textContent = state?.error === 'HOST_RECOVERY_REQUIRED' ? '上次任务中断，已停止连接并保留记录。不会自动重发；目前尚不支持恢复该任务，请保留数据等待恢复功能。' : c?.historyTruncated ? '历史显示已截取，原始记录保留。' : '';
    const history = q('.owned-history'); history.replaceChildren();
    for (const item of c?.messages || []) {
      const article = document.createElement('article'), label = document.createElement('strong'), body = document.createElement('pre');
      label.textContent = item.role === 'user' ? '你' : real?'模型':'合成模型'; body.textContent = item.text;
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
      const r = await api(method, input);
      if (!r.ok) message = `操作未完成：${r.error.code}。消息草稿仍保留。`;
      render(r.data);
      return r;
    } catch { message = `${real?'模型':'验证'}服务不可用，消息草稿仍保留。`; }
    finally { busy = false; render(); }
  }
  open.addEventListener('click', () => { panel.append(dialog); dialog.showModal(); void call('status'); });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', e => {
    const session = e.target.closest('[data-owned-session]')?.dataset.ownedSession;
    if (session) { void call('selectSession',{sessionId:session}); return; }
    const action = e.target.closest('[data-owned]')?.dataset.owned;
    if (action === 'close') dialog.close();
    else if (action === 'connect') void call('connect', { mode: real?'real-chat':'synthetic-validation' });
    else if (action === 'send') {
      const text = q('textarea').value;
      if (!request || request.text !== text || state?.conversation?.canSend) request = { requestId: crypto.randomUUID(), text };
      void call('send', request);
    } else if (action === 'createSession') {
      const title = q('.owned-session-title').value;
      if (!createIntent || createIntent.title !== title) createIntent = {requestId:crypto.randomUUID(),title};
      void call('createSession',createIntent).then(r=>{if(r?.ok){q('.owned-session-title').value='';createIntent=undefined;}});
    } else if (['disconnect','cancel','reconcile'].includes(action)) void call(action);
  });
  (real?window.workbench.onRealAgentChanged:window.workbench.onOwnedAgentChanged)(next => render(next));
}
