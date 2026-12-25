import { createIcons, CalendarDays, ListTodo, NotebookPen, Bot, House, Maximize2, Minimize2, X, RotateCcw, PanelLeftClose, LayoutGrid, ChevronDown, Sun, Moon, Monitor } from 'lucide';
import layout from '../shared/layout.cjs';
import { mountTime } from './time.js';
import { mountNotes } from './notes.js';
import { mountAgent } from './agent.js';

const registry = [
  { id: 'calendar', name: '日程', icon: 'calendar-days', color: 'green', status: '时间服务未接入', desc: '周视图、课程与时间块' },
  { id: 'todos', name: '待办', icon: 'list-todo', color: 'blue', status: '时间服务未接入', desc: '分类、优先级与排程' },
  { id: 'notes', name: '笔记', icon: 'notebook-pen', color: 'pink', status: '尚未连接笔记库', desc: 'Markdown 笔记库' },
  { id: 'agent', name: 'Agent', icon: 'bot', color: 'violet', status: 'DeepSeek Harness 未连接', desc: '模型对话与业务工具' },
];
const icons = { CalendarDays, ListTodo, NotebookPen, Bot, House, Maximize2, Minimize2, X, RotateCcw, PanelLeftClose, LayoutGrid, ChevronDown, Sun, Moon, Monitor };
const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
const PRESETS = [['time', '日程与待办'], ['notes', '笔记工作'], ['agent', 'Agent 规划']];
const THEME_LABEL = { system: '跟随系统', light: '浅色', dark: '深色' };
const THEME_ICON = { system: 'monitor', light: 'sun', dark: 'moon' };
const presetOf = open => open.includes('notes') ? 'notes' : open.includes('agent') ? 'agent' : 'time';
let state = layout.defaults();
let saveQueue = Promise.resolve();
const root = document.getElementById('app');
const media = window.matchMedia('(prefers-color-scheme: dark)');
const resolvedTheme = () => state.theme === 'system' ? (media.matches ? 'dark' : 'light') : state.theme;
function applyTheme() { document.documentElement.dataset.theme = resolvedTheme(); }
root.innerHTML = `<header class="topbar"><button class="brand" data-action="home">${icon('house')}<strong>学习工作台</strong></button><nav aria-label="模块"></nav>
  <div class="topbar-end">
    <details class="menu" data-menu="layout">
      <summary title="切换布局" aria-label="切换布局">${icon('layout-grid')}<span>布局</span>${icon('chevron-down')}</summary>
      <div class="menu-popover">${PRESETS.map(([id, name]) => `<button data-action="preset" data-id="${id}">${name}</button>`).join('')}<button data-action="reset">${icon('rotate-ccw')}恢复默认布局</button></div>
    </details>
    <button class="icon-button" data-action="theme"></button>
    <span class="local-badge">本地工作区</span>
  </div></header>
  <div id="notice" role="status"></div>
  <main id="home"><div class="home-heading"><div><p class="eyebrow">WORKSPACE</p><h1>学习工作台</h1></div><button id="resume" data-action="workspace">返回工作区</button></div><div class="module-grid"></div><section class="presets"><h2>常用布局</h2><div class="preset-buttons"></div></section></main>
  <main id="workspace" hidden><div id="panels"><div id="left-slot"></div><div id="vertical-divider" class="divider vertical" role="separator" aria-label="调整左右宽度" aria-orientation="vertical" tabindex="0"></div><div id="right-slot"><div id="top-slot"></div><div id="horizontal-divider" class="divider horizontal" role="separator" aria-label="调整上下高度" aria-orientation="horizontal" tabindex="0"></div><div id="bottom-slot"></div></div></div></main><div id="parking" hidden></div>`;
