import { mountOwnedAgent } from './owned-agent.js';
import { mountModelConfig } from './model-config.js';
export function mountAgent(panel) {
  panel.classList.add('agent-body');
  panel.innerHTML = `<aside class="session-sidebar"><h3>Sessions</h3><button data-agent="list">刷新列表</button><div class="agent-sessions"></div></aside>
  <section class="agent-main"><div class="agent-tools"><button data-agent="connection">连接 DSH</button><button data-agent="disconnect">断开</button><button data-agent="refresh">刷新当前会话</button><button data-agent="older">更早消息</button></div>
  <p class="agent-status" role="status"></p><p class="agent-selected"></p><div class="agent-messages" aria-label="会话历史"></div>
  <div class="agent-compose"><label>对话草稿（本阶段尚未开放发送）<textarea aria-label="对话草稿" maxlength="16000" placeholder="草稿暂存于当前窗口；隐藏模块后仍保留"></textarea></label><div><button disabled title="受控宿主接入后开放">发送</button><button disabled title="本阶段不会启动或取消 Agent">取消生成</button></div></div>
  <dialog class="agent-connect-dialog"><form><h3>连接本机 DSH 会话浏览</h3><p>仅连接你明确提供的本机 Web Host。读取 Session 列表；选择会话后读取其历史。不会恢复 Agent 或发送消息。</p><label>DSH 启动链接<input type="password" aria-label="DSH 启动链接" autocomplete="off" spellcheck="false" placeholder="http://127.0.0.1:端口/?token=…" required></label><p>链接和 Cookie 仅存内存，重启需重新连接。没有启动链接时请先等待受控宿主接入，不要填写模型 API 地址。</p><div><button type="button" data-agent="cancel-connection">取消</button><button type="submit">连接并读取列表</button></div></form></dialog></section>`;
  const q = selector => panel.querySelector(selector), dialog = q('dialog'), url = q('input');
  // Keep the connection dialog detached until requested, as with the note dialogs.
  dialog.remove();
  let state = { status: 'disconnected', rows: [], messages: [], selected: null }, message = '';
  function render(next) {
    if (next) state = next;
    q('.agent-status').textContent = message || ({disconnected:'尚未连接 DSH',connecting:'正在连接…',connected:'已连接 · 只读会话浏览（不恢复 Agent）',offline:'连接已断开；当前显示为缓存，请重新连接'}[state.status] || '状态未知');
    const list = q('.agent-sessions'); list.replaceChildren();
    for (const row of state.rows) {
      const b = document.createElement('button'); b.dataset.session = row.id; b.textContent = row.title + (row.running ? ' · 运行中' : ''); b.title = row.cwd; b.setAttribute('aria-pressed', String(state.selected === row.id)); b.disabled = state.busy || state.status !== 'connected'; list.append(b);
    }
    q('.agent-selected').textContent = state.rows.find(r => r.id === state.selected)?.title || '请选择 Session';
    const history = q('.agent-messages'); history.replaceChildren();
    for (const item of state.messages) {
      const article = document.createElement('article'), label = document.createElement('strong'), body = document.createElement('pre');
      article.dataset.seq = item.seq; label.textContent = item.role === 'user' ? '你' : 'Agent'; body.textContent = item.text; article.append(label, body); history.append(article);
    }
    for (const method of ['list','refresh','older']) q(`[data-agent="${method}"]`).disabled = state.busy || state.status !== 'connected' || (method === 'older' && !state.hasMore);
    q('[data-agent="connection"]').disabled = state.busy;
    q('[data-agent="disconnect"]').disabled = state.status === 'disconnected';
  }
  async function call(method, input = {}) {
    message = '';
    try { const result = await window.workbench.agent(method, input); if (!result.ok) message = `${result.error.code}：${result.error.message}`; render(result.data); }
    catch { message = '会话服务不可用，草稿仍保留在窗口中。'; render(); }
  }
  panel.addEventListener('click', e => {
    const session = e.target.closest('[data-session]'); if (session) { void call('select', { id: session.dataset.session }); return; }
    const action = e.target.closest('[data-agent]')?.dataset.agent;
    if (action === 'connection') { q('.agent-main').append(dialog); dialog.showModal(); url.focus(); }
    else if (action === 'cancel-connection') { url.value = ''; dialog.close(); }
    else if (['list','refresh','older','disconnect'].includes(action)) void call(action);
  });
  dialog.addEventListener('cancel', () => { url.value = ''; });
  dialog.addEventListener('close', () => { url.value = ''; dialog.remove(); });
  dialog.querySelector('form').addEventListener('submit', e => { e.preventDefault(); const value = url.value; url.value = ''; dialog.close(); void call('connect', { url: value }); });
  window.workbench?.onAgentChanged(next => render(next));
  if (window.workbench?.agent) void call('status'); else render();
  mountOwnedAgent(panel);
  mountOwnedAgent(panel,{real:true});
  mountModelConfig(panel);
}
