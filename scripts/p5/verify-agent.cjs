const {_electron}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const {root,prepare}=require('../p3/runtime.cjs'),{fixture}=require('../../tests/p5/fixture.cjs');
const runDir=path.join(root,'_work/p5',`p5-01b2-desktop-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
const sourceFiles=['src/main/main.cjs','src/main/agent/gateway-peer.cjs','src/main/agent/desktop-agent.cjs','src/main/agent/request-journal.cjs','src/main/agent/controlled-conversation.cjs','src/preload/preload.cjs','src/renderer/agent.js','src/renderer/workspace.js','src/renderer/styles.css','tests/p5/fixture.cjs','tests/p5/agent.test.cjs','tests/p5/journal.test.cjs','tests/p5/journal-child.cjs','tests/p5/conversation.test.cjs','scripts/p5/verify-agent.cjs','package.json','dist/renderer.js'];
sourceFiles.push('src/main/agent/owned-conversation-service.cjs','tests/p5/service.test.cjs');
sourceFiles.push('src/main/agent/owned-desktop.cjs','src/renderer/owned-agent.js','tests/p5/owned-desktop.test.cjs');
sourceFiles.push('src/main/agent/recent-messages.cjs','tests/p5/recent.test.cjs');
sourceFiles.push('src/main/agent/close-gate.cjs','tests/p5/close.test.cjs');
sourceFiles.push('src/main/agent/model-config.cjs','src/renderer/model-config.js','tests/p5/model-config.test.cjs');
sourceFiles.push('src/main/agent/model-network.cjs','src/main/agent/runtime-secret.cjs','tests/p5/real-model.test.cjs');
sourceFiles.push('src/main/agent/session-catalog.cjs','src/main/agent/session-desktop.cjs','tests/p5/session-catalog.test.cjs','tests/p5/session-desktop.test.cjs');
sourceFiles.push(...['host-worker.cjs','host-storage.cjs','owned-host.cjs','official-runtime.cjs','empty-credentials.mjs','session-protocol.cjs'].map(f=>'src/main/agent/'+f),'tests/p5/host.test.cjs');
const hashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')])),sources=hashes(),results=[];
let app,page,host,failure;
const waitState=async(fn,arg)=>{const deadline=Date.now()+15000;while(!await page.evaluate(fn,arg)){if(Date.now()>deadline)throw Error('async Agent state deadline');await new Promise(r=>setTimeout(r,25));}};
(async()=>{
 const check=async(name,fn)=>{await fn();results.push({name,pass:true});};
 try{
  await check('Node-and-Electron-reader-and-controlled-conversation-tests',async()=>{
   for(const [name,exe,env]of [['node',process.execPath,{...process.env}],['electron',require('electron'),{...process.env,ELECTRON_RUN_AS_NODE:'1'}]]){
    if(name==='node')delete env.ELECTRON_RUN_AS_NODE;
    const r=spawnSync(exe,['--test','--test-reporter=tap','tests/p5/*.test.cjs'],{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:60000});
    fs.writeFileSync(path.join(runDir,name+'.tap'),(r.stdout||'')+(r.stderr||''),{flag:'wx'});assert.equal(r.status,0);assert.match(r.stdout,/# pass 93\b/);assert.match(r.stdout,/# fail 0\b/);
   }
  });
  const runtime=prepare(),env={...process.env,P3_USER_DATA:path.join(runDir,'profile')};delete env.ELECTRON_RUN_AS_NODE;
  host=await fixture();app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});page=await app.firstWindow();const errors=[];page.on('pageerror',()=>errors.push('renderer-pageerror'));
  await page.waitForFunction(()=>!document.querySelector('#app').inert);await page.locator('#home [data-action="preset"][data-id="agent"]').click();
  const command=m=>page.locator(`[data-agent="${m}"]`).click(),status=()=>page.locator('.agent-status');
  const connect=async()=>{await command('connection');await page.getByLabel('DSH 启动链接',{exact:true}).fill(host.url);await page.getByRole('button',{name:'连接并读取列表',exact:true}).click();await status().filter({hasText:'已连接'}).waitFor();};
  await check('starts-unconnected-with-no-host-requests-and-denies-write-stream-IPC',async()=>{
   assert.equal(host.requests.length,0);await status().filter({hasText:'尚未连接'}).waitFor();
   const refused=await page.evaluate(async()=>Promise.all(['prompt','cancel','follow','approve','create'].map(m=>window.workbench.agent(m,{}))));assert.ok(refused.every(x=>!x.ok&&x.error.code==='PERMISSION_DENIED'));
   assert.equal(await page.getByRole('button',{name:'发送',exact:true}).isDisabled(),true);
  });
  await check('explicit-local-connect-lists-metadata-without-selecting-or-activating-a-session',async()=>{
   await connect();assert.equal(await page.locator('.agent-sessions button').count(),2);assert.deepEqual(host.requests.map(r=>r.method),['session/list']);assert.equal(await page.locator('.agent-connect-dialog').count(),0);
  });
  await check('selection-and-fixed-cursor-older-history-render-untrusted-content-as-text',async()=>{
   await page.locator('[data-session="session-one"]').click();await page.locator('.agent-messages article').nth(1).waitFor();assert.equal(await page.locator('.agent-messages img,.agent-sessions script').count(),0);assert.equal(await page.evaluate(()=>window.injected),undefined);
   await command('older');await page.locator('.agent-messages article').nth(3).waitFor();assert.equal(await page.getByRole('button',{name:'更早消息',exact:true}).isDisabled(),true);assert.equal(host.requests.at(-1).args.request.beforeSeq,2);
  });
  await check('Session-switch-retains-compose-draft-and-is-limited-to-listed-identities',async()=>{
   await page.getByLabel('对话草稿',{exact:true}).fill('本地未发送草稿');await page.locator('[data-session="session-two"]').click();await page.locator('.agent-selected').filter({hasText:'<script>合成会话二</script>'}).waitFor();
   assert.equal(await page.getByLabel('对话草稿',{exact:true}).inputValue(),'本地未发送草稿');const r=await page.evaluate(()=>window.workbench.agent('select',{id:'not-listed'}));assert.equal(r.error.code,'INVALID_SESSION');
  });
  await check('Agent-calendar-todos-layout-and-hide-maximize-sidebar-preserve-content',async()=>{
   const modules=await page.locator('#panels .module-panel').evaluateAll(ns=>ns.filter(n=>n.getClientRects().length).map(n=>n.dataset.module));assert.ok(['agent','calendar','todos'].every(x=>modules.includes(x)));
   await page.getByRole('button',{name:'折叠 Session 列表',exact:true}).click();assert.equal(await page.locator('.session-sidebar').isVisible(),false);await page.getByRole('button',{name:'展开 Session 列表',exact:true}).click();
   await page.getByRole('button',{name:'放大Agent',exact:true}).click();await page.keyboard.press('Escape');await page.getByRole('button',{name:'关闭Agent',exact:true}).click();await page.locator('nav [data-action="open"][data-id="agent"]').click();
   assert.equal(await page.getByLabel('对话草稿',{exact:true}).inputValue(),'本地未发送草稿');
  });
  await check('native-untrusted-frame-cannot-access-Agent-IPC',async()=>{
   const result=await app.evaluate(async({ipcMain,BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0],fn=ipcMain._invokeHandlers.get('agent:call');return fn({sender:win.webContents,senderFrame:{url:win.webContents.getURL()}},'status',{});});assert.equal(result.error.code,'PERMISSION_DENIED');
  });
  await check('bad-payload-retains-history-and-link-errors-never-show-credential',async()=>{
   host.setMode('malformed');await command('refresh');await status().filter({hasText:'UNSUPPORTED_SESSION'}).waitFor();assert.equal(await page.locator('.agent-messages article').count(),2);host.setMode('normal');
   await command('connection');await page.getByLabel('DSH 启动链接',{exact:true}).fill('http://example.com/?token=private-test-secret');await page.getByRole('button',{name:'连接并读取列表',exact:true}).click();await status().filter({hasText:'INVALID_ADDRESS'}).waitFor();assert.ok(!(await status().textContent()).includes('private-test-secret'));
   await connect();await page.locator('[data-session="session-one"]').click();await page.locator('.agent-messages article').nth(1).waitFor();
  });
  await check('connection-loss-labels-cache-stale-and-disconnect-clears-history',async()=>{
   for(const peer of host.peers)peer.destroy();await status().filter({hasText:'缓存'}).waitFor();assert.equal(await page.locator('[data-agent="refresh"]').isDisabled(),true);assert.equal(await page.locator('.agent-messages article').count(),2);await command('disconnect');await status().filter({hasText:'尚未连接'}).waitFor();assert.equal(await page.locator('.agent-messages article').count(),0);
  });
  await check('820-window-125-percent-dialog-and-Agent-remain-operable',async()=>{
   await page.getByRole('button',{name:'放大Agent',exact:true}).click();await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setSize(820,600);w.webContents.setZoomFactor(1.25);});await command('connection');
   const b=await page.locator('.agent-connect-dialog').boundingBox(),viewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));assert.ok(b.x>=0&&b.y>=0&&b.x+b.width<=viewport.width+1&&b.y+b.height<=viewport.height+1);await page.getByRole('button',{name:'取消',exact:true}).click();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'agent-820-125.png'),Buffer.from(png,'base64'),{flag:'wx'});
  });
  await check('owned-IPC-denies-untrusted-and-arbitrary-host-configuration',async()=>{
   const refused=await app.evaluate(async({ipcMain,BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return ipcMain._invokeHandlers.get('owned-agent:call')({sender:w.webContents,senderFrame:{url:w.webContents.getURL()}},'connect',{mode:'synthetic-validation'});});assert.equal(refused.error.code,'PERMISSION_DENIED');
   const r=await page.evaluate(()=>window.workbench.ownedAgent('connect',{mode:'synthetic-validation',root:'foreign'}));assert.equal(r.ok,false);assert.equal(r.data.phase,'disconnected');
   assert.equal((await page.evaluate(()=>window.workbench.ownedAgent('prompt',{}))).ok,false);
  });
  await check('explicit-synthetic-UI-connect-send-and-text-only-output',async()=>{
   await page.locator('[data-owned-open]').click();await page.locator('[data-owned="connect"]').click();await page.locator('.owned-status').filter({hasText:'connected'}).waitFor();
   await page.getByLabel('验证消息',{exact:true}).fill('<img src=x onerror=alert(1)>中文');await page.locator('[data-owned="send"]').click();
   await page.locator('.owned-status').filter({hasText:'completed'}).waitFor();assert.equal(await page.locator('.owned-output').textContent(),'synthetic: <img src=x onerror=alert(1)>中文');assert.equal(await page.locator('.owned-output img').count(),0);
   assert.equal(await page.locator('.owned-history article').count(),2);
   await page.locator('[data-owned="disconnect"]').click();await page.locator('.owned-status').filter({hasText:'disconnected'}).waitFor();
   await page.locator('[data-owned="connect"]').click();await page.locator('.owned-status').filter({hasText:'connected'}).waitFor();
   assert.equal(await page.locator('.owned-history article').count(),2);assert.equal(await page.locator('.owned-history img').count(),0);
   assert.ok((await page.locator('.owned-history').textContent()).includes('中文'));
  });
  await check('synthetic-stream-cancel-reconcile-and-dialog-draft-retention',async()=>{
   await page.getByLabel('验证消息',{exact:true}).fill('[slow]'+'x'.repeat(240));await page.locator('[data-owned="send"]').click();
   await page.waitForFunction(()=>!document.querySelector('[data-owned="cancel"]').disabled);await page.locator('[data-owned="cancel"]').click();await page.locator('.owned-status').filter({hasText:'aborted'}).waitFor();
   await page.locator('[data-owned="reconcile"]').click();await page.locator('.owned-status').filter({hasText:'aborted'}).waitFor();
   await page.getByLabel('验证消息',{exact:true}).fill('保留验证草稿');await page.locator('[data-owned="close"]').click();await page.locator('[data-owned-open]').click();assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'保留验证草稿');
   const b=await page.locator('.owned-agent-dialog').boundingBox(),v=await page.evaluate(()=>({w:innerWidth,h:innerHeight}));assert.ok(b.x>=0&&b.y>=0&&b.x+b.width<=v.w+1&&b.y+b.height<=v.h+1);
   await page.locator('[data-owned="disconnect"]').click();await page.locator('.owned-status').filter({hasText:'disconnected'}).waitFor();assert.equal(await page.locator('[data-owned="send"]').isDisabled(),true);
   assert.equal(await page.locator('.owned-agent-dialog').evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
   const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'owned-synthetic-ui.png'),Buffer.from(png,'base64'),{flag:'wx'});await page.locator('[data-owned="close"]').click();
  });
  await check('owned-Session-create-switch-drafts-context-and-reconnect',async()=>{
   await page.locator('[data-owned-open]').click();const dialog=page.locator('.owned-agent-dialog');
   const ready=async id=>{try{await page.waitForFunction(id=>{const d=document.querySelector('.owned-agent-dialog');return d?.querySelector('.owned-status').textContent.includes(' · connected · ')&&!d.querySelector('[data-owned="send"]').disabled&&(!id||d.querySelector('.owned-session').textContent===id);},id);}catch(e){const details=await page.evaluate(async()=>{const d=document.querySelector('.owned-agent-dialog');return{status:d.querySelector('.owned-status').textContent,selected:d.querySelector('.owned-session').textContent,disabled:d.querySelector('[data-owned="send"]').disabled,state:await window.workbench.ownedAgent('status')};});fs.writeFileSync(path.join(runDir,'session-wait-'+randomUUID()+'.json'),JSON.stringify({id,details},null,2),{flag:'wx'});throw e;}};
   await dialog.locator('[data-owned="connect"]').click();await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.phase==='connected'&&r.data.conversation.canSend;});
   await ready();const first=(await page.evaluate(()=>window.workbench.ownedAgent('status'))).data.selectedSessionId;
   const send=async text=>{const previous=(await page.evaluate(()=>window.workbench.ownedAgent('status'))).data.conversation.requestId;await page.getByLabel('验证消息',{exact:true}).fill(text);await dialog.locator('[data-owned="send"]').click();await waitState(async previous=>{const r=await window.workbench.ownedAgent('status');return r.data.conversation?.requestId!==previous&&r.data.conversation?.run==='completed'&&r.data.conversation.canSend;},previous);await ready();};
   await send('remember: session-one');await page.getByLabel('验证消息',{exact:true}).fill('会话一草稿');
   await page.getByLabel('新会话名称',{exact:true}).fill('会话二 <img src=x>');await dialog.locator('[data-owned="createSession"]').click();
   await waitState(async first=>{const r=await window.workbench.ownedAgent('status');return r.data.selectedSessionId!==first&&r.data.conversation?.canSend;},first);
   const second=(await page.evaluate(()=>window.workbench.ownedAgent('status'))).data.selectedSessionId;
   await ready(second);
   assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'');assert.equal(await dialog.locator('.owned-sessions img').count(),0);
   await send('remember: session-two');await page.getByLabel('验证消息',{exact:true}).fill('会话二草稿');
   await dialog.locator(`[data-owned-session="${first}"]`).click();await waitState(async id=>{const r=await window.workbench.ownedAgent('status');return r.data.selectedSessionId===id&&r.data.conversation?.canSend;},first);
   await ready(first);
   assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'会话一草稿');await send('[recall]');assert.equal(await dialog.locator('.owned-output').textContent(),'remember: session-one');
   await dialog.locator(`[data-owned-session="${second}"]`).click();await waitState(async id=>{const r=await window.workbench.ownedAgent('status');return r.data.selectedSessionId===id&&r.data.conversation?.canSend;},second);
   await ready(second);
   assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'会话二草稿');
   await dialog.locator('[data-owned="disconnect"]').click();await dialog.locator('[data-owned="connect"]').click();
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.phase==='connected'&&r.data.conversation.canSend;});
   await ready();
   await send('[recall]');assert.equal(await dialog.locator('.owned-output').textContent(),'remember: session-two');
   await page.getByLabel('验证消息',{exact:true}).fill('[slow]'+'x'.repeat(160));await dialog.locator('[data-owned="send"]').click();await waitState(async()=>!!(await window.workbench.ownedAgent('status')).data.conversation?.canCancel);
   assert.equal(await dialog.locator('[data-owned="createSession"]').isDisabled(),true);
   const refused=await page.evaluate(id=>window.workbench.ownedAgent('selectSession',{sessionId:id}),first);assert.equal(refused.error.code,'SERVICE_BUSY');
   await dialog.locator('[data-owned="cancel"]').click();await waitState(async()=>!!(await window.workbench.ownedAgent('status')).data.conversation?.canSend);
   const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'owned-sessions-ui.png'),Buffer.from(png,'base64'),{flag:'wx'});
   await dialog.locator('[data-owned="disconnect"]').click();await dialog.locator('[data-owned="close"]').click();
  });
  await check('model-config-memory-only-save-clear-and-IPC-redaction',async()=>{
   await page.locator('[data-model-open]').click();await page.getByLabel('模型 API 基础地址',{exact:true}).fill('https://model.invalid/v1');await page.getByLabel('模型名称',{exact:true}).fill('test-model');await page.getByLabel('模型 API 密钥',{exact:true}).fill('fake-test-secret');await page.getByRole('button',{name:'保存到本次进程',exact:true}).click();await page.locator('.model-config-status').filter({hasText:'已在内存保存'}).waitFor();assert.equal(await page.getByLabel('模型 API 密钥',{exact:true}).inputValue(),'');
   const r=await page.evaluate(()=>window.workbench.modelConfig('status'));assert.equal(r.data.configured,true);assert.ok(!JSON.stringify(r).includes('fake-test-secret'));assert.equal((await page.evaluate(()=>window.workbench.modelConfig('forWorker'))).ok,false);
   await page.locator('[data-model-close]').click();await page.locator('[data-real-open]').click();
   const realDialog=page.locator('.real-agent-dialog');await realDialog.locator('[data-owned="connect"]').click();await realDialog.locator('.owned-status').filter({hasText:'connected'}).waitFor();
   const mode=await page.evaluate(()=>window.workbench.realAgent('status'));assert.equal(mode.data.mode,'real-chat');assert.ok(!JSON.stringify(mode).includes('fake-test-secret'));assert.equal((await page.evaluate(()=>window.workbench.modelConfig('clear'))).error.code,'SERVICE_BUSY');
   await realDialog.locator('[data-owned="disconnect"]').click();await realDialog.locator('.owned-status').filter({hasText:'disconnected'}).waitFor();await realDialog.locator('[data-owned="close"]').click();await page.locator('[data-model-open]').click();
   await page.locator('[data-model-clear]').click();await page.locator('.model-config-status').filter({hasText:'尚未配置'}).waitFor();await page.locator('[data-model-close]').click();
   const denied=await app.evaluate(({ipcMain,BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return ipcMain._invokeHandlers.get('model-config:call')({sender:w.webContents,senderFrame:{url:w.webContents.getURL()}},'status');});assert.equal(denied.error.code,'PERMISSION_DENIED');
   const realDenied=await app.evaluate(({ipcMain,BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return ipcMain._invokeHandlers.get('real-agent:call')({sender:w.webContents,senderFrame:{url:w.webContents.getURL()}},'status');});assert.equal(realDenied.error.code,'PERMISSION_DENIED');
  });
  await check('only-cold-safe-methods-and-no-renderer-error',async()=>{assert.ok(host.requests.every(x=>['session/list','session/projections','session/page'].includes(x.method)));assert.deepEqual(errors,[]);});
 }catch(e){failure=String(e.stack||e);if(page&&!page.isClosed())await page.screenshot({path:path.join(runDir,'failure.png')}).catch(()=>{});}
 finally{if(app)await app.close().catch(()=>{});if(host)await host.close();}
 const sourceUnchangedDuringRun=JSON.stringify(sources)===JSON.stringify(hashes());
 const report={pass:!failure&&sourceUnchangedDuringRun,failure,sourceUnchangedDuringRun,results,sources,runDir,scope:'P5-01B-5A owned Session creation, switching, drafts, official synthetic context and reconnect; real host connect/disconnect without sending and read-only desktop regression; no original data or external model calls'};
 fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({pass:report.pass,evidence:path.join(runDir,'summary.json')},null,2));process.exitCode=report.pass?0:1;
})();
