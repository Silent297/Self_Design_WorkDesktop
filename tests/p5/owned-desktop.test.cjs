const { test } = require('node:test'), assert = require('node:assert/strict');
const { createOwnedDesktop } = require('../../src/main/agent/owned-desktop.cjs');
test('desktop dispatcher cannot bootstrap real mode or caller supplied roots and always returns service state', async () => {
  let calls = 0;
  const desktop = createOwnedDesktop({ root: '_work/p5/dispatcher-unused', startHost: async () => { calls++; throw Error('private detail'); } });
  for (const [method,input] of [['connect',{mode:'real'}],['connect',{mode:'synthetic-validation',root:'foreign'}],['status',{unexpected:true}],['prompt',{}],['send',null]]) {
    const result = await desktop.call(method,input); assert.equal(result.ok,false); assert.equal(result.data.phase,'disconnected');
  }
  assert.equal(calls,0); assert.equal((await desktop.call('status')).ok,true); await desktop.close();
});
test('desktop startup errors never expose raw exception or credentials', async () => {
  const desktop = createOwnedDesktop({ root: '_work/p5/dispatcher-unused', startHost: async () => { throw Error('token=private'); } });
  const result = await desktop.call('connect',{mode:'synthetic-validation'});
  assert.equal(result.error.code,'HOST_CONNECTION_FAILED'); assert.ok(!JSON.stringify(result).includes('private'));
  assert.equal((await desktop.call('disconnect')).data.phase,'disconnected');
});
