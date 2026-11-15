const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createSessionDesktop}=require('../../src/main/agent/session-desktop.cjs');
const {createOwnedDesktop}=require('../../src/main/agent/owned-desktop.cjs');
const {owner}=require('../../src/main/agent/host-storage.cjs');
function fixture(extra={}){
 const root=path.resolve('_work/p5/session-desktop-unit',randomUUID(),'agent'),feeds=new Map(),calls=[];
 const options={root,...extra,desktopFactory:input=>createOwnedDesktop({...input,startHost:extra.startHost||(async o=>{
  const own=owner(o.root,false,o.mode);calls.push(o);await extra.beforeHost?.(calls.length);
  return{id:own.hostId,sessions:[own.sessionId],async follow(feed){feeds.set(own.sessionId,feed);feed.onFrame({type:'snapshot',sessionId:own.sessionId,cursor:-1});return{close(){}};},prompt:async()=>({accepted:true}),cancel:async()=>({accepted:true}),inspect:async()=>({occurrences:0,completed:false}),close:async()=>{}};
 })})};
 return {options,root,feeds,calls,desktop:createSessionDesktop(options)};
}
const connect=d=>d.call('connect',{mode:'synthetic-validation'});
test('session desktop stays cold and rejects caller roots and unlisted identities',async()=>{
 const f=fixture();assert.equal((await f.desktop.call('status')).ok,true);assert.equal(fs.existsSync(f.root),false);
 assert.equal((await f.desktop.call('connect',{mode:'synthetic-validation',root:'foreign'})).ok,false);assert.equal(f.calls.length,0);
 await connect(f.desktop);const id=f.desktop.snapshot().selectedSessionId;
 assert.equal((await f.desktop.call('selectSession',{sessionId:'foreign'})).error.code,'INVALID_SESSION');assert.equal(f.desktop.snapshot().selectedSessionId,id);await f.desktop.close();
});
test('recovery inspection and repair remain scoped to the selected owned session',async()=>{
 const digest='b'.repeat(64),summary={version:1,eventCount:7,digest,revision:'revision-session',eventState:'shared-frozen',unclosed:true,interruptedTurns:0,pendingInbox:0,pendingJournal:[],state:'repair-available'};
 const f=fixture({startHost:async o=>{const own=owner(o.root,true,o.mode);
  if(o.recovery==='inspect')return{id:own.hostId,sessions:[own.sessionId],recovery:summary,close:async()=>{}};
  if(o.recovery==='repair')return{id:own.hostId,sessions:[own.sessionId],recovery:{...summary,unclosed:false,interruptedTurns:1,repaired:true,repairedEvents:3},async follow(feed){feed.onFrame({type:'snapshot',sessionId:own.sessionId,cursor:-1});return{close(){}};},prompt:async()=>({accepted:true}),cancel:async()=>({accepted:true}),inspect:async()=>({occurrences:0,completed:false}),close:async()=>{}};
  throw Object.assign(Error('private'),{code:'HOST_RECOVERY_REQUIRED'});
 }});
 assert.equal((await connect(f.desktop)).error.code,'HOST_RECOVERY_REQUIRED');assert.equal(f.desktop.snapshot().phase,'recovery-required');
 const inspected=await f.desktop.call('inspectRecovery');assert.equal(inspected.ok,true);assert.equal(inspected.recovery.state,'repair-available');assert.equal(inspected.data.phase,'recovery-required');
 const repaired=await f.desktop.call('repairRecovery',{confirmation:{nonce:randomUUID(),context:inspected.recovery.context}});assert.equal(repaired.ok,true);assert.equal(repaired.data.phase,'connected');assert.equal(repaired.data.recovery.repaired,true);assert.equal(repaired.data.conversation.canSend,true);
 await f.desktop.close();
});
test('new sessions switch owned roots and repeated creation does not duplicate records',async()=>{
 const f=fixture();await connect(f.desktop);const first=f.desktop.snapshot().selectedSessionId,intent={requestId:randomUUID(),title:'会话二'};
 const result=await f.desktop.call('createSession',intent),second=result.data.selectedSessionId;assert.notEqual(first,second);assert.equal(result.data.sessionList.length,2);
 assert.equal(f.calls[0].root,f.root);assert.notEqual(f.calls[0].root,f.calls[1].root);assert.equal((await f.desktop.call('createSession',intent)).data.sessionList.length,2);
 await f.desktop.call('selectSession',{sessionId:first});assert.equal(f.desktop.snapshot().selectedSessionId,first);assert.equal(f.calls.at(-1).root,f.root);await f.desktop.close();
});
test('running and unknown requests hold the session switch barrier without creating data',async()=>{
 const f=fixture();await connect(f.desktop);const id=f.desktop.snapshot().selectedSessionId;
 await f.desktop.call('send',{requestId:'running',text:'hello'});
 assert.equal((await f.desktop.call('createSession',{requestId:randomUUID(),title:'blocked'})).error.code,'SERVICE_BUSY');assert.equal(f.desktop.snapshot().sessionList.length,1);
 f.feeds.get(id).onClose();assert.equal(f.desktop.snapshot().conversation.run,'unknown');assert.equal(f.desktop.snapshot().canSelectSession,false);
 assert.equal((await f.desktop.call('selectSession',{sessionId:id})).error.code,'SERVICE_BUSY');await f.desktop.close();
});
test('switch waits for host creation and application close prevents a later active host',async()=>{
 let release;const gate=new Promise(r=>release=r),f=fixture({beforeHost:n=>n===2?gate:undefined});await connect(f.desktop);
 const creating=f.desktop.call('createSession',{requestId:randomUUID(),title:'pending'});
 while(f.calls.length<2)await new Promise(r=>setTimeout(r,1));
 assert.equal((await f.desktop.call('send',{requestId:'r',text:'no'})).error.code,'SERVICE_BUSY');
 const closing=f.desktop.close();release();await creating;await closing;assert.equal(f.desktop.snapshot().phase,'disconnected');assert.equal(f.desktop.snapshot().conversation,null);
});
test('model changes require scope reconnect while key rotation retains session identity',async()=>{
 let config={baseURL:'https://model.invalid/v1',model:'one',apiKey:'fake-one',contextWindow:32768,maxTokens:2048};
 const f=fixture({mode:'real-chat',getModelConfig:()=>config});await f.desktop.call('connect',{mode:'real-chat'});const first=f.desktop.snapshot().selectedSessionId;await f.desktop.close();
 config={...config,apiKey:'fake-two'};await f.desktop.call('connect',{mode:'real-chat'});assert.equal(f.desktop.snapshot().selectedSessionId,first);await f.desktop.close();
 config={...config,model:'two'};assert.equal(f.desktop.snapshot().canSelectSession,false);assert.equal((await f.desktop.call('selectSession',{sessionId:first})).ok,false);
 await f.desktop.call('connect',{mode:'real-chat'});assert.notEqual(f.desktop.snapshot().selectedSessionId,first);assert.ok(!JSON.stringify(f.desktop.snapshot()).includes('fake-two'));await f.desktop.close();
});
test('catalog survives a new desktop instance and old feed callbacks cannot switch selection',async()=>{
 const f=fixture();await connect(f.desktop);const first=f.desktop.snapshot().selectedSessionId,oldFeed=f.feeds.get(first);
 const created=await f.desktop.call('createSession',{requestId:randomUUID(),title:'persistent'}),second=created.data.selectedSessionId;
 oldFeed.onClose();assert.equal(f.desktop.snapshot().selectedSessionId,second);assert.equal(f.desktop.snapshot().phase,'connected');await f.desktop.close();
 const reopened=createSessionDesktop(f.options);await connect(reopened);assert.equal(reopened.snapshot().sessionList.length,2);await reopened.call('selectSession',{sessionId:second});assert.equal(reopened.snapshot().selectedSessionId,second);await reopened.close();
});
