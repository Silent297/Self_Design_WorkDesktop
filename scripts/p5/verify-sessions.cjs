const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash,randomUUID}=require('node:crypto');
const {createSessionDesktop}=require('../../src/main/agent/session-desktop.cjs');
const {owner}=require('../../src/main/agent/host-storage.cjs');
const runDir=path.resolve('_work/p5/owned-sessions-'+Date.now()+'-'+randomUUID().slice(0,8)),root=path.join(runDir,'owned');fs.mkdirSync(runDir,{recursive:true});
const files=['scripts/p5/verify-sessions.cjs',...fs.readdirSync('src/main/agent').map(f=>'src/main/agent/'+f)];
const hashes=()=>Object.fromEntries(files.map(f=>[f,createHash('sha256').update(fs.readFileSync(f)).digest('hex')])),sources=hashes(),results=[];
let desktop,failure;
const wait=async fn=>{const end=Date.now()+12000;while(!fn()){if(Date.now()>end)throw Error('session deadline');await new Promise(r=>setTimeout(r,20));}};
const open=()=>createSessionDesktop({root});
const connect=async()=>assert.equal((await desktop.call('connect',{mode:'synthetic-validation'})).ok,true);
const send=async text=>{assert.equal((await desktop.call('send',{requestId:randomUUID(),text})).ok,true);await wait(()=>desktop.snapshot().conversation?.run==='completed'&&desktop.snapshot().conversation.canSend);return desktop.snapshot().conversation.lastMessage.text;};
(async()=>{
 const check=async(name,fn)=>{await fn();results.push({name,pass:true});};
 let first,second,intent;
 try{
  await check('cold-start-and-known-legacy-default-adoption',async()=>{
   desktop=open();assert.equal((await desktop.call('status')).data.sessionList.length,0);assert.equal(fs.existsSync(root),false);
   first=owner(root,true).sessionId;fs.writeFileSync(path.join(root,'legacy-sentinel.txt'),'preserve',{flag:'wx'});await connect();assert.equal(desktop.snapshot().selectedSessionId,first);
   assert.equal(await send('remember: alpha'),'synthetic: remember: alpha');
  });
  await check('new-owned-session-keeps-context-and-files-separate',async()=>{
   intent={requestId:randomUUID(),title:'独立学习会话'};const r=await desktop.call('createSession',intent);assert.equal(r.ok,true);second=r.data.selectedSessionId;assert.notEqual(first,second);
   assert.equal(desktop.snapshot().conversation.messages.length,0);await send('remember: beta');assert.equal(await send('[recall]'),'remember: beta');
   await desktop.call('selectSession',{sessionId:first});assert.equal(await send('[recall]'),'remember: alpha');assert.equal(fs.readFileSync(path.join(root,'legacy-sentinel.txt'),'utf8'),'preserve');
  });
  await check('fresh-service-and-worker-restore-selected-context-without-replay',async()=>{
   await desktop.close();desktop=open();assert.equal(desktop.snapshot().sessionList.length,0);await connect();assert.equal(desktop.snapshot().sessionList.length,2);
   assert.equal((await desktop.call('selectSession',{sessionId:second})).ok,true);assert.ok(desktop.snapshot().conversation.messages.some(m=>m.text==='remember: beta'));
   assert.equal(await send('[recall]'),'remember: beta');
  });
  await check('repeated-create-and-unlisted-selection-cannot-fork-or-adopt',async()=>{
   assert.equal((await desktop.call('createSession',intent)).data.sessionList.length,2);assert.equal((await desktop.call('selectSession',{sessionId:'session-original-unowned'})).error.code,'INVALID_SESSION');
   assert.equal(desktop.snapshot().selectedSessionId,second);assert.equal(desktop.snapshot().conversation.canSend,true);
  });
  await check('long-Windows-owned-directory-starts-and-continues-without-spawn-hang',async()=>{
   await desktop.close();const longRoot=path.join(runDir,'long-owned-root-'.repeat(10),'nested-'.repeat(8));assert.ok(longRoot.length>260);
   desktop=createSessionDesktop({root:longRoot});await connect();assert.equal(await send('long path'),'synthetic: long path');
  });
 }catch(e){failure=String(e.stack||e);}
 finally{await desktop?.close();}
 const report={pass:!failure&&JSON.stringify(sources)===JSON.stringify(hashes()),failure,results,sources,scope:'Fresh owned synthetic roots and actual installed official workers; no original sessions, notes, business data, credentials or external models'};
 fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({pass:report.pass,evidence:path.join(runDir,'summary.json'),failure}));process.exitCode=report.pass?0:1;
})();
