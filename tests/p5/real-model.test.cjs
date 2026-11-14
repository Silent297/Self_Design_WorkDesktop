const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {owner}=require('../../src/main/agent/host-storage.cjs');
const {createNormalizer,inspectEvents}=require('../../src/main/agent/session-protocol.cjs');
const {createOwnedConversationService}=require('../../src/main/agent/owned-conversation-service.cjs');
test('real and validation roots cannot take over one another',()=>{
 const root=path.resolve('_work/p5/real-unit',randomUUID());owner(root,true,'real-chat');assert.throws(()=>owner(root),{code:'HOST_STORAGE_CORRUPT'});assert.equal(owner(root,false,'real-chat').mode,'real-chat');
});
test('official error termination is mapped to failed without raw exception text',()=>{
 const events=[{seq:0,type:'turn/start',data:{turn:1}},{seq:1,type:'user/message',data:{source:{kind:'user',rpcId:'r'},content:[]}},{seq:2,type:'turn/end',data:{turn:1,reason:{kind:'error',error:{message:'private'}}}}];
 assert.deepEqual(inspectEvents(events,'r'),{occurrences:1,completed:true,outcome:'failed'});
 const frames=[],n=createNormalizer('s',f=>frames.push(f));n({type:'snapshot',header:{id:'s'},cursor:-1,records:[]});events.forEach(event=>n({type:'event',event}));assert.equal(frames.at(-1).outcome,'failed');assert.ok(!JSON.stringify(frames).includes('private'));
});
test('real service gets config internally and binds separate roots to model identity without key',async()=>{
 const calls=[];let config={baseURL:'https://model.invalid/v1',model:'first',apiKey:'fake-key-one',contextWindow:32768,maxTokens:2048};
 const service=createOwnedConversationService({root:path.resolve('_work/p5/real-service',randomUUID()),mode:'real-chat',getModelConfig:()=>config,startHost:async input=>{calls.push(input);return{id:'host',sessions:['session'],follow:async o=>{o.onFrame({type:'snapshot',sessionId:'session',cursor:-1});return{close(){}};},prompt:async()=>({accepted:true}),cancel:async()=>({accepted:true}),inspect:async()=>({occurrences:0,completed:false}),close:async()=>{}};}});
 assert.equal((await service.connect({mode:'synthetic-validation'})).ok,false);
 assert.equal((await service.connect({mode:'real-chat'})).ok,true);await service.close();config={...config,apiKey:'fake-key-two'};await service.connect({mode:'real-chat'});await service.close();assert.equal(calls[0].root,calls[1].root);
 config={...config,model:'second'};await service.connect({mode:'real-chat'});await service.close();assert.notEqual(calls[1].root,calls[2].root);assert.ok(!JSON.stringify(service.snapshot()).includes('fake-key'));
});
test('model network rejects foreign methods and URLs, redirects and raw HTTP error bodies',async()=>{
 require('../../src/main/agent/model-network.cjs').installModelNetwork('https://model.invalid/v1',async req=>req.headers.has('redirect')?new Response(null,{status:307,headers:{location:'https://foreign.invalid'}}):new Response('fake-private-key',{status:401}));
 await assert.rejects(fetch('https://foreign.invalid/v1/chat/completions',{method:'POST'}),{code:'HOST_NETWORK_DENIED'});
 await assert.rejects(fetch('https://model.invalid/v1/chat/completions'),{code:'HOST_NETWORK_DENIED'});
 await assert.rejects(fetch('https://model.invalid/v1/chat/completions',{method:'POST',headers:{redirect:'yes'}}),{code:'HOST_NETWORK_DENIED'});
 const response=await fetch('https://model.invalid/v1/chat/completions',{method:'POST'});assert.equal(response.status,401);assert.ok(!(await response.text()).includes('fake-private-key'));
});
