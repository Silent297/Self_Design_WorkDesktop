const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MemoryCredentialStore } = require('./memory-credential-store.cjs');

test('loads only the selected model reference and never the original browser secret', async () => {
  const store = new MemoryCredentialStore({
    refs: new Map([['MODEL_KEY', 'synthetic-model-key'], ['OTHER_KEY', 'synthetic-other-key']]),
    records: new Map([['client-connection/browser-session', { kind: 'grant', payload: { old: true } }]]),
    reference: 'MODEL_KEY', recordKey: 'llm-pi-ai/ustc',
  });
  assert.equal((await store.resolve('MODEL_KEY')).value, 'synthetic-model-key');
  assert.equal(await store.resolve('OTHER_KEY'), undefined);
  assert.equal(await store.readRecord('client-connection/browser-session'), undefined);
  await assert.rejects(store.set('MODEL_KEY', 'new'), /disabled/);
});

test('serializes record mutations and stores generated browser auth only in memory', async () => {
  const store = new MemoryCredentialStore({});
  const key = 'client-connection/browser-session';
  await Promise.all([1, 2, 3].map(() => store.modifyRecord(key, async (old) => ({
    kind: 'grant', payload: { count: (old?.payload.count || 0) + 1 },
  }))));
  assert.equal((await store.readRecord(key)).payload.count, 3);
  const returned = await store.readRecord(key);
  returned.payload.count = 999;
  assert.equal((await store.readRecord(key)).payload.count, 3);
  await store.deleteRecord(key);
  assert.equal(await store.readRecord(key), undefined);
});

test('rejects unrelated record mutations and refreshable model grants', async () => {
  const store = new MemoryCredentialStore({});
  await assert.rejects(store.modifyRecord('other/default', () => ({})), /scope/);
  assert.throws(() => new MemoryCredentialStore({
    recordKey: 'llm-pi-ai/ustc',
    records: new Map([['llm-pi-ai/ustc', { kind: 'grant', payload: {} }]]),
  }), /refreshable/);
});
