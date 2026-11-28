import { mountOwnedAgent } from './owned-agent.js';
import { mountGatewayAgent } from './gateway-agent.js';
import { mountModelConfig } from './model-config.js';

export function mountAgent(panel) {
  panel.classList.add('agent-body');
  panel.innerHTML = `<div class="agent-mode-tools agent-tools" role="group" aria-label="Agent 模式">
    <button data-agent-mode="real" data-real-open aria-controls="agent-real-view">模型对话</button>
    <button data-agent-mode="gateway" aria-controls="agent-gateway-view">外部 DSH（只读）</button>
    <button data-agent-mode="synthetic" data-owned-open aria-controls="agent-synthetic-view">合成验证</button>
    </div><p class="agent-background" role="status"></p><div class="agent-views"></div>`;
  const views = new Map(), states = new Map();
  let selected = 'real', modelControls;
  const background = panel.querySelector('.agent-background');
  function renderBackground() {
    const labels = {real:'模型对话',synthetic:'合成验证'};
    background.textContent = [...states].filter(([mode,state]) => mode !== selected && state?.phase && state.phase !== 'disconnected')
      .map(([mode,state]) => `${labels[mode]}仍在后台：${state.phase} / ${state.conversation?.run || 'idle'}`)
      .join('；');
  }
  for (const mode of ['real','gateway','synthetic']) {
    const view = document.createElement('section');
    view.id = `agent-${mode}-view`; view.dataset.agentView = mode; view.className = 'agent-view';
    view.setAttribute('aria-label', {real:'工作台模型对话',gateway:'外部 DSH 只读浏览',synthetic:'合成会话验证'}[mode]);
    panel.querySelector('.agent-views').append(view); views.set(mode,view);
    if (mode === 'gateway') mountGatewayAgent(view);
    else mountOwnedAgent(view, { real: mode === 'real', changed: state => {
      states.set(mode, state);
      if (mode === 'real') modelControls?.setPhase(state?.phase);
      renderBackground();
    } });
  }
  function select(mode) {
    selected = mode;
    for (const [id,view] of views) view.hidden = id !== mode;
    for (const button of panel.querySelectorAll('[data-agent-mode]')) button.setAttribute('aria-pressed',String(button.dataset.agentMode === mode));
    renderBackground();
  }
  panel.querySelector('.agent-mode-tools').addEventListener('click',e=>{
    const mode = e.target.closest('[data-agent-mode]')?.dataset.agentMode;
    if (views.has(mode)) select(mode);
  });
  modelControls = mountModelConfig(panel);
  modelControls.setPhase(states.get('real')?.phase);
  select(selected);
}
