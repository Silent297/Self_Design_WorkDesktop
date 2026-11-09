const test = require('node:test');
const assert = require('node:assert/strict');
const { modelConfiguration } = require('./chat-probe.cjs');

function fixture(route, count = 1) {
  const adapters = Array.from({ length: count }, (_, i) => ({
    id: 'model-' + i,
    name: '@deepseek-ai/dsh-llm-pi-ai',
    config: { providers: { ustc: route, unrelated: { apiKeyEnv: 'UNRELATED' } } },
  }));
  return {
    composeEntries: () => adapters,
    loadOverlayPatches: () => [],
  };
}

const route = () => ({
  apiKeyEnv: 'USTC_API_KEY',
  models: [{ id: 'qwen3.8-flash-next' }, { id: 'unselected' }],
  retryPolicy: { mode: 'normal', maxRetries: 4 },
  customRouteOption: 'preserved',
});

test('configuration selects only the original route/model without mutating its source', () => {
  const source = route();
  const before = structuredClone(source);
  const selected = modelConfiguration(fixture(source), { layers: [] });
  assert.deepEqual(source, before);
  assert.deepEqual(Object.keys(selected.patch.config.providers), ['ustc']);
  assert.deepEqual(selected.patch.config.providers.ustc.models, [{ id: 'qwen3.8-flash-next' }]);
  assert.equal(selected.patch.config.providers.ustc.customRouteOption, 'preserved');
  assert.equal(selected.patch.config.providers.ustc.retryPolicy.maxRetries, 0);
  assert.equal(selected.reference, 'USTC_API_KEY');
});

test('configuration refuses an ambiguous adapter instead of guessing', () => {
  assert.throws(() => modelConfiguration(fixture(route(), 2), { layers: [] }), /unambiguous/);
});

test('configuration refuses missing and duplicate model declarations', () => {
  for (const models of [[], [{ id: 'other' }], [{ id: 'qwen3.8-flash-next' }, { id: 'qwen3.8-flash-next' }]]) {
    assert.throws(() => modelConfiguration(fixture({ ...route(), models }), { layers: [] }), /absent or ambiguous/);
  }
});

test('configuration refuses nonliteral credential references', () => {
  assert.throws(() => modelConfiguration(fixture({
    ...route(), apiKeyEnv: '$(do-not-execute)',
  }), { layers: [] }), /invalid credential references/);
});

test('configuration refuses a missing original model route', () => {
  assert.throws(() => modelConfiguration(fixture(undefined), { layers: [] }), /route absent/);
});