document.querySelector('nav').innerHTML = registry.map(m => `<button class="${m.color}" data-action="open" data-id="${m.id}" title="打开${m.name}">${icon(m.icon)}<span>${m.name}</span></button>`).join('');
document.querySelector('.module-grid').innerHTML = registry.map(m => `<button class="module-entry ${m.color}" data-action="open" data-id="${m.id}"><span class="module-icon">${icon(m.icon)}</span><span><strong>${m.name}</strong><span class="module-desc">${m.desc}</span><small>${m.status}</small></span></button>`).join('');
document.querySelector('.preset-buttons').innerHTML = PRESETS.map(([id, name]) => `<button data-action="preset" data-id="${id}">${name}</button>`).join('');
const modules = new Map();
for (const m of registry) {
  const panel = document.createElement('section'); panel.className = `module-panel ${m.color}`; panel.dataset.module = m.id;
  panel.setAttribute('aria-label', m.name);
  panel.innerHTML = `<header class="panel-header"><h2>${icon(m.icon)}${m.name}</h2><div>${m.id === 'agent' ? `<button class="icon-button" data-action="sessions" aria-label="折叠 Session 列表" title="折叠 Session 列表">${icon('panel-left-close')}</button>` : ''}<button class="icon-button maximize" data-action="maximize" data-id="${m.id}" aria-label="放大${m.name}" title="放大${m.name}">${icon('maximize-2')}</button><button class="icon-button" data-action="close" data-id="${m.id}" aria-label="关闭${m.name}" title="关闭${m.name}">${icon('x')}</button></div></header><div class="panel-body"><div class="empty-state">${icon(m.icon)}<p>${m.status}</p></div></div>`;
  modules.set(m.id, panel); document.getElementById('parking').append(panel);
}
function persist() {
  const value = structuredClone(state);
  if (!window.workbench) return;
  saveQueue = saveQueue.then(() => window.workbench.saveLayout(value)).then(result => {
    if (!result.ok) throw Error();
  }).catch(() => { document.getElementById('notice').textContent = '布局保存失败，当前布局仍保留在窗口中。'; });
}
function closeMenus() { for (const menu of root.querySelectorAll('details.menu[open]')) menu.open = false; }
function render() {
  applyTheme();
  document.getElementById('home').hidden = state.view !== 'home';
  document.getElementById('workspace').hidden = state.view !== 'workspace';
  document.getElementById('resume').hidden = !state.open.length;
  const parking = document.getElementById('parking');
  for (const panel of modules.values()) parking.append(panel);
  const visible = state.maximized ? [state.maximized] : state.open;
  const left = visible.includes('calendar') ? 'calendar' : null;
  const right = visible.filter(id => id !== left);
  document.getElementById('panels').dataset.mode = left && right.length ? 'split' : left ? 'left' : 'right';
  if (left) document.getElementById('left-slot').append(modules.get(left));
  if (right[0]) document.getElementById('top-slot').append(modules.get(right[0]));
  if (right[1]) document.getElementById('bottom-slot').append(modules.get(right[1]));
  document.getElementById('right-slot').classList.toggle('two', right.length > 1);
  for (const m of registry) {
    const panel = modules.get(m.id);
    const button = panel.querySelector('.maximize');
    const expanded = state.maximized === m.id;
    button.innerHTML = icon(expanded ? 'minimize-2' : 'maximize-2');
    button.title = button.ariaLabel = `${expanded ? '还原' : '放大'}${m.name}`;
  }
  modules.get('agent').classList.toggle('sessions-collapsed', state.sessionsCollapsed);
  const sb = modules.get('agent').querySelector('[data-action="sessions"]');
  sb.title = sb.ariaLabel = `${state.sessionsCollapsed ? '展开' : '折叠'} Session 列表`;
  sb.setAttribute('aria-expanded', String(!state.sessionsCollapsed));
  for (const button of document.querySelectorAll('nav button')) button.setAttribute('aria-pressed', String(state.open.includes(button.dataset.id)));
  for (const button of root.querySelectorAll('.menu-popover [data-action="preset"]')) button.setAttribute('aria-current', String(button.dataset.id === presetOf(state.open)));
  const themeButton = root.querySelector('[data-action="theme"]');
  themeButton.innerHTML = icon(THEME_ICON[state.theme]);
  themeButton.title = themeButton.ariaLabel = `主题：${THEME_LABEL[state.theme]}（点击切换）`;
  resize(); createIcons({ icons });
}
const notePanel=mountNotes(modules.get('notes').querySelector('.panel-body'));
const projects=mountTime(modules.get('calendar').querySelector('.panel-body'),modules.get('todos').querySelector('.panel-body'),notePanel,()=>{
  state=layout.transition(state,'open','notes');render();persist();
});
modules.get('notes').querySelector('[data-note="projects"]').onclick=()=>projects.open(null,true);
mountAgent(modules.get('agent').querySelector('.panel-body'));
function resize() {
  const panels = document.getElementById('panels');
  const width = panels.clientWidth;
  const height = panels.clientHeight;
  const h = Math.min(Math.max(width * state.horizontal, 440), Math.max(440, width - 308));
  const minTop = document.querySelector('#top-slot [data-module="todos"]') ? Math.min(280, Math.max(150, height - 158)) : 150;
  const v = Math.min(Math.max(height * state.vertical, minTop), Math.max(minTop, height - 158));
  panels.style.setProperty('--left-width', `${h}px`);
  panels.style.setProperty('--top-height', `${v}px`);
  for (const [id, value, min, max] of [['vertical-divider',state.horizontal,35,75],['horizontal-divider',state.vertical,25,75]]) {
    const divider = document.getElementById(id);
    divider.setAttribute('aria-valuenow', String(Math.round(value * 100)));
    divider.setAttribute('aria-valuemin', min); divider.setAttribute('aria-valuemax', max);
  }
}
root.addEventListener('click', e => {
  const button = e.target.closest('button[data-action]'); if (!button) return;
  state = layout.transition(state, button.dataset.action, button.dataset.id); closeMenus(); render(); persist();
});
document.addEventListener('click', e => {
  for (const menu of root.querySelectorAll('details.menu[open]')) if (!menu.contains(e.target)) menu.open = false;
});
for (const [id, key, min, max] of [['vertical-divider','horizontal',0.35,0.75],['horizontal-divider','vertical',0.25,0.75]]) {
  const divider = document.getElementById(id);
  const change = value => { state[key] = Math.min(max, Math.max(min, value)); resize(); };
  divider.addEventListener('keydown', e => {
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
    e.preventDefault(); change(e.key === 'Home' ? min : e.key === 'End' ? max : state[key] + (['ArrowLeft','ArrowUp'].includes(e.key) ? -0.02 : 0.02)); persist();
  });
  divider.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    divider.setPointerCapture(e.pointerId); divider.classList.add('dragging');
  });
  divider.addEventListener('pointermove', e => {
    if (!divider.hasPointerCapture(e.pointerId)) return;
    const rect = document.getElementById(key === 'horizontal' ? 'panels' : 'right-slot').getBoundingClientRect();
    change(key === 'horizontal' ? (e.clientX - rect.left) / rect.width : (e.clientY - rect.top) / rect.height);
  });
  const stop = () => { divider.classList.remove('dragging'); persist(); };
  divider.addEventListener('pointerup', e => { if (divider.hasPointerCapture(e.pointerId)) divider.releasePointerCapture(e.pointerId); });
  divider.addEventListener('lostpointercapture', stop);
}
window.addEventListener('resize', resize);
media.addEventListener('change', () => { if (state.theme === 'system') applyTheme(); });
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  closeMenus();
  if (state.maximized) { state = layout.transition(state, 'maximize', state.maximized); render(); persist(); }
});
render();
if (window.workbench) {
  root.inert = true;
  window.workbench.loadLayout().then(result => {
    if (!result.ok) throw Error();
    state = layout.validate(result.data.state);
    if (result.data.recovered) document.getElementById('notice').textContent = '布局设置损坏，已保留原文件并恢复默认布局。';
    render();
  }).catch(() => { document.getElementById('notice').textContent = '无法读取布局设置，已使用默认布局。'; })
    .finally(() => { root.inert = false; return window.workbench.ready?.(); });
} else document.getElementById('notice').textContent = '浏览器预览 · 布局不会保存';
