const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {owner,directory}=require('../../src/main/agent/host-storage.cjs');
const {bootOfficial}=require('../../src/main/agent/official-runtime.cjs');
const {createNormalizer}=require('../../src/main/agent/session-protocol.cjs');
const {createControlledConversation}=require('../../src/main/agent/controlled-conversation.cjs');
const {createRequestJournal}=require('../../src/main/agent/request-journal.cjs');
const root=process.argv[2],baseURL=process.argv[3],key='fake-protocol-key-only';
const testToolResult = process.argv[4] === 'tool-result';
const wait=async fn=>{const end=Date.now()+10000;while(!fn()){if(Date.now()>end)throw Error('deadline');await new Promise(r=>setTimeout(r,20));}};
(async()=>{
 let runtime,core;const results=[];
 try{
  const own=owner(root,true,'real-chat');for(const n of ['home','workspace'])directory(path.join(root,n),true);
  require('../../src/main/agent/model-network.cjs').installModelNetwork(baseURL);
  await assert.rejects(fetch('https://example.invalid/chat/completions',{method:'POST'}),{code:'HOST_NETWORK_DENIED'});results.push('foreign-network-denied');
  const toolOptions = testToolResult ? {
    tools: require('../../src/main/agent/business-tools.cjs').TOOL_SPECS.filter(tool => tool.name === 'time_read_semester'),
    async toolExecutor(name, input) {
      assert.equal(name, 'time_read_semester');
      assert.deepEqual(input, {});
      return { semester: { name: '合成学期-工具回归' } };
    },
  } : { validationProbe: true };
  runtime=await bootOfficial({root,nonce:randomUUID(),sessionId:own.sessionId,...toolOptions,modelConfig:{baseURL,model:'mock-model',apiKey:key,contextWindow:32768,maxTokens:2048}});
  const host={id:own.hostId,sessions:[own.sessionId],async follow({onFrame,onClose}){const abort=new AbortController(),normalize=createNormalizer(own.sessionId,onFrame);void(async()=>{try{for await(const f of runtime.controller.follow({address:{kind:'session',sessionId:own.sessionId},assistantStream:true,maxMessages:30},abort.signal))normalize(f);}catch{onClose();}})();return{close:()=>abort.abort()};},prompt:input=>runtime.controller.prompt({...input,mode:'queue',content:[{type:'text',text:input.text}]},new AbortController().signal),cancel:()=>runtime.controller.cancel({sessionId:own.sessionId}),inspect:async()=>({occurrences:0,completed:false})};
  core=createControlledConversation({host,journal:createRequestJournal(path.join(root,'requests'))});assert.equal((await core.open(own.sessionId)).ok,true);
  const send=async(text,id)=>{assert.equal((await core.send({requestId:id,text})).ok,true);await wait(()=>['completed','failed','aborted'].includes(core.snapshot().run));};
  if (testToolResult) {
    await send('[semester]', 'semester');
    assert.equal(runtime.stats.toolBodies, 1);
    assert.equal(core.snapshot().lastMessage.text, '模型收到合成学期');
    results.push('official-tool-result-reaches-model');
  } else {
    await send('[hello]','normal');assert.equal(core.snapshot().lastMessage.text,'测试回答 📘');results.push(baseURL.startsWith('http:')?'official-loopback-HTTP-SSE-and-memory-key':'official-TLS-SSE-and-memory-key');
    await send('[guard]','guard');assert.equal(runtime.stats.toolBodies,0);assert.ok(runtime.stats.blockedTools>0);results.push('official-tool-loop-denied');
    await core.send({requestId:'slow',text:'[slow]'});await wait(()=>core.snapshot().liveText.length>0);await core.cancel();await wait(()=>core.snapshot().run==='aborted');results.push('official-stream-abort');
    await send('[error]','error');assert.equal(core.snapshot().run,'failed');results.push('HTTP-error-terminal');
    await send('[redirect]','redirect');assert.equal(core.snapshot().run,'failed');results.push('redirect-refused');
  }
  core.dispose();core=null;const agent=runtime.ctx.agents.get(own.sessionId);await agent.whenIdle();await runtime.ctx.sessions.flush(agent.session);
  for(const file of fs.readdirSync(root,{recursive:true}).map(f=>path.join(root,f)).filter(f=>fs.statSync(f).isFile()))assert.equal(fs.readFileSync(file).includes(Buffer.from(key)),false);
  results.push('key-absent-from-owned-files');process.stdout.write(JSON.stringify({pass:true,results}));
 }catch(e){let events;if(runtime&&core){const o=await runtime.ctx.sessionQuery.observeSession(core.snapshot().sessionId);events=o.events.slice(-8).map(e=>({seq:e.seq,type:e.type,reason:e.data?.reason}));o[Symbol.dispose]();}process.stdout.write(JSON.stringify({pass:false,results,error:e.code||e.name,detail:e.message,state:core?.snapshot(),events}));process.exitCode=1;}
 finally{core?.dispose();if(runtime)await runtime.runtime.shutdown.shutdown(0);}
 setTimeout(()=>process.exit(process.exitCode||0),20);
})();
