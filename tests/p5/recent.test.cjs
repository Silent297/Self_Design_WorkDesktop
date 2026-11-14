const { test } = require('node:test'), assert = require('node:assert/strict');
const { recentMessages } = require('../../src/main/agent/recent-messages.cjs');
const { createNormalizer } = require('../../src/main/agent/session-protocol.cjs');
const { createOwnedConversationService } = require('../../src/main/agent/owned-conversation-service.cjs');
test('recent history has bounded count and characters and retains valid Unicode tails',()=>{
  const r=recentMessages(Array.from({length:120},(_,seq)=>({seq,role:'user',text:'x'.repeat(400)})));
  assert.ok(r.messages.length<=100);assert.ok(r.messages.reduce((n,m)=>n+m.text.length,0)<=32768);assert.equal(r.truncated,true);
  const long=recentMessages([{seq:1,role:'assistant',text:'📘'.repeat(20000)}]);assert.equal(long.messages[0].text.isWellFormed(),true);assert.equal(long.truncated,true);
});
test('malformed and unordered history is rejected',()=>{
  for(const items of [[{seq:1,role:'tool',text:'x'}],[{seq:1,role:'user',text:'x'},{seq:1,role:'user',text:'y'}]])assert.throws(()=>recentMessages(items),{code:'STREAM_PROTOCOL'});
});
test('official snapshot exposes only genuine user and assistant text, not runtime context',()=>{
  const frames=[],n=createNormalizer('s',f=>frames.push(f));
  n({type:'snapshot',header:{id:'s'},cursor:2,records:[{event:{seq:0,type:'user/message',data:{source:{kind:'runtime-context'},content:[{type:'text',text:'private context'}]}}},{event:{seq:1,type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'question'}]}}},{event:{seq:2,type:'assistant/message',data:{content:[{type:'text',text:'answer'},{type:'reasoning',text:'hidden'}]}}}]});
  assert.deepEqual(frames[0].messages.map(m=>m.text),['question','answer']);
  n({type:'event',event:{seq:3,type:'user/message',data:{source:{kind:'runtime-context'},content:[{type:'text',text:'hidden'}]}}});assert.equal(frames[1].kind,'context/message');assert.equal(frames[1].text,undefined);
});
test('interrupted startup becomes explicit recovery state without automatic retry',async()=>{
  let attempts=0;const service=createOwnedConversationService({root:'_work/p5/recovery-unused',startHost:async()=>{attempts++;throw Object.assign(Error('private'),{code:'HOST_RECOVERY_REQUIRED'});}});
  assert.equal((await service.connect({mode:'synthetic-validation'})).error.code,'HOST_RECOVERY_REQUIRED');
  assert.equal(service.snapshot().phase,'recovery-required');assert.equal(service.snapshot().error,'HOST_RECOVERY_REQUIRED');assert.equal(attempts,1);
  assert.equal((await service.call('send',{requestId:'r',text:'x'})).ok,false);await service.close();
});
