const IDS = ['calendar', 'todos', 'notes', 'agent'];
const THEMES = ['system', 'light', 'dark'];
const defaults = () => ({ version: 1, view: 'home', open: ['calendar', 'todos'], horizontal: 0.6,
  vertical: 0.5, maximized: null, sessionsCollapsed: false, theme: 'system' });
function validate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid layout');
  const base = defaults();
  if (Object.keys(value).some(k => !Object.hasOwn(base, k)) || value.version !== 1
    || !['home', 'workspace'].includes(value.view) || !Array.isArray(value.open)
    || value.open.some(id => !IDS.includes(id)) || new Set(value.open).size !== value.open.length
    || (value.open.includes('notes') && value.open.includes('agent'))
    || !Number.isFinite(value.horizontal) || value.horizontal < 0.35 || value.horizontal > 0.75
    || !Number.isFinite(value.vertical) || value.vertical < 0.25 || value.vertical > 0.75
    || (value.maximized !== null && !value.open.includes(value.maximized))
    || typeof value.sessionsCollapsed !== 'boolean'
    || (value.theme !== undefined && !THEMES.includes(value.theme))) throw Error('Invalid layout');
  // Layout files written before the theme switch carry no theme key; fill it so callers always see a complete state.
  return { ...base, ...value, open: [...value.open] };
}
function transition(state, action, id) {
  const next = validate(state);
  if (action === 'open') {
    if (!IDS.includes(id)) throw Error('Unknown module');
    if (id === 'notes' || id === 'agent') next.open = next.open.filter(x => !['notes', 'agent'].includes(x));
    if (!next.open.includes(id)) next.open.push(id);
    next.view = 'workspace'; next.maximized = null;
  } else if (action === 'close') {
    next.open = next.open.filter(x => x !== id); next.maximized = null;
    if (!next.open.length) next.view = 'home';
  } else if (action === 'maximize') next.maximized = next.maximized === id ? null : id;
  else if (action === 'home') next.view = 'home';
  else if (action === 'workspace') next.view = next.open.length ? 'workspace' : 'home';
  else if (action === 'sessions') next.sessionsCollapsed = !next.sessionsCollapsed;
  else if (action === 'theme') next.theme = THEMES[(THEMES.indexOf(next.theme) + 1) % THEMES.length];
  else if (action === 'preset') {
    if (!['time', 'notes', 'agent'].includes(id)) throw Error('Unknown preset');
    next.open = ['calendar', 'todos', ...(id === 'time' ? [] : [id])];
    next.view = 'workspace'; next.maximized = null;
  } else if (action === 'reset') return defaults();
  else throw Error('Unknown action');
  return validate(next);
}
module.exports = { IDS, THEMES, defaults, validate, transition };
