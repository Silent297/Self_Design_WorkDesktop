const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const {_electron}=require('playwright'),asar=require('@electron/asar');
const {startOwnedHost}=require('../../src/main/agent/owned-host.cjs');
const root=path.resolve(__dirname,'../..'),runDir=path.join(root,'_work/p5','packaged-agent-'+Date.now()+'-'+randomUUID().slice(0,8));fs.mkdirSync(runDir,{recursive:true});
const files=['package.json','src/main/main.cjs','src/preload/preload.cjs','dist/renderer.js','dist/index.html','scripts/p5/verify-packaged-agent.cjs','src/main/files/desktop-notes.cjs','src/main/files/notes.cjs','src/main/time/workbench.cjs','src/main/time/desktop.cjs','src/main/storage/database.cjs',...fs.readdirSync(path.join(root,'src/main/agent')).map(f=>'src/main/agent/'+f)];
const hash=b=>createHash('sha256').update(b).digest('hex'),hashes=()=>Object.fromEntries(files.map(f=>[f,hash(fs.readFileSync(path.join(root,f)))])),sources=hashes(),results=[];
let app,failure;
(async()=>{
 const check=async(name,fn)=>{await fn();results.push({name,pass:true});fs.writeFileSync(path.join(runDir,'checkpoint-'+results.length+'.json'),JSON.stringify(results),{flag:'wx'});};
 const output=path.join(runDir,'package with spaces'),unpacked=path.join(output,'win-unpacked'),archive=path.join(unpacked,'resources/app.asar');
 const launchDir=path.join(process.env.LOCALAPPDATA,'Programs','SelfDesignWorkDesktopP5',path.basename(runDir));
 try{
  await check('build-and-check-ASAR-and-physical-worker-sources',async()=>{
   const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
   const r=spawnSync(process.execPath,[require.resolve('electron-builder/cli.js'),'--dir','--config.directories.output='+output],{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:120000});
   fs.writeFileSync(path.join(runDir,'build.log'),(r.stdout||'')+(r.stderr||''),{flag:'wx'});assert.equal(r.status,0);
   for(const f of files.filter(f=>!f.startsWith('scripts/')&&f!=='package.json')){
    if(f.startsWith('src/main/agent/'))assert.equal(hash(fs.readFileSync(path.join(archive+'.unpacked',f))),sources[f]);
    else assert.equal(hash(asar.extractFile(archive,path.normalize(f))),sources[f]);
   }
   fs.cpSync(unpacked,launchDir,{recursive:true,errorOnExist:true,force:false});
   assert.equal(hash(fs.readFileSync(path.join(launchDir,'resources/app.asar'))),hash(fs.readFileSync(archive)));
  });
  for(const mode of ['window-close-streaming','app-quit-streaming','window-close-starting'])await check(mode,async()=>{
   const profile=path.join(runDir,mode),env={...process.env,P3_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;
   const modelConfig=require('../../src/main/agent/model-config.cjs').validate({baseURL:'https://model.invalid/v1',model:'packaged-test',apiKey:'fake-packaged-key',contextWindow:32768,maxTokens:2048});
   const sessionIntent={requestId:randomUUID(),title:'打包独立会话'};let realSessionId;
   app=await _electron.launch({executablePath:path.join(launchDir,'SelfDesignWorkDesktop.exe'),env});
   const page=await app.firstWindow();await page.waitForFunction(()=>!document.querySelector('#app').inert);
   await page.locator('#home [data-action="preset"][data-id="agent"]').click();
   const packed=await app.evaluate(({app})=>({packaged:app.isPackaged,path:app.getAppPath()}));assert.equal(packed.packaged,true);assert.equal(packed.path,path.join(launchDir,'resources/app.asar'));
   if(mode==='window-close-starting'){
    await page.evaluate(()=>{void window.workbench.ownedAgent('connect',{mode:'synthetic-validation'});});
   }else{
    const connected=await page.evaluate(()=>window.workbench.ownedAgent('connect',{mode:'synthetic-validation'}));assert.equal(connected.ok,true);
    await page.evaluate(()=>window.workbench.ownedAgent('send',{requestId:'packaged-stream',text:'[slow]'+'x'.repeat(240)}));
    const deadline=Date.now()+15000;while(!await page.evaluate(async()=>!!(await window.workbench.ownedAgent('status')).data.conversation?.canCancel)){if(Date.now()>deadline)throw Error('packaged stream deadline');await new Promise(r=>setTimeout(r,25));}
   }
   if(mode==='window-close-streaming'){
    const configured=await page.evaluate(c=>window.workbench.modelConfig('configure',c),modelConfig);assert.equal(configured.ok,true);
    const connected=await page.evaluate(()=>window.workbench.realAgent('connect',{mode:'real-chat'}));assert.equal(connected.ok,true);assert.equal(connected.data.mode,'real-chat');
    const created=await page.evaluate(input=>window.workbench.realAgent('createSession',input),sessionIntent);assert.equal(created.ok,true);assert.equal(created.data.sessionList.length,2);realSessionId=created.data.selectedSessionId;
   }
   let timer;const closed=new Promise((resolve,reject)=>{app.once('close',resolve);timer=setTimeout(()=>reject(Error('packaged exit deadline')),20000);});
   try{await app.evaluate(({app,BrowserWindow},mode)=>{if(mode==='app-quit-streaming')app.quit();else BrowserWindow.getAllWindows()[0].close();},mode).catch(()=>{});await closed;}finally{clearTimeout(timer);}
   app=undefined;
   const host=await startOwnedHost({root:path.join(profile,'agent-synthetic-validation'),mode:'synthetic-validation'});
   try{assert.equal((await host.diagnostics()).modelCalls,0);}finally{await host.close();}
   if(mode==='window-close-streaming'){
    const {apiKey,...route}=modelConfig,realRoot=path.join(profile,'agent-real-chat-sessions',hash(JSON.stringify(route)),'roots',sessionIntent.requestId);
    assert.equal(require('../../src/main/agent/host-storage.cjs').owner(realRoot,false,'real-chat').sessionId,realSessionId);
    const real=await startOwnedHost({root:realRoot,mode:'real-chat',modelConfig});
    try{assert.equal((await real.diagnostics()).modelCalls,0);}finally{await real.close();}
    for(const f of fs.readdirSync(realRoot,{recursive:true}).map(f=>path.join(realRoot,f)).filter(f=>fs.statSync(f).isFile()))assert.equal(fs.readFileSync(f).includes(Buffer.from(apiKey)),false);
   }
  });
 }catch(e){failure=String(e.stack||e);}
 finally{if(app)await app.close().catch(()=>{});}
 const report={pass:!failure&&JSON.stringify(sources)===JSON.stringify(hashes()),failure,results,sources,scope:'Windows unpacked ASAR app, synthetic stream and simultaneous newly created real Session without sending; both ownership locks released on close, fake key absent from real root; no original data, external model, installer/signing or distribution claim'};
 const evidence=path.join(runDir,'summary.json');fs.writeFileSync(evidence,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({pass:report.pass,evidence,failure}));process.exitCode=report.pass?0:1;
})();
