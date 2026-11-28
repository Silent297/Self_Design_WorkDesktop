const {_electron}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const {root,prepare}=require('../p3/runtime.cjs'),{fixture}=require('../../tests/p5/fixture.cjs');
const runDir=path.join(root,'_work/p5',`p5-01b5b-desktop-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
const sourceFiles=['src/main/main.cjs','src/main/agent/gateway-peer.cjs','src/main/agent/desktop-agent.cjs','src/main/agent/request-journal.cjs','src/main/agent/controlled-conversation.cjs','src/preload/preload.cjs','src/renderer/agent.js','src/renderer/gateway-agent.js','src/renderer/owned-agent.js','src/renderer/notes.js','src/renderer/model-config.js','src/renderer/workspace.js','src/renderer/styles.css','tests/p5/fixture.cjs','tests/p5/agent.test.cjs','tests/p5/journal.test.cjs','tests/p5/journal-child.cjs','tests/p5/conversation.test.cjs','scripts/p5/verify-agent.cjs','scripts/p3/verify-layout.cjs','scripts/p3/verify-overall.cjs','package.json','dist/renderer.js'];
sourceFiles.push('src/main/agent/owned-conversation-service.cjs','tests/p5/service.test.cjs');
sourceFiles.push('src/main/agent/business-tools.cjs','tests/p5/business-tools.test.cjs','src/main/time/workbench.cjs','src/main/time/desktop.cjs','src/main/files/desktop-notes.cjs','src/main/files/notes.cjs');
sourceFiles.push('src/main/agent/approval-controller.cjs','tests/p5/approval.test.cjs','tests/p5/file-approval.test.cjs','tests/p5/file-kill-child.cjs','src/main/storage/database.cjs');
sourceFiles.push('src/main/agent/owned-desktop.cjs','tests/p5/owned-desktop.test.cjs');
sourceFiles.push('src/main/agent/recent-messages.cjs','tests/p5/recent.test.cjs');
sourceFiles.push('src/main/agent/close-gate.cjs','tests/p5/close.test.cjs');
sourceFiles.push('src/main/agent/model-config.cjs','src/main/agent/model-config-storage.cjs','tests/p5/model-config.test.cjs');
sourceFiles.push('src/main/agent/model-network.cjs','src/main/agent/runtime-secret.cjs','tests/p5/real-model.test.cjs');
sourceFiles.push('src/main/agent/session-catalog.cjs','src/main/agent/session-desktop.cjs','tests/p5/session-catalog.test.cjs','tests/p5/session-desktop.test.cjs');
sourceFiles.push(...['host-worker.cjs','host-storage.cjs','owned-host.cjs','official-runtime.cjs','empty-credentials.mjs','session-protocol.cjs','history-window.cjs','recovery-summary.cjs'].map(f=>'src/main/agent/'+f),'tests/p5/host.test.cjs','tests/p5/history.test.cjs','tests/p5/recovery.test.cjs');
sourceFiles.push('scripts/p5/pending-inbox-child.cjs');
const hashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')])),sources=hashes(),results=[];
let app,page,host,failure;
const waitState=async(fn,arg)=>{const deadline=Date.now()+15000;while(!await page.evaluate(fn,arg)){if(Date.now()>deadline)throw Error('async Agent state deadline');await new Promise(r=>setTimeout(r,25));}};
const waitStateLong=async(fn,arg,ms=45000)=>{const deadline=Date.now()+ms;while(!await page.evaluate(fn,arg)){if(Date.now()>deadline)throw Error('async Agent state long deadline');await new Promise(r=>setTimeout(r,25));}};
const localDate=()=>{const d=new Date(),weekday=(d.getDay()+6)%7,m=new Date(d);m.setDate(d.getDate()-weekday);const iso=x=>[x.getFullYear(),String(x.getMonth()+1).padStart(2,'0'),String(x.getDate()).padStart(2,'0')].join('-');return{today:iso(d),monday:iso(m)};};
// Test-only setup for the approved/no-execution product state. It writes the
// isolated profile DB directly; the review/withdraw actions under test still
// go through the real renderer -> preload -> main IPC path.
const seedApprovedProposal=async proposalId=>{
  const userData=await app.evaluate(({app})=>app.getPath('userData'));
  const db=new DatabaseSync(path.join(userData,'time-workbench.sqlite'));
  try{
    const row=db.prepare('SELECT id,revision,content_hash,session_id,semester_id FROM proposals WHERE id=?').get(proposalId);
    assert.ok(row,'proposal row exists');
    const source=db.prepare('SELECT * FROM proposal_sources WHERE proposal_id=?').get(proposalId);
    assert.ok(source,'proposal source exists');
    const approvalId=randomUUID(),executionsBefore=db.prepare('SELECT COUNT(*) AS n FROM executions').get().n;
    const now=new Date().toISOString();
    db.prepare("UPDATE proposals SET status='approved',approved_by='user',approved_at=? WHERE id=?").run(now,proposalId);
    db.prepare(`INSERT INTO approvals
      (id,proposal_id,revision,content_hash,review_digest,review_version,source_mode,source_host_id,
       source_session_id,source_semester_id,grant_generation,service_epoch,approval_source,approved_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(approvalId,row.id,row.revision,row.content_hash,
      'sha256:'+'b'.repeat(64),1,source.origin_mode,source.origin_host_id,source.origin_session_id,
      row.semester_id,Math.max(1,source.origin_generation),0,'test-seed',now);
    return {approvalId,executionsBefore,revision:row.revision,contentHash:row.content_hash};
  } finally {db.close();}
};
// Create a pending proposal through the real trusted workbench API on the
// isolated profile DB (test-only setup), so the UI case can seed the approved
// state without adding any production approve/debug IPC.
const createFixtureProposal=async title=>{
  const status=await page.evaluate(()=>window.workbench.businessTools('status',{mode:'synthetic-validation'}));
  assert.equal(status.ok,true,JSON.stringify(status));assert.equal(status.data.granted,true,JSON.stringify(status.data));
  const userData=await app.evaluate(({app})=>app.getPath('userData'));
  return app.evaluate(async (_electron,{dbPath,workbenchPath,sessionId,hostId,semesterId,title})=>{
    const {createTimeWorkbench}=process.mainModule.require(workbenchPath);
    const workbench=createTimeWorkbench({filename:dbPath});
    try{
      const agent=workbench.createAgent({sessionId,semesterIds:[semesterId],notePaths:[],
        source:{mode:'synthetic-validation',hostId,generation:1,serviceEpoch:0}});
      return agent.propose({semesterId,changes:[{entityType:'todo',op:'create',after:{title}}]});
    } finally {workbench.close();}
  },{dbPath:path.join(userData,'time-workbench.sqlite'),workbenchPath:path.join(root,'src/main/time/workbench.cjs'),
    sessionId:status.data.sessionId,hostId:status.data.hostId,semesterId:status.data.semesterId,title});
};
const createFileFixtureProposal=async({notesRoot,privateRoot,baseHash,after})=>{
  const status=await page.evaluate(()=>window.workbench.businessTools('status',{mode:'synthetic-validation'}));
  assert.equal(status.ok,true,JSON.stringify(status));assert.equal(status.data.granted,true,JSON.stringify(status.data));
  const userData=await app.evaluate(({app})=>app.getPath('userData'));
  return app.evaluate(async (_electron,{dbPath,workbenchPath,notesPath,notesRoot,privateRoot,sessionId,hostId,semesterId,baseHash,after})=>{
    const {createTimeWorkbench}=process.mainModule.require(workbenchPath);
    const {createNotes}=process.mainModule.require(notesPath);
    const notes=createNotes({root:notesRoot,privateRoot});
    const workbench=createTimeWorkbench({filename:dbPath,notesProvider:()=>notes});
    try{
      const agent=workbench.createAgent({sessionId,semesterIds:[semesterId],notePaths:['selected.md'],
        source:{mode:'synthetic-validation',hostId,generation:1,serviceEpoch:0}});
      return agent.propose({semesterId,changes:[{entityType:'file',path:'selected.md',op:'update',baseHash,after}]});
    } finally {workbench.close();}
  },{dbPath:path.join(userData,'time-workbench.sqlite'),workbenchPath:path.join(root,'src/main/time/workbench.cjs'),
    notesPath:path.join(root,'src/main/files/notes.cjs'),notesRoot,privateRoot,sessionId:status.data.sessionId,
    hostId:status.data.hostId,semesterId:status.data.semesterId,baseHash,after});
};
(async()=>{
 const check=async(name,fn)=>{await fn();results.push({name,pass:true});console.log('PASS '+name);};
 try{
  await check('Node-and-Electron-reader-and-controlled-conversation-tests',async()=>{
   for(const [name,exe,env]of [['node',process.execPath,{...process.env}],['electron',require('electron'),{...process.env,ELECTRON_RUN_AS_NODE:'1'}]]){
    if(name==='node')delete env.ELECTRON_RUN_AS_NODE;
    const r=spawnSync(exe,['--test','--test-reporter=tap','tests/p5/*.test.cjs'],{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:180000});
    fs.writeFileSync(path.join(runDir,name+'.tap'),(r.stdout||'')+(r.stderr||''),{flag:'wx'});assert.equal(r.status,0);assert.match(r.stdout,/# pass 187\b/);assert.match(r.stdout,/# fail 0\b/);
   }
  });
  const runtime=prepare(),env={...process.env,P3_USER_DATA:path.join(runDir,'profile')};delete env.ELECTRON_RUN_AS_NODE;
  host=await fixture();app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});page=await app.firstWindow();const errors=[];page.on('pageerror',()=>errors.push('renderer-pageerror'));
  await page.waitForFunction(()=>!document.querySelector('#app').inert);await page.locator('#home [data-action="preset"][data-id="agent"]').click();
  const view=mode=>page.locator(`[data-agent-view="${mode}"]`),gateway=view('gateway'),synthetic=view('synthetic'),real=view('real');
  const selectMode=async mode=>{await page.locator(`[data-agent-mode="${mode}"]`).click();await page.locator(`[data-agent-view="${mode}"]`).waitFor({state:'visible'});};
  const agentCommand=m=>gateway.locator(`[data-agent="${m}"]`).click(),agentStatus=()=>gateway.locator('.agent-status');
  const connectGateway=async()=>{await selectMode('gateway');await agentCommand('connection');await page.getByLabel('DSH 启动链接',{exact:true}).fill(host.url);await page.getByRole('button',{name:'连接并读取列表',exact:true}).click();await agentStatus().filter({hasText:'已连接'}).waitFor();};
  const ownedStatus=()=>page.evaluate(()=>window.workbench.ownedAgent('status'));
  const connectOwned=async()=>{await synthetic.locator('[data-owned="connect"]').click();await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.phase==='connected'&&r.data.conversation.canSend;});};
  await check('starts-unconnected-with-no-host-requests-and-denies-write-stream-IPC',async()=>{
   assert.equal(host.requests.length,0);
   await synthetic.locator('.owned-status').filter({hasText:' · disconnected · '}).waitFor({state:'attached'});
   await real.locator('.owned-status').filter({hasText:' · disconnected · '}).waitFor();
   const owned=await ownedStatus();assert.equal(owned.data.phase,'disconnected');assert.equal(owned.data.sessionList.length,0);
   await selectMode('gateway');await agentStatus().filter({hasText:'尚未连接'}).waitFor();
   const refused=await page.evaluate(async()=>Promise.all(['prompt','cancel','follow','approve','create'].map(m=>window.workbench.agent(m,{}))));assert.ok(refused.every(x=>!x.ok&&x.error.code==='PERMISSION_DENIED'));
   assert.equal(await gateway.getByRole('button',{name:'发送',exact:true}).isDisabled(),true);
   assert.equal(host.requests.length,0);
  });
  await check('explicit-local-connect-lists-metadata-without-selecting-or-activating-a-session',async()=>{
   await connectGateway();assert.equal(await gateway.locator('.agent-sessions button').count(),2);assert.deepEqual(host.requests.map(r=>r.method),['session/list']);assert.equal(await page.locator('.agent-connect-dialog').count(),0);
  });
  await check('selection-and-fixed-cursor-older-history-render-untrusted-content-as-text',async()=>{
   await gateway.locator('[data-session="session-one"]').click();await gateway.locator('.agent-messages article').nth(1).waitFor();assert.equal(await gateway.locator('.agent-messages img,.agent-sessions script').count(),0);assert.equal(await page.evaluate(()=>window.injected),undefined);
   await agentCommand('older');await gateway.locator('.agent-messages article').nth(3).waitFor();assert.equal(await gateway.getByRole('button',{name:'更早消息',exact:true}).isDisabled(),true);assert.equal(host.requests.at(-1).args.request.beforeSeq,2);
  });
  await check('Session-switch-retains-compose-draft-and-is-limited-to-listed-identities',async()=>{
   await page.getByLabel('对话草稿',{exact:true}).fill('本地未发送草稿');await gateway.locator('[data-session="session-two"]').click();await gateway.locator('.agent-selected').filter({hasText:'<script>合成会话二</script>'}).waitFor();
   assert.equal(await page.getByLabel('对话草稿',{exact:true}).inputValue(),'本地未发送草稿');const r=await page.evaluate(()=>window.workbench.agent('select',{id:'not-listed'}));assert.equal(r.error.code,'INVALID_SESSION');
  });
  await check('Agent-calendar-todos-layout-and-hide-maximize-sidebar-preserve-content',async()=>{
   const modules=await page.locator('#panels .module-panel').evaluateAll(ns=>ns.filter(n=>n.getClientRects().length).map(n=>n.dataset.module));assert.ok(['agent','calendar','todos'].every(x=>modules.includes(x)));
   await page.getByRole('button',{name:'折叠 Session 列表',exact:true}).click();assert.equal(await gateway.locator('.session-sidebar').isVisible(),false);await page.getByRole('button',{name:'展开 Session 列表',exact:true}).click();
   assert.equal(await gateway.locator('.session-sidebar').isVisible(),true);
   await page.getByRole('button',{name:'放大Agent',exact:true}).click();await page.keyboard.press('Escape');await page.getByRole('button',{name:'关闭Agent',exact:true}).click();await page.locator('nav [data-action="open"][data-id="agent"]').click();
   assert.equal(await page.getByLabel('对话草稿',{exact:true}).inputValue(),'本地未发送草稿');assert.equal(await page.locator('[data-agent-mode="gateway"]').getAttribute('aria-pressed'),'true');
  });
  await check('native-untrusted-frame-cannot-access-Agent-IPC',async()=>{
   const result=await app.evaluate(async({ipcMain,BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0],fn=ipcMain._invokeHandlers.get('agent:call');return fn({sender:win.webContents,senderFrame:{url:win.webContents.getURL()}},'status',{});});assert.equal(result.error.code,'PERMISSION_DENIED');
  });
  await check('bad-payload-retains-history-and-link-errors-never-show-credential',async()=>{
   host.setMode('malformed');await agentCommand('refresh');await agentStatus().filter({hasText:'UNSUPPORTED_SESSION'}).waitFor();assert.equal(await gateway.locator('.agent-messages article').count(),2);host.setMode('normal');
   await agentCommand('connection');await page.getByLabel('DSH 启动链接',{exact:true}).fill('http://example.com/?token=private-test-secret');await page.getByRole('button',{name:'连接并读取列表',exact:true}).click();await agentStatus().filter({hasText:'INVALID_ADDRESS'}).waitFor();assert.ok(!(await agentStatus().textContent()).includes('private-test-secret'));
   await connectGateway();await gateway.locator('[data-session="session-one"]').click();await gateway.locator('.agent-messages article').nth(1).waitFor();
  });
  await check('connection-loss-labels-cache-stale-and-disconnect-clears-history',async()=>{
   for(const peer of host.peers)peer.destroy();await agentStatus().filter({hasText:'缓存'}).waitFor();assert.equal(await gateway.locator('[data-agent="refresh"]').isDisabled(),true);assert.equal(await gateway.locator('.agent-messages article').count(),2);await agentCommand('disconnect');await agentStatus().filter({hasText:'尚未连接'}).waitFor();assert.equal(await gateway.locator('.agent-messages article').count(),0);
  });
  await check('820-window-125-percent-dialog-and-Agent-remain-operable',async()=>{
   await page.getByRole('button',{name:'放大Agent',exact:true}).click();await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setSize(820,600);w.webContents.setZoomFactor(1.25);});await agentCommand('connection');
   const b=await page.locator('.agent-connect-dialog').boundingBox(),viewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));assert.ok(b.x>=0&&b.y>=0&&b.x+b.width<=viewport.width+1&&b.y+b.height<=viewport.height+1);await page.getByRole('button',{name:'取消',exact:true}).click();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'agent-820-125.png'),Buffer.from(png,'base64'),{flag:'wx'});
  });
  await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setSize(1440,900);w.webContents.setZoomFactor(1);});await page.keyboard.press('Escape');await page.waitForTimeout(150);
  await check('owned-IPC-denies-untrusted-and-arbitrary-host-configuration',async()=>{
   const refused=await app.evaluate(async({ipcMain,BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return ipcMain._invokeHandlers.get('owned-agent:call')({sender:w.webContents,senderFrame:{url:w.webContents.getURL()}},'connect',{mode:'synthetic-validation'});});assert.equal(refused.error.code,'PERMISSION_DENIED');
   const r=await page.evaluate(()=>window.workbench.ownedAgent('connect',{mode:'synthetic-validation',root:'foreign'}));assert.equal(r.ok,false);assert.equal(r.data.phase,'disconnected');
   assert.equal((await page.evaluate(()=>window.workbench.ownedAgent('prompt',{}))).ok,false);
  });
  await check('explicit-synthetic-UI-connect-send-and-text-only-output',async()=>{
   await selectMode('synthetic');assert.equal((await ownedStatus()).data.phase,'disconnected');
   await page.getByLabel('验证消息',{exact:true}).fill('未连接合成草稿');
   await synthetic.locator('[data-owned="connect"]').click();await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.phase==='connected'&&r.data.selectedSessionId&&r.data.conversation.canSend;});await synthetic.locator('.owned-status').filter({hasText:' · connected · '}).waitFor();
   assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'未连接合成草稿');
   await page.getByLabel('验证消息',{exact:true}).fill('<img src=x onerror=alert(1)>中文');await synthetic.locator('[data-owned="send"]').click();
   await synthetic.locator('.owned-status').filter({hasText:'completed'}).waitFor();assert.equal(await synthetic.locator('.owned-output').textContent(),'synthetic: <img src=x onerror=alert(1)>中文');assert.equal(await synthetic.locator('.owned-output img').count(),0);
   assert.equal(await synthetic.locator('.owned-history article').count(),2);
   await synthetic.locator('[data-owned="disconnect"]').click();await synthetic.locator('.owned-status').filter({hasText:'disconnected'}).waitFor();
   await synthetic.locator('[data-owned="connect"]').click();await synthetic.locator('.owned-status').filter({hasText:' · connected · '}).waitFor();
   assert.equal(await synthetic.locator('.owned-history article').count(),2);assert.equal(await synthetic.locator('.owned-history img').count(),0);
   assert.ok((await synthetic.locator('.owned-history').textContent()).includes('中文'));
  });
  await check('synthetic-stream-cancel-reconcile-and-mode-hide-draft-retention',async()=>{
   await page.getByLabel('验证消息',{exact:true}).fill('[slow]'+'x'.repeat(240));await synthetic.locator('[data-owned="send"]').click();
   await page.waitForFunction(()=>!document.querySelector('[data-agent-view="synthetic"] [data-owned="cancel"]').disabled);await synthetic.locator('[data-owned="cancel"]').click();await synthetic.locator('.owned-status').filter({hasText:'aborted'}).waitFor();
   await synthetic.locator('[data-owned="reconcile"]').click();await synthetic.locator('.owned-status').filter({hasText:'aborted'}).waitFor();
   await page.getByLabel('验证消息',{exact:true}).fill('保留验证草稿');await selectMode('real');await selectMode('gateway');await selectMode('synthetic');assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'保留验证草稿');
   await page.getByRole('button',{name:'关闭Agent',exact:true}).click();await page.locator('nav [data-action="open"][data-id="agent"]').click();assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'保留验证草稿');
   const panel=await page.locator('[data-module="agent"]').boundingBox(),box=await synthetic.boundingBox();assert.ok(box.x>=panel.x-1&&box.y>=panel.y-1&&box.x+box.width<=panel.x+panel.width+1&&box.y+box.height<=panel.y+panel.height+1);
   assert.equal(await synthetic.locator('.agent-main').evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
   await synthetic.locator('[data-owned="disconnect"]').click();await synthetic.locator('.owned-status').filter({hasText:'disconnected'}).waitFor();assert.equal(await synthetic.locator('[data-owned="send"]').isDisabled(),true);
   const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'owned-synthetic-ui.png'),Buffer.from(png,'base64'),{flag:'wx'});
  });
  await check('owned-Session-create-switch-drafts-context-and-reconnect',async()=>{
   await selectMode('synthetic');
   const ready=async id=>{try{await waitState(async id=>{const r=await window.workbench.ownedAgent('status');return r.ok&&r.data.phase==='connected'&&r.data.conversation?.canSend&&(!id||r.data.selectedSessionId===id);},id);await synthetic.locator('.owned-status').filter({hasText:' · connected · '}).waitFor();}catch(e){const details=await page.evaluate(async()=>{const d=document.querySelector('[data-agent-view="synthetic"]');return{status:d.querySelector('.owned-status').textContent,selected:d.querySelector('.owned-session').textContent,disabled:d.querySelector('[data-owned="send"]').disabled,state:await window.workbench.ownedAgent('status')};});fs.writeFileSync(path.join(runDir,'session-wait-'+randomUUID()+'.json'),JSON.stringify({id,details},null,2),{flag:'wx'});throw e;}};
   await connectOwned();
   await ready();const first=(await page.evaluate(()=>window.workbench.ownedAgent('status'))).data.selectedSessionId;
   const send=async text=>{const previous=(await page.evaluate(()=>window.workbench.ownedAgent('status'))).data.conversation.requestId;await page.getByLabel('验证消息',{exact:true}).fill(text);await synthetic.locator('[data-owned="send"]').click();await waitState(async previous=>{const r=await window.workbench.ownedAgent('status');return r.data.conversation?.requestId!==previous&&r.data.conversation?.run==='completed'&&r.data.conversation.canSend;},previous);await ready();};
   await send('remember: session-one');await page.getByLabel('验证消息',{exact:true}).fill('会话一草稿');
   await synthetic.getByLabel('新会话名称',{exact:true}).fill('会话二 <img src=x>');await synthetic.locator('[data-owned="createSession"]').click();
   await waitState(async first=>{const r=await window.workbench.ownedAgent('status');return r.data.selectedSessionId!==first&&r.data.conversation?.canSend;},first);
   const second=(await page.evaluate(()=>window.workbench.ownedAgent('status'))).data.selectedSessionId;
   await ready(second);
   assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'');assert.equal(await synthetic.locator('.owned-sessions img').count(),0);
   await send('remember: session-two');await page.getByLabel('验证消息',{exact:true}).fill('会话二草稿');
   await synthetic.locator(`[data-owned-session="${first}"]`).click();await waitState(async id=>{const r=await window.workbench.ownedAgent('status');return r.data.selectedSessionId===id&&r.data.conversation?.canSend;},first);
   await ready(first);
   assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'会话一草稿');await send('[recall]');assert.equal(await synthetic.locator('.owned-output').textContent(),'remember: session-one');
   await synthetic.locator(`[data-owned-session="${second}"]`).click();await waitState(async id=>{const r=await window.workbench.ownedAgent('status');return r.data.selectedSessionId===id&&r.data.conversation?.canSend;},second);
   await ready(second);
   assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'会话二草稿');
   await synthetic.locator('[data-owned="disconnect"]').click();await synthetic.locator('.owned-status').filter({hasText:' · disconnected · '}).waitFor();await synthetic.locator('[data-owned="connect"]').click();
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.phase==='connected'&&r.data.conversation.canSend;});
   await ready();
   await send('[recall]');assert.equal(await synthetic.locator('.owned-output').textContent(),'remember: session-two');
   await page.getByLabel('验证消息',{exact:true}).fill('[slow]'+'x'.repeat(160));await synthetic.locator('[data-owned="send"]').click();await waitState(async()=>!!(await window.workbench.ownedAgent('status')).data.conversation?.canCancel);
   assert.equal(await synthetic.locator('[data-owned="createSession"]').isDisabled(),true);
   const refused=await page.evaluate(id=>window.workbench.ownedAgent('selectSession',{sessionId:id}),first);assert.equal(refused.error.code,'SERVICE_BUSY');
   await synthetic.locator('[data-owned="cancel"]').click();await waitState(async()=>!!(await window.workbench.ownedAgent('status')).data.conversation?.canSend);
   const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'owned-sessions-ui.png'),Buffer.from(png,'base64'),{flag:'wx'});
   await synthetic.locator('[data-owned="disconnect"]').click();await synthetic.locator('.owned-status').filter({hasText:'disconnected'}).waitFor();
  });
  await check('owned-history-UI-loads-bounded-older-pages-and-keeps-draft-and-scroll',async()=>{
   await selectMode('synthetic');
   if((await ownedStatus()).data.phase!=='connected')await connectOwned();
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.conversation?.canSend;});
   for(let i=0;i<55;i++){
    const text=i===0?'H'.repeat(9000):`history-${i}`;
    const result=await page.evaluate(async({requestId,text})=>window.workbench.ownedAgent('send',{requestId,text}),{requestId:randomUUID(),text});
    assert.equal(result.ok,true,JSON.stringify(result.error));
    try{await waitStateLong(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.conversation?.run==='completed'&&r.data.conversation?.canSend;});}
    catch(e){const state=await ownedStatus();fs.writeFileSync(path.join(runDir,'history-send-timeout.json'),JSON.stringify({i,state},null,2),{flag:'wx'});throw Error(`history send ${i} did not settle`);}
   }
   await page.getByLabel('验证消息',{exact:true}).fill('历史分页草稿');
   await synthetic.locator('[data-owned="disconnect"]').click();await synthetic.locator('.owned-status').filter({hasText:' · disconnected · '}).waitFor();
   await synthetic.locator('[data-owned="connect"]').click();
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.phase==='connected'&&r.data.conversation?.canLoadEarlier;});
   assert.equal(await synthetic.locator('.owned-history article').count(),50);
   const before=await synthetic.locator('.owned-history').evaluate(n=>({top:n.scrollTop,height:n.scrollHeight}));
   await synthetic.locator('[data-owned="loadEarlier"]').click();
   await page.waitForFunction(()=>document.querySelectorAll('[data-agent-view="synthetic"] .owned-history article').length>50);
   assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'历史分页草稿');
   const after=await synthetic.locator('.owned-history').evaluate(n=>({top:n.scrollTop,height:n.scrollHeight}));
   assert.ok(after.top>before.top,JSON.stringify({before,after}));
   let loads=1;
   while((await ownedStatus()).data.conversation?.canLoadEarlier&&loads<10){
    const count=await synthetic.locator('.owned-history article').count();
    await synthetic.locator('[data-owned="loadEarlier"]').click();
    await page.waitForFunction(n=>document.querySelectorAll('[data-agent-view="synthetic"] .owned-history article').length>n,count);
    assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),'历史分页草稿');loads++;
   }
   const state=(await ownedStatus()).data.conversation;assert.ok(state.messages.length>100);assert.equal(state.historyHasMore,false);
   const seqs=await synthetic.locator('.owned-history article').evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.seq)));
   assert.equal(new Set(seqs).size,seqs.length);assert.deepEqual(seqs,[...seqs].sort((a,b)=>a-b));
   assert.ok(await synthetic.locator('.owned-history-status').textContent().then(t=>t.includes('超长消息已截取')));
   assert.ok(await synthetic.locator('.owned-history article[data-truncated] small').first().textContent().then(t=>/原记录 \d+ 字符；显示开头 \d+ 字符与末尾 \d+ 字符。/.test(t)));
   assert.equal(await synthetic.locator('[data-owned="loadEarlier"]').isVisible(),false);
   const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'owned-history-ui.png'),Buffer.from(png,'base64'),{flag:'wx'});
   await synthetic.locator('[data-owned="disconnect"]').click();await synthetic.locator('.owned-status').filter({hasText:' · disconnected · '}).waitFor();
  });
  await check('model-config-save-remove-and-real-mode-IPC-boundary',async()=>{
   await selectMode('real');await page.locator('[data-model-open]').click();await page.getByLabel('显示名称',{exact:true}).fill('测试模型');await page.getByLabel('模型 API 基础地址',{exact:true}).fill('https://model.invalid/v1');await page.getByLabel('模型名称',{exact:true}).fill('test-model');await page.getByLabel('模型 API 密钥',{exact:true}).fill('fake-test-secret');await page.getByRole('button',{name:'保存模型',exact:true}).click();await page.locator('.model-config-status').filter({hasText:'模型已保存'}).waitFor();assert.equal(await page.getByLabel('模型 API 密钥',{exact:true}).inputValue(),'');
   const r=await page.evaluate(()=>window.workbench.modelConfig('status'));assert.equal(r.data.configured,true);assert.ok(!JSON.stringify(r).includes('fake-test-secret'));assert.equal((await page.evaluate(()=>window.workbench.modelConfig('forWorker'))).ok,false);
   await page.locator('[data-model-close]').click();
   try{await page.waitForFunction(()=>!document.querySelector('dialog[open]')&&!document.querySelector('.model-config-dialog'),null,{timeout:3000});}
   catch(e){const open=await page.locator('dialog[open]').evaluateAll(nodes=>nodes.map(n=>({className:n.className,html:n.outerHTML.slice(0,300)})));fs.writeFileSync(path.join(runDir,'open-dialog.json'),JSON.stringify(open,null,2),{flag:'wx'});throw e;}
   assert.equal(await page.locator('dialog[open]').count(),0);assert.equal(await page.locator('.model-config-dialog').count(),0);
   assert.ok((await real.locator('.owned-session-hint').textContent()).includes('不会恢复或续聊原 DSH 会话'));
   await page.getByLabel('模型消息',{exact:true}).fill('未连接模型草稿');
   await real.locator('[data-owned="connect"]').click();await waitState(async()=>{const r=await window.workbench.realAgent('status');return r.data.phase==='connected'&&r.data.selectedSessionId&&r.data.conversation.canSend;});await real.locator('.owned-status').filter({hasText:' · connected · '}).waitFor();
   assert.equal(await page.getByLabel('模型消息',{exact:true}).inputValue(),'未连接模型草稿');
   const mode=await page.evaluate(()=>window.workbench.realAgent('status'));assert.equal(mode.data.mode,'real-chat');assert.ok(!JSON.stringify(mode).includes('fake-test-secret'));assert.equal((await page.evaluate(()=>window.workbench.modelConfig('clear'))).error.code,'SERVICE_BUSY');
   const foreign=await page.evaluate(()=>window.workbench.realAgent('selectSession',{sessionId:'session-one'}));assert.equal(foreign.error.code,'INVALID_SESSION');
   await real.locator('[data-owned="disconnect"]').click();await real.locator('.owned-status').filter({hasText:'disconnected'}).waitFor();await page.locator('[data-model-open]').click();
   await page.locator('[data-model-clear]').click();await page.locator('[data-model-clear]').click();await page.locator('.model-config-status').filter({hasText:'尚未配置'}).waitFor();await page.locator('[data-model-close]').click();
   await page.waitForFunction(()=>!document.querySelector('dialog[open]')&&!document.querySelector('.model-config-dialog'),null,{timeout:3000});
   assert.equal(await page.locator('dialog[open]').count(),0);assert.equal(await page.locator('.model-config-dialog').count(),0);
   const denied=await app.evaluate(({ipcMain,BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return ipcMain._invokeHandlers.get('model-config:call')({sender:w.webContents,senderFrame:{url:w.webContents.getURL()}},'status');});assert.equal(denied.error.code,'PERMISSION_DENIED');
   const realDenied=await app.evaluate(({ipcMain,BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return ipcMain._invokeHandlers.get('real-agent:call')({sender:w.webContents,senderFrame:{url:w.webContents.getURL()}},'status');});assert.equal(realDenied.error.code,'PERMISSION_DENIED');
  });
  await check('same-screen-business-operation-and-slow-stream-across-mode-hide-maximize-narrow',async()=>{
   const {today,monday}=localDate();await selectMode('synthetic');if((await ownedStatus()).data.phase!=='connected')await connectOwned();
   const timeCommand=action=>page.locator(`[data-time="${action}"]`).first().click(),label=name=>page.getByLabel(name,{exact:true}),dialog=()=>page.locator('dialog[open]');
   await timeCommand('new-semester');await label('学期名称').fill('同屏合成学期');await label('首周周一').fill(monday);await dialog().getByRole('button',{name:'保存',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
   await timeCommand('todo-new');await label('名称').fill('同屏合成待办');await dialog().getByRole('button',{name:'保存',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
   await page.waitForFunction(async ({title,today})=>{const r=await window.workbench.time('snapshot',{today,sortBy:'priority'});return r.ok&&r.data.state.todos.some(t=>t.title===title);},{title:'同屏合成待办',today});
   const snapshot=await page.evaluate(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data,today);
   assert.ok(snapshot.state.todos.some(t=>t.title==='同屏合成待办'));
   await page.locator('.todo-row').filter({hasText:'同屏合成待办'}).waitFor();
   for(const id of ['agent','calendar','todos'])assert.equal(await page.locator(`[data-module="${id}"]`).isVisible(),true);
   assert.equal(await page.locator('#panels .module-panel:visible').count(),3);
   assert.ok(await synthetic.locator('.owned-status').filter({hasText:' · connected · '}).isVisible());
   let png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'same-screen-business.png'),Buffer.from(png,'base64'),{flag:'wx'});
   const text='[slow]'+'流'.repeat(800);await page.getByLabel('验证消息',{exact:true}).fill(text);await synthetic.locator('[data-owned="send"]').click();await waitState(async()=>!!(await window.workbench.ownedAgent('status')).data.conversation?.canCancel);
   const pending=(await ownedStatus()).data.conversation.requestId;
   const outputLength=async()=>(await synthetic.locator('.owned-output').textContent()).length;
   const assertStreamGrowing=async label=>{const a=await outputLength();await page.waitForTimeout(350);const b=await outputLength();assert.ok(b>a,`${label} output did not grow: ${a}->${b}`);const s=await page.evaluate(()=>window.workbench.ownedAgent('status'));assert.equal(s.data.conversation.requestId,pending,`${label} requestId changed`);assert.equal(s.data.conversation.canCancel,true,`${label} stream no longer active`);return b;};
   await selectMode('real');await assertStreamGrowing('hidden-real');
   await selectMode('gateway');const gatewayAfter=await assertStreamGrowing('hidden-gateway');
   await selectMode('synthetic');await page.waitForTimeout(350);
   const afterMode=(await outputLength());assert.ok(afterMode>gatewayAfter,`mode return ${gatewayAfter}->${afterMode}`);
   await page.getByRole('button',{name:'关闭Agent',exact:true}).click();assert.equal(await page.locator('#parking [data-module="agent"]').count(),1);
   const parkedAfter=await assertStreamGrowing('parked');assert.ok(parkedAfter>afterMode);
   await page.locator('nav [data-action="open"][data-id="agent"]').click();await page.getByRole('button',{name:'放大Agent',exact:true}).click();await page.keyboard.press('Escape');
   await page.waitForTimeout(350);
   const afterLayout=await outputLength();assert.ok(afterLayout>parkedAfter,`layout ${parkedAfter}->${afterLayout}`);
   assert.equal((await ownedStatus()).data.conversation.requestId,pending);assert.equal(await page.getByLabel('验证消息',{exact:true}).inputValue(),text);
   const metrics=await synthetic.locator('.agent-main').evaluate(n=>({cw:n.clientWidth,sw:n.scrollWidth}));assert.ok(metrics.sw<=metrics.cw+1);
   await page.waitForFunction(()=>!document.querySelector('[data-agent-view="synthetic"] [data-owned="cancel"]').disabled);
   await synthetic.locator('[data-owned="cancel"]').click();await waitState(async()=>!!(await window.workbench.ownedAgent('status')).data.conversation?.canSend);const canceled=(await ownedStatus()).data.conversation.requestId;await page.waitForTimeout(400);assert.equal((await ownedStatus()).data.conversation.requestId,canceled);
   await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setContentSize(872,580);w.webContents.setZoomFactor(1);});await page.waitForTimeout(200);
   await page.locator('#workspace [data-action="preset"][data-id="agent"]').click();await page.waitForTimeout(200);
   const panel=await page.locator('[data-module="agent"]').boundingBox();assert.ok(panel.width>=305&&panel.width<=312,JSON.stringify(panel));assert.ok(panel.height>=152&&panel.height<=164,JSON.stringify(panel));
   const narrow=await synthetic.locator('.agent-main').evaluate(n=>({cw:n.clientWidth,sw:n.scrollWidth,ch:n.clientHeight,sh:n.scrollHeight}));assert.ok(narrow.sw<=narrow.cw+1);assert.ok(narrow.sh>narrow.ch);
   await page.getByLabel('验证消息',{exact:true}).scrollIntoViewIfNeeded();assert.equal(await page.getByLabel('验证消息',{exact:true}).isVisible(),true);await synthetic.locator('[data-owned="send"]').scrollIntoViewIfNeeded();assert.equal(await synthetic.locator('[data-owned="send"]').isVisible(),true);
   const sendBox=await synthetic.locator('[data-owned="send"]').boundingBox();assert.ok(sendBox.x>=panel.x-1&&sendBox.x+sendBox.width<=panel.x+panel.width+1);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'narrow-307x150.png'),Buffer.from(png,'base64'),{flag:'wx'});
   await selectMode('real');const configOpen=real.locator('[data-model-open]');await configOpen.scrollIntoViewIfNeeded();assert.equal(await configOpen.isVisible(),true);const configBox=await configOpen.boundingBox();assert.ok(configBox.y>=panel.y-1&&configBox.y+configBox.height<=panel.y+panel.height+1,JSON.stringify({configBox,panel}));
   await configOpen.click();await page.locator('dialog[open]').waitFor();assert.equal(await page.locator('.model-config-dialog').count(),1);
   await page.getByLabel('显示名称',{exact:true}).fill('小窗口测试模型');await page.getByLabel('模型 API 基础地址',{exact:true}).fill('https://narrow.invalid/v1');await page.getByLabel('模型名称',{exact:true}).fill('narrow-test-model');await page.getByLabel('模型 API 密钥',{exact:true}).fill('narrow-fake-secret');await page.getByRole('button',{name:'保存模型',exact:true}).click();await page.locator('.model-config-status').filter({hasText:'模型已保存'}).waitFor();
   await page.locator('[data-model-close]').click();await page.waitForFunction(()=>!document.querySelector('dialog[open]')&&!document.querySelector('.model-config-dialog'),null,{timeout:3000});assert.equal(await page.locator('dialog[open]').count(),0);assert.equal(await page.locator('.model-config-dialog').count(),0);await selectMode('synthetic');
   await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setMinimumSize(320,400);w.setContentSize(390,800);w.webContents.setZoomFactor(1);});await page.waitForTimeout(250);
   await page.locator('#workspace [data-action="preset"][data-id="agent"]').click();await page.waitForTimeout(200);
   const mobilePanel=await page.locator('[data-module="agent"]').boundingBox();assert.ok(mobilePanel.height>=290&&mobilePanel.height<=310,JSON.stringify(mobilePanel));
   const mobile=await synthetic.locator('.agent-main').evaluate(n=>({cw:n.clientWidth,sw:n.scrollWidth,ch:n.clientHeight,sh:n.scrollHeight}));assert.ok(mobile.sw<=mobile.cw+1);assert.ok(mobile.sh>mobile.ch);
   await page.getByLabel('验证消息',{exact:true}).scrollIntoViewIfNeeded();assert.equal(await page.getByLabel('验证消息',{exact:true}).isVisible(),true);await synthetic.locator('[data-owned="send"]').scrollIntoViewIfNeeded();assert.equal(await synthetic.locator('[data-owned="send"]').isVisible(),true);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'mobile-300.png'),Buffer.from(png,'base64'),{flag:'wx'});
   await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setMinimumSize(820,600);w.setSize(1440,900);w.webContents.setZoomFactor(1);});await page.waitForTimeout(150);
  });
  await check('business-tools-authorization-and-unapproved-proposal-preview',async()=>{
   await selectMode('synthetic');
   const owned=await ownedStatus();assert.equal(owned.data.conversation.canSend,true);
   const today=new Date().toISOString().slice(0,10);
   const time=await page.evaluate(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data,today);
   assert.ok(time.state&&time.state.semester&&time.state.semester.id);
   const semesterId=time.state.semester.id, sessionId=owned.data.selectedSessionId;
   await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});});
   await synthetic.locator('[data-owned="authorizeTools"]').scrollIntoViewIfNeeded();await synthetic.locator('[data-owned="authorizeTools"]').click();
   await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted;});
   assert.ok((await synthetic.locator('.owned-auth-status').textContent()).includes('已授权'));
   assert.ok((await synthetic.locator('.owned-auth-status').textContent()).includes('未批准'));
   const args=JSON.stringify({semesterId,changes:[{entityType:'todo',op:'create',after:{title:'UI tool proposal'}}]});
   await page.getByLabel('验证消息',{exact:true}).fill(`[tool:time_propose_changes]${args}`);await synthetic.locator('[data-owned="send"]').click();
   await waitState(async()=>{const r=await window.workbench.businessTools('proposals',{mode:'synthetic-validation'});return r.ok&&r.data.proposals.length>0;});
   assert.ok((await synthetic.locator('.owned-proposals').textContent()).includes('未批准提案'));
   assert.equal(await synthetic.locator('.owned-proposals button').count(), 1);
   assert.equal((await synthetic.locator('.owned-proposals button').first().textContent()), '审核完整提案');
   const toolNegative = await page.evaluate(async()=>({ execute: await window.workbench.businessTools('execute',{mode:'synthetic-validation'}), tool: await window.workbench.businessTools('tool',{mode:'synthetic-validation'}) }));
   assert.equal(toolNegative.execute.error.code, 'INVALID_REQUEST'); assert.equal(toolNegative.tool.error.code, 'INVALID_REQUEST');

   assert.equal(await page.evaluate(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data.state.revision,today),time.state.revision);
   await synthetic.locator('[data-owned="disconnect"]').click();
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.phase==='disconnected';});
   await synthetic.locator('[data-owned="connect"]').click();
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.phase==='connected';});
   await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted===false;});
   assert.ok((await synthetic.locator('.owned-auth-status').textContent()).includes('未授权'));
  });
  await check('business-tools-electron-p4-notes-read-proposal-reauth',async()=>{
   const notesRoot=path.join(runDir,'business-notes');fs.mkdirSync(notesRoot,{recursive:true});
   fs.writeFileSync(path.join(notesRoot,'selected.md'),'NOTE_SECRET_SELECTED\n',{flag:'wx'});
   fs.writeFileSync(path.join(notesRoot,'unselected.md'),'NOTE_SECRET_UNSELECTED\n',{flag:'wx'});
   await app.evaluate(({dialog},paths)=>{dialog.showMessageBoxSync=()=>1;dialog.showOpenDialog=async(_parent,options)=>options.properties?.includes('openDirectory')?{canceled:false,filePaths:[paths.root]}:{canceled:false,filePaths:[paths.selected]};},{root:notesRoot,selected:path.join(notesRoot,'selected.md')});
   assert.equal((await page.evaluate(()=>window.workbench.notes('pick',{}))).ok,true);
   await selectMode('synthetic');
   await page.evaluate(()=>window.workbench.ownedAgent('disconnect'));
   await waitState(async()=>(await window.workbench.ownedAgent('status')).data.phase==='disconnected');
   const created=await page.evaluate(async id=>window.workbench.ownedAgent('createSession',{requestId:id,title:'P4 notes'}),randomUUID());
   assert.equal(created.ok,true);
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.phase==='connected'&&r.data.conversation?.canSend;});
   await synthetic.locator('[data-owned="authorizeTools"]').scrollIntoViewIfNeeded();await synthetic.locator('[data-owned="authorizeTools"]').click();
   await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted&&r.data.noteCount===1;});
   const semester=await page.evaluate(async()=>(await window.workbench.time('snapshot',{today:new Date().toISOString().slice(0,10),sortBy:'priority'})).data.state.semester.id);
   const sendTool=async text=>{await page.getByLabel('验证消息',{exact:true}).fill(text);await synthetic.locator('[data-owned="send"]').click();await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.conversation.canSend;});};
   await sendTool(`[tool:time_read_todos]{"semesterId":"${semester}"}`);
   await sendTool('[tool:notes_list]{}');
   await sendTool('[tool:notes_read]{"path":"selected.md"}');
   await sendTool('[tool:notes_read]{"path":"unselected.md"}');
   const afterReads=await synthetic.locator('.owned-output').textContent();
   assert.equal(afterReads.includes('NOTE_SECRET_SELECTED'),false);
   assert.equal(afterReads.includes('NOTE_SECRET_UNSELECTED'),false);
   const args=JSON.stringify({semesterId:semester,changes:[{entityType:'todo',op:'create',after:{title:'P4 notes proposal'}}]});
   await sendTool(`[tool:time_propose_changes]${args}`);
   const before=await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}));
   assert.equal(before.ok,true); assert.equal(before.data.proposals.length,1);
   const staleBefore=await page.evaluate(async()=>(await window.workbench.time('snapshot',{today:new Date().toISOString().slice(0,10),sortBy:'priority'})).data.state);
   const staleMutation=await page.evaluate(async()=>window.workbench.time('mutate',{semesterId:(await window.workbench.time('snapshot',{today:new Date().toISOString().slice(0,10),sortBy:'priority'})).data.state.semester.id,expectedRevision:(await window.workbench.time('snapshot',{today:new Date().toISOString().slice(0,10),sortBy:'priority'})).data.state.revision,idempotencyKey:crypto.randomUUID(),changes:[{entityType:'todo',op:'create',after:{title:'trusted stale fixture'}}]}));
   assert.equal(staleMutation.ok,true);
   await synthetic.locator('.owned-proposals').filter({hasText:'基础数据已变化'}).waitFor({timeout:5000});
   assert.ok((await synthetic.locator('.owned-proposals').textContent()).includes('需重新核对并修订'));
   await synthetic.screenshot({path:path.join(runDir,'business-tools-stale.png')});
   await synthetic.screenshot({path:path.join(runDir,'business-tools-pending.png')});
   await synthetic.locator('.owned-authorization').screenshot({path:path.join(runDir,'business-tools-authorization.png')});
   const proposalId=before.data.proposals[0].id;
   await synthetic.locator('[data-owned="disconnect"]').click();await waitState(async()=>(await window.workbench.ownedAgent('status')).data.phase==='disconnected');
   await synthetic.locator('[data-owned="connect"]').click();await waitState(async()=>(await window.workbench.ownedAgent('status')).data.phase==='connected');
   assert.equal((await page.evaluate(()=>window.workbench.businessTools('status',{mode:'synthetic-validation'}))).data.granted,false);
   await synthetic.locator('[data-owned="authorizeTools"]').click();
   await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted;});
   const reauthorized=await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}));
   assert.equal(reauthorized.ok,true); assert.equal(reauthorized.data.proposals.length,1); assert.equal(reauthorized.data.proposals[0].id,proposalId);
   await sendTool(`[tool:time_revise_proposal]{"id":"${proposalId}","expectedRevision":1,"changes":[{"entityType":"todo","op":"create","after":{"title":"P4 notes revised"}}]}`);
   const revised=await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}));
   assert.equal(revised.data.proposals[0].revision,2); assert.equal(revised.data.proposals[0].stale,false);
   assert.equal(await synthetic.locator('.owned-proposals button').count(),1);
   const denied=await page.evaluate(async()=>({execute:await window.workbench.businessTools('execute',{mode:'synthetic-validation'}),tool:await window.workbench.businessTools('tool',{mode:'synthetic-validation'})}));
   assert.equal(denied.execute.error.code,'INVALID_REQUEST'); assert.equal(denied.tool.error.code,'INVALID_REQUEST');
  });
  await check('business-tools-full-review-execute-calendar-refresh-and-precise-undo',async()=>{
   await selectMode('synthetic');if((await ownedStatus()).data.phase!=='connected')await connectOwned();
   await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});});
   let state=await page.evaluate(()=>window.workbench.businessTools('status',{mode:'synthetic-validation'}));
   if(!state.data.granted){await synthetic.locator('[data-owned="authorizeTools"]').click();await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted;});}
   const today=localDate().today;
   const snapshot=async()=>page.evaluate(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data,today);
   let current=await snapshot();const semesterId=current.state.semester.id;
   const template=await page.evaluate(async({semesterId,revision})=>window.workbench.time('mutate',{semesterId,expectedRevision:revision,idempotencyKey:crypto.randomUUID(),changes:[{entityType:'todo',op:'create',after:{title:'P5-03 审核模板'}}]}),{semesterId,revision:current.state.revision});
   assert.equal(template.ok,true,JSON.stringify(template));
   const todoId=template.data.changes[0].entityId;
   // The template mutation advanced the business revision; authorize the exact
   // revision the model proposal must be reviewed against.
   await synthetic.locator('[data-owned="authorizeTools"]').click();
   await waitState(async revision=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted&&r.data.revision===revision;},(await snapshot()).state.revision);
   current=await snapshot();const todo=current.state.todos.find(item=>item.id===todoId),date=current.dates[0];
   const args=JSON.stringify({semesterId,changes:[
    {entityType:'todo',entityId:todoId,op:'update',baseVersion:todo.version,after:{title:'P5-03 执行批次'}},
    {entityType:'schedule',op:'create',after:{todoId,date,startPeriod:8,endPeriod:9}},
   ]});
   const existingIds=(await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}))).data.proposals.map(p=>p.id);
   await page.getByLabel('验证消息',{exact:true}).fill(`[tool:time_propose_changes]${args}`);await synthetic.locator('[data-owned="send"]').click();
   await waitState(async ids=>{const r=await window.workbench.businessTools('proposals',{mode:'synthetic-validation'});return r.ok&&r.data.proposals.some(p=>!ids.includes(p.id));},existingIds);
   const pending=(await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}))).data.proposals.find(p=>!existingIds.includes(p.id));
   await page.waitForTimeout(300);
   await page.evaluate(id=>document.querySelector(`[data-agent-view="synthetic"] .owned-proposals [data-owned="reviewProposal"][data-id="${id}"]`).click(),pending.id);
   await synthetic.locator('.owned-review-card').waitFor();
   const reviewText=await synthetic.locator('.owned-review-card').textContent();
   assert.ok(reviewText.includes('完整 canonical 哈希'),reviewText.slice(0,300));
   assert.ok(reviewText.includes(pending.canonicalContentHash));
   assert.ok(reviewText.includes('before:')&&reviewText.includes('after:'));
   assert.ok(reviewText.includes('未知耗时'));
   assert.equal(await synthetic.locator('.owned-review-change').count(),2);
   const beforeRevision=(await snapshot()).state.revision;
   await synthetic.locator('.owned-review-actions [data-owned="approveExecute"]').click();
   await page.waitForFunction(async({revision,title,today})=>{const s=await window.workbench.time('snapshot',{today,sortBy:'priority'});return s.ok&&s.data.state.revision>revision&&s.data.state.todos.some(t=>t.title===title);},{revision:beforeRevision,title:'P5-03 执行批次',today});
   await page.locator('.todo-row').filter({hasText:'P5-03 执行批次'}).waitFor();
   await page.locator('.calendar-block').filter({hasText:'P5-03 执行批次'}).waitFor();
   await synthetic.locator('.owned-executions').filter({hasText:'已执行时间批次'}).waitFor();
   const executedRevision=(await snapshot()).state.revision;
   await synthetic.locator('[data-owned="revokeTools"]').click();
   await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted===false;});
   await synthetic.locator('.owned-executions').filter({hasText:'已执行时间批次'}).waitFor();
   assert.equal(await synthetic.locator('.owned-executions [data-owned="undoPreview"]').count(),1);
   await synthetic.locator('.owned-executions [data-owned="undoPreview"]').first().click();
   await synthetic.locator('.owned-undo').waitFor();
   assert.ok((await synthetic.locator('.owned-undo').textContent()).includes('可恢复'));
   await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;});
   await synthetic.locator('.owned-undo [data-owned="undoConfirm"]').click();
   await page.waitForFunction(async({revision,id,today})=>{const s=await window.workbench.time('snapshot',{today,sortBy:'priority'});return s.ok&&s.data.state.revision>revision&&s.data.state.todos.find(t=>t.id===id)?.title==='P5-03 审核模板'&&!s.data.state.schedules.some(x=>x.todoId===id);},{revision:executedRevision,id:todoId,today});
   assert.equal(await page.locator('.calendar-block').filter({hasText:'P5-03 执行批次'}).count(),0);
   assert.equal((await page.locator('.todo-row').filter({hasText:'P5-03 审核模板'}).count())>=1,true);
   assert.equal((await page.evaluate(()=>window.workbench.businessTools('status',{mode:'synthetic-validation'}))).data.granted,false);
   const deniedReview=await page.evaluate(id=>window.workbench.businessTools('review',{mode:'synthetic-validation',proposalId:id}),pending.id);
   assert.equal(deniedReview.error.code,'PERMISSION_DENIED');
   const beforeTool=await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}));
   assert.equal(beforeTool.data.granted,false);
   await page.getByLabel('验证消息',{exact:true}).fill(`[tool:time_propose_changes]${JSON.stringify({semesterId,changes:[{entityType:'todo',op:'create',after:{title:'P5-03 撤权后模型提案'}}]})}`);
   await synthetic.locator('[data-owned="send"]').click();
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.data.conversation.canSend;});
   const afterTool=await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}));
   assert.equal(afterTool.data.granted,false);assert.equal(afterTool.data.proposals.length,0);
   assert.ok(!(await snapshot()).state.todos.some(t=>t.title==='P5-03 撤权后模型提案'));
   const forged=await page.evaluate(()=>window.workbench.businessTools('review',{mode:'synthetic-validation',proposalId:'x',approved:true}));
   assert.equal(forged.error.code,'INVALID_REQUEST');
   // Stale review: an external business revision change invalidates the human
   // review before native confirmation; no business data may be written.
   await synthetic.locator('[data-owned="authorizeTools"]').click();
   await waitState(async revision=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted&&r.data.revision===revision;},(await snapshot()).state.revision);
   current=await snapshot();
   const args2=JSON.stringify({semesterId,changes:[{entityType:'todo',entityId:todoId,op:'update',baseVersion:current.state.todos.find(t=>t.id===todoId).version,after:{title:'P5-03 过期审核'}}]});
   const staleIds=(await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}))).data.proposals.map(p=>p.id);
   await page.getByLabel('验证消息',{exact:true}).fill(`[tool:time_propose_changes]${args2}`);await synthetic.locator('[data-owned="send"]').click();
   await waitState(async ids=>{const r=await window.workbench.businessTools('proposals',{mode:'synthetic-validation'});return r.ok&&r.data.proposals.some(p=>!ids.includes(p.id));},staleIds);
   const staleProposal=(await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}))).data.proposals.find(p=>!staleIds.includes(p.id));
   await page.waitForTimeout(300);
   await page.evaluate(id=>document.querySelector(`[data-agent-view="synthetic"] .owned-proposals [data-owned="reviewProposal"][data-id="${id}"]`).click(),staleProposal.id);await synthetic.locator('.owned-review-card').waitFor();
   current=await snapshot();
   const external=await page.evaluate(async({semesterId,revision})=>window.workbench.time('mutate',{semesterId,expectedRevision:revision,idempotencyKey:crypto.randomUUID(),changes:[{entityType:'todo',op:'create',after:{title:'P5-03 外部修订'}}]}),{semesterId,revision:current.state.revision});
   assert.equal(external.ok,true,JSON.stringify(external));
   await synthetic.locator('.owned-review-actions [data-owned="approveExecute"]').click();
   await synthetic.locator('.owned-status').filter({hasText:'REVIEW_STALE'}).waitFor();
   const unchanged=(await snapshot()).state.todos.find(t=>t.id===todoId);
   assert.equal(unchanged.title,'P5-03 审核模板');
   assert.ok(!(await page.locator('.todo-row').allTextContents()).join(' ').includes('P5-03 过期审核'));
   const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'p5-03-review-execute-undo.png'),Buffer.from(png,'base64'),{flag:'wx'});
  });
  await check('business-tools-approved-history-time-withdraw-via-main',async()=>{
   await selectMode('synthetic');if((await ownedStatus()).data.phase!=='connected')await connectOwned();
   await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});});
   const today=localDate().today,snapshot=async()=>page.evaluate(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data,today);
   const before=await snapshot(),semesterId=before.state.semester.id;
   await synthetic.locator('[data-owned="authorizeTools"]').click();
   await waitState(async revision=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted&&r.data.revision===revision;},before.state.revision);
   await page.waitForFunction(()=>!document.querySelector('[data-agent-view="synthetic"] [data-owned="send"]').disabled);
   const proposalResult=await createFixtureProposal('P5-04 approved history withdraw');
   assert.equal(proposalResult.ok,true,JSON.stringify(proposalResult));
   const proposal=proposalResult.data;
   const seeded=await seedApprovedProposal(proposal.id);
   const negatives=await page.evaluate(()=>Promise.all([
     window.workbench.businessTools('withdraw',{mode:'synthetic-validation',proposalId:'x'}),
     window.workbench.businessTools('withdraw',{mode:'synthetic-validation',proposalId:'x',reviewId:'r',extra:1}),
     window.workbench.businessTools('review',{mode:'synthetic-validation',proposalId:'x',reviewId:'r'})
   ]));
   assert.ok(negatives.every(r=>!r.ok&&r.error.code==='INVALID_REQUEST'),JSON.stringify(negatives));
   await synthetic.locator('[data-owned="authorizeTools"]').click();
   await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted;});
   const readHistory=async()=>page.evaluate(()=>window.workbench.businessTools('history',{mode:'synthetic-validation'}));
   let history=await readHistory();
   if(!history.ok||!history.data.proposals.some(item=>item.id===proposal.id)){
     const status=await page.evaluate(()=>window.workbench.businessTools('status',{mode:'synthetic-validation'}));
     fs.writeFileSync(path.join(runDir,'approved-history-debug.json'),JSON.stringify({proposal,seeded,status,history},null,2),{flag:'wx'});
   }
   assert.equal(history.ok,true,JSON.stringify(history));
   const entry=history.data.proposals.find(item=>item.id===proposal.id);
   assert.ok(entry,'approved proposal must appear in human history');
   assert.equal(entry.status,'approved');assert.equal(entry.executionId,null);
   await synthetic.locator('.owned-executions').filter({hasText:'已批准待执行'}).waitFor();
   assert.equal((await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}))).data.proposals.some(p=>p.id===proposal.id),false);
   const card=synthetic.locator(`.owned-executions [data-owned="reviewProposal"][data-id="${proposal.id}"]`);
   assert.equal(await card.count(),1);assert.ok((await card.locator('..').textContent()).includes('审核/撤回'));
   await app.evaluate(({dialog})=>{globalThis.__withdrawNativeCount=0;dialog.showMessageBoxSync=()=>{globalThis.__withdrawNativeCount++;return 1;};});
   await card.click();await synthetic.locator('.owned-review-card').waitFor();
   assert.ok((await synthetic.locator('.owned-review-card').textContent()).includes('状态 approved'));
   await synthetic.locator('.owned-review-actions [data-owned="withdrawApproval"]').click();
   await synthetic.locator('.owned-status').filter({hasText:'已撤回批准'}).waitFor();
   assert.equal(await app.evaluate(()=>globalThis.__withdrawNativeCount),1);
   const after=await snapshot();
   assert.equal(after.state.revision,before.state.revision);
   assert.ok(!after.state.todos.some(todo=>todo.title==='P5-04 approved history withdraw'));
   assert.ok((await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}))).data.proposals.some(p=>p.id===proposal.id));
   const userData=await app.evaluate(({app})=>app.getPath('userData'));
   const db=new DatabaseSync(path.join(userData,'time-workbench.sqlite'));
   try {
     assert.equal(db.prepare('SELECT status FROM proposals WHERE id=?').get(proposal.id).status,'pending');
     assert.equal(db.prepare('SELECT execution_id FROM approvals WHERE id=?').get(seeded.approvalId).execution_id,'superseded');
     assert.equal(db.prepare('SELECT COUNT(*) AS n FROM executions').get().n,seeded.executionsBefore);
     assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='withdraw_approval' AND target_id=?").get(proposal.id).n,1);
   } finally {db.close();}
   await page.getByLabel('验证消息',{exact:true}).fill(`[tool:time_revise_proposal]${JSON.stringify({id:proposal.id,expectedRevision:proposal.revision,changes:[{entityType:'todo',op:'create',after:{title:'P5-04 approved history revised'}}]})}`);
   await synthetic.locator('[data-owned="send"]').click();
   await waitState(async id=>{const r=await window.workbench.businessTools('proposals',{mode:'synthetic-validation'});return r.ok&&r.data.proposals.some(p=>p.id===id&&p.revision===2);},proposal.id);
   assert.equal((await snapshot()).state.revision,before.state.revision);
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.ok&&r.data.conversation?.canSend;});
  });
  await check('business-tools-notes-clean-checkpoint-refresh-and-undo',async()=>{
   const notesRoot=path.join(runDir,'p5-04-clean-checkpoint');fs.mkdirSync(notesRoot,{recursive:true});
   fs.writeFileSync(path.join(notesRoot,'selected.md'),'# clean base\n',{flag:'wx'});
   await app.evaluate(({dialog},parts)=>{dialog.showMessageBoxSync=()=>1;dialog.showOpenDialog=async(_p,o)=>o.properties?.includes('openDirectory')?{canceled:false,filePaths:[parts.root]}:{canceled:false,filePaths:[parts.selected]};},{root:notesRoot,selected:path.join(notesRoot,'selected.md')});
   await page.locator('nav [data-action="open"][data-id="notes"]').click();
   await page.locator('[data-note="pick"]').click();
   await page.locator('.notes-tree button[data-path="selected.md"]').waitFor({timeout:10000});
   await page.locator('.notes-tree button[data-path="selected.md"]').click();
   await page.locator('.notes-path').filter({hasText:'selected.md'}).waitFor();
   assert.ok((await page.locator('.notes-editor .cm-content').first().textContent()).includes('# clean base'));
   assert.equal(await page.locator('.notes-path').filter({hasText:'未保存'}).count(),0);
   const token=(await page.evaluate(()=>window.workbench.notes('status',{}))).data.token;
   const current=await page.evaluate(t=>window.workbench.notes('read',{token:t,path:'selected.md'}),token);
   await page.evaluate(({t,baseHash,baseBody})=>window.workbench.notes('checkpoint',{token:t,path:'selected.md',baseHash,baseBody,body:'# persisted draft\n'}),{t:token,baseHash:current.data.sha256,baseBody:current.data.body});
   await page.evaluate(t=>window.workbench.notes('draft',{token:t,dirty:false}),token);
   assert.ok((await page.evaluate(t=>window.workbench.notes('checkpoints',{token:t}),token)).data.some(row=>row.path==='selected.md'));
   if(!(await synthetic.isVisible()))await page.locator('nav [data-action="open"][data-id="agent"]').click();
   await selectMode('synthetic');if((await ownedStatus()).data.phase!=='connected')await connectOwned();
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.ok&&r.data.conversation?.canSend;});
   let status=await page.evaluate(()=>window.workbench.businessTools('status',{mode:'synthetic-validation'}));
   if(status.data.granted){await synthetic.locator('[data-owned="revokeTools"]').click();await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted===false;});}
   await synthetic.locator('[data-owned="authorizeTools"]').click();
   try {
     await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted&&r.data.noteCount>=1;});
   } catch(error) {
     const debug=await page.evaluate(async()=>({status:await window.workbench.businessTools('status',{mode:'synthetic-validation'}),notes:await window.workbench.notes('status',{}),owned:await window.workbench.ownedAgent('status'),message:document.querySelector('[data-agent-view="synthetic"] .owned-status')?.textContent}));
     fs.writeFileSync(path.join(runDir,'clean-authorize-debug.json'),JSON.stringify(debug,null,2),{flag:'wx'});
     throw error;
   }
   const existingIds=(await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}))).data.proposals.map(p=>p.id);
   await page.getByLabel('验证消息',{exact:true}).fill(`[tool:notes_propose_changes]${JSON.stringify({files:[{path:'selected.md',after:'# clean after\n'}]})}`);
   await synthetic.locator('[data-owned="send"]').click();
   await waitState(async ids=>{const r=await window.workbench.businessTools('proposals',{mode:'synthetic-validation'});return r.ok&&r.data.proposals.some(p=>!ids.includes(p.id));},existingIds);
   const pending=(await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}))).data.proposals.find(p=>!existingIds.includes(p.id));
   await page.waitForTimeout(250);
   await page.evaluate(id=>document.querySelector(`[data-agent-view="synthetic"] .owned-proposals [data-owned="reviewProposal"][data-id="${id}"]`).click(),pending.id);
   await synthetic.locator('.owned-review-actions [data-owned="approveExecute"]').click();
   await page.waitForFunction(async t=>{const r=await window.workbench.notes('read',{token:t,path:'selected.md'});return r.ok&&r.data.body==='# clean after\n';},token);
   assert.ok((await page.locator('.notes-editor .cm-content').first().textContent()).includes('# clean base'));
   assert.ok((await page.evaluate(t=>window.workbench.notes('checkpoints',{token:t}),token)).data.some(row=>row.path==='selected.md'));
   assert.ok((await page.locator('.notes-recovery').first().textContent()).includes('1 份'));
   assert.ok((await page.locator('.notes-external').first().textContent()).includes('草稿'));
   await page.evaluate(t=>window.workbench.notes('dropDraft',{token:t,path:'selected.md'}),token);
   await page.locator('nav [data-action="open"][data-id="notes"]').click();
   // Re-selecting the current file preserves its editor; explicitly reload saved bytes.
   await page.locator('[data-note="reload"]').click();
   await page.waitForFunction(async t=>{const r=await window.workbench.notes('read',{token:t,path:'selected.md'});return r.ok&&r.data.body==='# clean after\n';},token);
   try{await page.waitForFunction(()=>[...document.querySelectorAll('.notes-editor .cm-content')].some(el=>el.offsetParent!==null&&el.textContent.includes('# clean after')));}catch(e){console.error('CLEAN_DOM',await page.locator('.notes-editor .cm-content:visible').textContent(),await page.locator('.notes-path:visible').textContent(),await page.locator('.notes-status:visible').textContent(),(await page.evaluate(t=>window.workbench.notes('read',{token:t,path:'selected.md'}),token)).data.body,await page.evaluate(()=>[...document.querySelectorAll('.notes-editor .cm-content')].map(el=>[el.offsetParent!==null,el.textContent])));throw e;}
   if(!(await synthetic.isVisible()))await page.locator('nav [data-action="open"][data-id="agent"]').click();
   await synthetic.locator('.owned-executions [data-owned="undoPreview"]').first().click();
   await synthetic.locator('.owned-undo').waitFor();
   await synthetic.locator('.owned-undo [data-owned="undoConfirm"]').click();
   await page.waitForFunction(async t=>{const r=await window.workbench.notes('read',{token:t,path:'selected.md'});return r.ok&&r.data.body==='# clean base\n';},token);
   // Agent actions may hide the notes pane; its retained editor must still refresh.
   await page.waitForFunction(()=>[...document.querySelectorAll('.notes-editor .cm-content')].some(el=>el.textContent.includes('# clean base')));
   await page.locator('nav [data-action="open"][data-id="notes"]').click();
   await page.waitForFunction(()=>[...document.querySelectorAll('.notes-editor .cm-content')].some(el=>el.offsetParent!==null&&el.textContent.includes('# clean base')));
  });
  await check('business-tools-notes-review-execute-draft-and-refresh',async()=>{
   const notesRoot=path.join(runDir,'p5-04-notes');fs.mkdirSync(notesRoot,{recursive:true});
   fs.writeFileSync(path.join(notesRoot,'selected.md'),'# P5-04 before\n',{flag:'wx'});
   await app.evaluate(({dialog},parts)=>{dialog.showMessageBoxSync=()=>1;dialog.showOpenDialog=async(_p,o)=>o.properties?.includes('openDirectory')?{canceled:false,filePaths:[parts.root]}:{canceled:false,filePaths:[parts.selected]};},{root:notesRoot,selected:path.join(notesRoot,'selected.md')});
   await page.locator('nav [data-action="open"][data-id="notes"]').click();
   await page.locator('[data-note="pick"]').click();
   await page.locator('.notes-tree button[data-path="selected.md"]').waitFor({timeout:10000});
   await page.locator('.notes-tree button[data-path="selected.md"]').click();
   await page.locator('.notes-path').filter({hasText:'selected.md'}).waitFor();
   const editor=page.locator('.notes-editor .cm-content');await editor.click();await page.keyboard.press('Control+A');await page.keyboard.insertText('P5-04 draft keep\n');
   await page.locator('.notes-path').filter({hasText:'未保存'}).waitFor();
   const beforeDisk=fs.readFileSync(path.join(notesRoot,'selected.md'));
   if(!(await synthetic.isVisible()))await page.locator('nav [data-action="open"][data-id="agent"]').click();
   await selectMode('synthetic');if((await ownedStatus()).data.phase!=='connected')await connectOwned();
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.ok&&r.data.conversation?.canSend;});
   let status=await page.evaluate(()=>window.workbench.businessTools('status',{mode:'synthetic-validation'}));
   if(status.data.granted){await synthetic.locator('[data-owned="revokeTools"]').click();await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted===false;});}
   await synthetic.locator('[data-owned="authorizeTools"]').click();
   await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted&&r.data.noteCount>=1;});
   const existingIds=(await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}))).data.proposals.map(p=>p.id);
   await page.getByLabel('验证消息',{exact:true}).fill(`[tool:notes_propose_changes]${JSON.stringify({files:[{path:'selected.md',after:'# P5-04 after\n'}]})}`);
   await synthetic.locator('[data-owned="send"]').click();
   await waitState(async ids=>{const r=await window.workbench.businessTools('proposals',{mode:'synthetic-validation'});return r.ok&&r.data.proposals.some(p=>!ids.includes(p.id));},existingIds);
   const pending=(await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}))).data.proposals.find(p=>!existingIds.includes(p.id));
   await page.waitForTimeout(250);
   await page.evaluate(id=>document.querySelector(`[data-agent-view="synthetic"] .owned-proposals [data-owned="reviewProposal"][data-id="${id}"]`).click(),pending.id);
   await synthetic.locator('.owned-review-files').waitFor();
   const fileReview=await synthetic.locator('.owned-review-files').textContent();
   assert.ok(fileReview.includes('selected.md')&&fileReview.includes('BOM')&&fileReview.includes('before:'));
   const reviewCard=(await synthetic.locator('.owned-review-card').textContent());
   assert.ok(reviewCard.includes('笔记根')&&reviewCard.includes('noteScopeDigest'));
   await synthetic.locator('.owned-review-actions [data-owned="approveExecute"]').click();
   await page.waitForFunction(async()=>{const s=await window.workbench.notes('status',{});if(!s.ok||!s.data.connected)return false;const r=await window.workbench.notes('read',{token:s.data.token,path:'selected.md'});return r.ok&&r.data.body==='# P5-04 after\n';});
   await page.waitForFunction(()=>document.querySelector('.notes-external')?.textContent.includes('原文件已被外部修改'));
   assert.ok((await editor.textContent()).includes('P5-04 draft keep'));
   assert.notDeepEqual(fs.readFileSync(path.join(notesRoot,'selected.md')),beforeDisk);
   assert.equal((await page.evaluate(()=>window.workbench.businessTools('status',{mode:'synthetic-validation'}))).data.granted,true);
   await synthetic.locator('.owned-executions [data-owned="undoPreview"]').waitFor();
   await synthetic.locator('.owned-executions [data-owned="undoPreview"]').first().click();
   await synthetic.locator('.owned-undo').waitFor();
   assert.ok((await synthetic.locator('.owned-undo').textContent()).includes('selected.md'));
   await synthetic.locator('.owned-undo [data-owned="undoConfirm"]').click();
   await page.waitForFunction(async()=>{const st=await window.workbench.notes('status',{});const r=await window.workbench.notes('read',{token:st.data.token,path:'selected.md'});return r.ok&&r.data.body==='# P5-04 before\n';});
   assert.ok((await editor.textContent()).includes('P5-04 draft keep'));
   await synthetic.locator('.owned-executions [data-owned="checkReceipt"]').first().click();
   await synthetic.locator('.owned-status').filter({hasText:'持久记录显示该批次已撤销'}).waitFor();
   if(!(await synthetic.isVisible()))await page.locator('nav [data-action="open"][data-id="agent"]').click();
  });
  await check('business-tools-approved-file-conflict-history-withdraw',async()=>{
   const notesRoot=path.join(runDir,'p5-04-approved-file');fs.mkdirSync(notesRoot,{recursive:true});
   fs.writeFileSync(path.join(notesRoot,'selected.md'),'# approved file base\\n',{flag:'wx'});
   await app.evaluate(({dialog},parts)=>{dialog.showMessageBoxSync=()=>1;dialog.showOpenDialog=async(_p,o)=>o.properties?.includes('openDirectory')?{canceled:false,filePaths:[parts.root]}:{canceled:false,filePaths:[parts.selected]};},{root:notesRoot,selected:path.join(notesRoot,'selected.md')});
   if(await page.locator('dialog.notes-leave-dialog[open]').count())await page.locator('dialog.notes-leave-dialog[open] [data-choice="discard"]').click();
   await page.locator('nav [data-action="open"][data-id="notes"]').click();
   await page.locator('[data-note="pick"]').click();
   if(await page.locator('dialog.notes-leave-dialog[open]').count()){
     await page.locator('dialog.notes-leave-dialog[open] [data-choice="discard"]').click();
     await page.locator('[data-note="pick"]').click();
   }
   await page.locator('.notes-tree button[data-path="selected.md"]').waitFor({timeout:10000});
   await page.locator('.notes-tree button[data-path="selected.md"]').click();
   await page.locator('.notes-path').filter({hasText:'selected.md'}).waitFor();
   if(!(await synthetic.isVisible()))await page.locator('nav [data-action="open"][data-id="agent"]').click();
   await selectMode('synthetic');if((await ownedStatus()).data.phase!=='connected')await connectOwned();
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.ok&&r.data.conversation?.canSend;});
   if((await page.evaluate(()=>window.workbench.businessTools('status',{mode:'synthetic-validation'}))).data.granted){
     await synthetic.locator('[data-owned="revokeTools"]').click();
     await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted===false;});
   }
   await synthetic.locator('[data-owned="authorizeTools"]').click();
   await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted&&r.data.noteCount===1;});
   const token=(await page.evaluate(()=>window.workbench.notes('status',{}))).data.token;
   const current=await page.evaluate(t=>window.workbench.notes('read',{token:t,path:'selected.md'}),token);
   const userData=await app.evaluate(({app})=>app.getPath('userData'));
   const privateRoot=path.join(userData,'notes-snapshots',createHash('sha256').update(notesRoot.toLowerCase()).digest('hex'));
   const created=await createFileFixtureProposal({notesRoot,privateRoot,baseHash:current.data.sha256,after:'# approved file after\\n'});
   assert.equal(created.ok,true,JSON.stringify(created));
   const proposal=created.data,seeded=await seedApprovedProposal(proposal.id);
   const userBytes=Buffer.from('# user replaced approved file\\n');
   fs.writeFileSync(path.join(notesRoot,'selected.md'),userBytes);
   await synthetic.locator('[data-owned="authorizeTools"]').click();
   await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'synthetic-validation'});return r.ok&&r.data.granted&&r.data.noteCount===1;});
   const history=await page.evaluate(()=>window.workbench.businessTools('history',{mode:'synthetic-validation'}));
   const entry=history.data.proposals.find(item=>item.id===proposal.id);
   assert.ok(entry,'approved file proposal must appear in human history');
   assert.equal(entry.status,'approved');assert.equal(entry.executionId,null);
   await synthetic.locator('.owned-executions').filter({hasText:'已批准待执行'}).waitFor();
   const card=synthetic.locator(`.owned-executions [data-owned="reviewProposal"][data-id="${proposal.id}"]`);
   assert.equal(await card.count(),1);
   await app.evaluate(({dialog})=>{globalThis.__withdrawNativeCount=0;dialog.showMessageBoxSync=()=>{globalThis.__withdrawNativeCount++;return 1;};});
   await card.click();await synthetic.locator('.owned-review-card').waitFor();
   const reviewText=await synthetic.locator('.owned-review-card').textContent();
   assert.ok(reviewText.includes('EXTERNAL_CHANGE'),reviewText.slice(0,500));
   assert.ok(reviewText.includes('conflict'),reviewText.slice(0,500));
   assert.equal(await synthetic.locator('.owned-review-actions [data-owned="approveExecute"]').count(),0);
   await synthetic.locator('.owned-review-actions [data-owned="withdrawApproval"]').click();
   await synthetic.locator('.owned-status').filter({hasText:'已撤回批准'}).waitFor();
   assert.equal(await app.evaluate(()=>globalThis.__withdrawNativeCount),1);
   assert.deepEqual(fs.readFileSync(path.join(notesRoot,'selected.md')),userBytes);
   const pending=await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}));
   assert.ok(pending.data.proposals.some(p=>p.id===proposal.id));
   const db=new DatabaseSync(path.join(userData,'time-workbench.sqlite'));
   try {
     assert.equal(db.prepare('SELECT status FROM proposals WHERE id=?').get(proposal.id).status,'pending');
     assert.equal(db.prepare('SELECT execution_id FROM approvals WHERE id=?').get(seeded.approvalId).execution_id,'superseded');
     assert.equal(db.prepare('SELECT COUNT(*) AS n FROM executions').get().n,seeded.executionsBefore);
     assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='withdraw_approval' AND target_id=?").get(proposal.id).n,1);
   } finally {db.close();}
   await page.getByLabel('验证消息',{exact:true}).fill(`[tool:notes_revise_proposal]${JSON.stringify({id:proposal.id,expectedRevision:proposal.revision,files:[{path:'selected.md',after:'# revised after conflict\\n'}]})}`);
   await synthetic.locator('[data-owned="send"]').click();
   await waitState(async id=>{const r=await window.workbench.businessTools('proposals',{mode:'synthetic-validation'});return r.ok&&r.data.proposals.some(p=>p.id===id&&p.revision===2);},proposal.id);
   const revised=(await page.evaluate(()=>window.workbench.businessTools('proposals',{mode:'synthetic-validation'}))).data.proposals.find(p=>p.id===proposal.id);
   assert.equal(revised.files[0].baseHash,'sha256:'+createHash('sha256').update(userBytes).digest('hex'));
   assert.deepEqual(fs.readFileSync(path.join(notesRoot,'selected.md')),userBytes);
   await waitState(async()=>{const r=await window.workbench.ownedAgent('status');return r.ok&&r.data.conversation?.canSend;});
  });
  await check('business-tools-real-mode-shared-authorization',async()=>{
   const config=await page.evaluate(()=>window.workbench.modelConfig('configure',{baseURL:'https://model.invalid/v1',model:'test-model',apiKey:'fake-test-secret',contextWindow:32768,maxTokens:1024}));
   assert.equal(config.ok,true);
   const connected=await page.evaluate(()=>window.workbench.realAgent('connect',{mode:'real-chat'}));
   assert.equal(connected.ok,true);
   await waitState(async()=>{const r=await window.workbench.realAgent('status');return r.data.phase==='connected'&&r.data.selectedSessionId;});
   await selectMode('real');
   await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});});
   await real.locator('[data-owned="openTools"]').click();
   await real.locator('[data-owned="authorizeTools"]').scrollIntoViewIfNeeded();await real.locator('[data-owned="authorizeTools"]').click();
   await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'real-chat'});return r.ok&&r.data.granted;});
   assert.ok((await real.locator('.owned-auth-status').textContent()).includes('已授权'));
   await real.locator('[data-owned="revokeTools"]').click();
   await waitState(async()=>{const r=await window.workbench.businessTools('status',{mode:'real-chat'});return r.ok&&r.data.granted===false;});
   await real.locator('[data-owned="closeTools"]').click();
   await real.locator('[data-owned="disconnect"]').click();await page.evaluate(()=>window.workbench.modelConfig('clear'));
  });
  await check('only-cold-safe-methods-and-no-renderer-error',async()=>{assert.ok(host.requests.every(x=>['session/list','session/projections','session/page'].includes(x.method)));assert.deepEqual(errors,[]);});
 }catch(e){failure=String(e.stack||e);if(page&&!page.isClosed())await page.screenshot({path:path.join(runDir,'failure.png')}).catch(()=>{});}
 finally{if(app)await app.close().catch(()=>{});if(host)await host.close();}
 const sourceUnchangedDuringRun=JSON.stringify(sources)===JSON.stringify(hashes());
 const report={pass:!failure&&sourceUnchangedDuringRun,failure,sourceUnchangedDuringRun,results,sources,runDir,scope:'P5-01B-5B persistent three-mode Agent panel; same-screen synthetic todo write; slow-stream hidden/parking/mode/layout/maximize continuity; post-cancel narrow/mobile layout; owned Session drafts/context/reconnect; read-only external DSH regression; no original data or external model calls'};
 fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({pass:report.pass,evidence:path.join(runDir,'summary.json')},null,2));process.exitCode=report.pass?0:1;
})();
