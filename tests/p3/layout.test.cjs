const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { defaults, validate, transition } = require('../../src/shared/layout.cjs');
const { createPreferences } = require('../../src/main/layout-preferences.cjs');
test('initial homepage and time combination', () => {
  assert.equal(defaults().view, 'home'); assert.deepEqual(defaults().open, ['calendar','todos']);
});
for (const preset of ['time','notes','agent']) test(`preset ${preset}`, () => {
  const state = transition(defaults(), 'preset', preset);
  assert.equal(state.view, 'workspace'); assert.equal(state.open.length, preset === 'time' ? 2 : 3);
});
test('notes and agent share the third slot', () => {
  const first = transition(defaults(), 'open', 'notes');
  const second = transition(first, 'open', 'agent');
  assert.deepEqual(second.open, ['calendar','todos','agent']); assert.ok(first.open.includes('notes'));
});
test('close all returns home; reopen works', () => {
  let state = defaults(); for (const id of state.open) state = transition(state, 'close', id);
  assert.equal(state.view, 'home'); assert.equal(transition(state, 'open', 'notes').view, 'workspace');
});
test('maximize restore preserves layout and ratios', () => {
  const state = transition(defaults(), 'preset', 'notes');
  assert.deepEqual(transition(transition(state,'maximize','notes'),'maximize','notes'),state);
});
test('home preserves working layout', () => {
  const state = transition(defaults(), 'preset', 'agent');
  assert.deepEqual(transition(transition(state,'home'),'workspace'),state);
});
test('session collapse and reset', () => {
  assert.equal(transition(defaults(),'sessions').sessionsCollapsed,true);
  assert.deepEqual(transition(transition(defaults(),'open','agent'),'reset'),defaults());
});
test('theme cycles system, light and dark; older files fall back to system', () => {
  assert.equal(defaults().theme,'system');
  assert.equal(transition(defaults(),'theme').theme,'light');
  assert.equal(transition(transition(defaults(),'theme'),'theme').theme,'dark');
  assert.equal(transition(transition(transition(defaults(),'theme'),'theme'),'theme').theme,'system');
  const legacy = { ...defaults() }; delete legacy.theme;
  assert.equal(validate(legacy).theme,'system');
  assert.throws(() => validate({ ...defaults(), theme: 'sepia' }));
});
for (const patch of [{open:['unknown']},{open:['notes','agent']},{horizontal:NaN},{vertical:0},{maximized:'agent'},{path:'secret'},{version:2}]) {
  test(`reject illegal preferences ${JSON.stringify(patch)}`, () => assert.throws(() => validate({...defaults(),...patch})));
}
test('preferences round trip, replacement, corrupt backup, invalid write is non-destructive', () => {
  const dir = path.resolve('_work/p3', `prefs-${randomUUID()}`);
  const prefs = createPreferences(dir);
  assert.deepEqual(prefs.read().state,defaults());
  const state = transition(defaults(),'preset','notes'); prefs.write(state);
  assert.deepEqual(createPreferences(dir).read().state,state);
  assert.throws(() => prefs.write({...state,path:'no'})); assert.deepEqual(prefs.read().state,state);
  prefs.write(defaults()); assert.deepEqual(prefs.read().state, defaults());
  fs.writeFileSync(path.join(dir,'layout.json'),'{broken');
  assert.equal(prefs.read().recovered,true);
  assert.ok(fs.readdirSync(dir).some(x => x.startsWith('layout.json.invalid-')));
});
