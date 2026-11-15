const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path'), { randomUUID } = require('node:crypto');
const { runSqliteSmoke } = require('./sqlite-smoke.cjs');
const { createPreferences } = require('./layout-preferences.cjs');
const { pathToFileURL } = require('node:url');
const { createStartupStatus, createWindowReadiness } = require('./startup-status.cjs');

const smokeOut = process.env.P2_SMOKE_OUT || '';
const isSmoke = Boolean(smokeOut);
const startup = createStartupStatus(process.env.WORKBENCH_STARTUP_REPORT);
function startupFailed(stage, error) {
  if (isSmoke) return writeEvidence({ ...baseEvidence(), pass: false, stage, error: String(error?.stack || error) }, 1);
  if (startup.settled) return;
  console.error(`Startup failed (${stage}):`, error);
  try { startup.fail(stage, error); } finally { app.exit(1); }
}
if (process.env.P3_USER_DATA || !isSmoke) app.setPath('userData', process.env.P3_USER_DATA || path.join(app.getPath('appData'), 'SelfDesignWorkDesktopP3'));

function writeEvidence(result, exitCode) {
  if (!smokeOut) return;
  try {
    fs.mkdirSync(path.dirname(smokeOut), { recursive: true });
    fs.writeFileSync(smokeOut, JSON.stringify(result, null, 2), 'utf8');
  } catch (error) {
    console.error('Failed to write smoke evidence:', error);
  }
  app.exit(exitCode);
}

function baseEvidence() {
  return {
    observedAt: new Date().toISOString(),
    mode: app.isPackaged ? 'packaged' : 'development',
    processVersions: process.versions,
    electron: process.versions.electron,
    node: process.versions.node,
    chrome: process.versions.chrome,
    appVersion: app.getVersion(),
    appPath: app.getAppPath(),
    execPath: process.execPath,
    platform: process.platform,
    arch: process.arch,
  };
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 820,
    minHeight: 600,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const page = path.join(app.getAppPath(), 'dist', 'index.html');
  const trustedURL = pathToFileURL(page).href;
  const preferences = createPreferences(path.join(app.getPath('userData'), 'workbench-layout'));
  const timeView = require('./time-view-preferences.cjs').createTimeViewPreferences(path.join(app.getPath('userData'), 'workbench-layout'));
  const allowed = event => event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
    && event.senderFrame.url === trustedURL;
  // A Windows hidden parent can suppress the initial show flag. Show explicitly
  // after rendering instead of relying on BrowserWindow's constructor default.
  const startupTimer = isSmoke ? null : setTimeout(() => startupFailed('renderer-timeout', '界面未能在 20 秒内就绪'), 20000);
  const readiness = createWindowReadiness({ startup, show:()=>win.show(), isVisible:()=>win.isVisible(), onReady:()=>clearTimeout(startupTimer) });
  win.once('ready-to-show', () => {
    if (!isSmoke) readiness.windowReady();
    else if (process.env.P2_SHOW === '1') win.show();
  });
  ipcMain.handle('app:ready', event => {
    if (!allowed(event) || isSmoke) return { ok: false };
    readiness.rendererReady();
    return { ok: true };
  });
  ipcMain.handle('app:startup-error', (event, message) => {
    if (!allowed(event) || typeof message !== 'string') return { ok: false };
    startupFailed('renderer', message.slice(0, 2000));
    return { ok: true };
  });
  win.webContents.on('did-fail-load', (_event, code, message, _url, mainFrame) => {
    if (mainFrame) startupFailed('page-load', `${code}: ${message}`);
  });
  win.webContents.on('preload-error', (_event, _file, error) => startupFailed('preload', error));
  win.webContents.on('render-process-gone', (_event, details) => startupFailed('renderer-process', details.reason));
  let time;
  function getTime() {
      if (!time) {
        fs.mkdirSync(app.getPath('userData'),{recursive:true});
        time = require('./time/desktop.cjs').createDesktopTime(path.join(app.getPath('userData'),'time-workbench.sqlite'));
        time.subscribe(change => { if (!win.isDestroyed()) win.webContents.send('time:changed',change); });
      }
      return time;
  }
  const transfer=require('./transfer.cjs').createTransfer({getTime,dialog,parent:win,privateDirectory:app.getPath('userData')});
  const notes=require('./files/desktop-notes.cjs').createDesktopNotes({dialog,parent:win,privateDirectory:app.getPath('userData')});
  const agent=require('./agent/desktop-agent.cjs').createDesktopAgent({changed:data=>{if(!win.isDestroyed())win.webContents.send('agent:changed',data);}});
  const ownedAgent=require('./agent/session-desktop.cjs').createSessionDesktop({root:path.join(app.getPath('userData'),'agent-synthetic-validation'),changed:data=>{if(!win.isDestroyed())win.webContents.send('owned-agent:changed',data);}});
  const closeGate=require('./agent/close-gate.cjs').createCloseGate({close:()=>Promise.all([ownedAgent.close(),realAgent.close()]),finished:()=>{if(!win.isDestroyed())win.destroy();},failed:()=>{if(!win.isDestroyed())dialog.showMessageBoxSync(win,{type:'error',message:'会话宿主未能关闭，窗口已保留。请重试关闭并保留当前记录。'});}});
  const modelConfig=require('./agent/model-config.cjs').createModelConfig();
  const realAgent=require('./agent/session-desktop.cjs').createSessionDesktop({root:path.join(app.getPath('userData'),'agent-real-chat'),mode:'real-chat',getModelConfig:()=>modelConfig.forWorker(),changed:data=>{if(!win.isDestroyed())win.webContents.send('real-agent:changed',data);}});
  const sameRecoveryBoundary=(a,b)=>!!a&&!!b&&['hostId','sessionId','mode','scope','digest','revision','eventState','journalDigest'].every(key=>a[key]===b[key]);
  const recoveryGrants=new Map();
  const pruneGrants=()=>{for(const [nonce,grant] of recoveryGrants)if(grant.expires<=Date.now())recoveryGrants.delete(nonce);};
  const issueGrant=(kind,agent,context)=>{pruneGrants();const nonce=randomUUID();recoveryGrants.set(nonce,{kind,agent,context,expires:Date.now()+60000});return nonce;};
  const takeGrant=(kind,agent,nonce,context)=>{pruneGrants();const grant=recoveryGrants.get(nonce);if(!grant||grant.kind!==kind||grant.agent!==agent||JSON.stringify(grant.context)!==JSON.stringify(context))return false;recoveryGrants.delete(nonce);return true;};
  const recoveryCall=async(agent,method,input)=>{
    if(method==='inspectRecovery')return agent.call('inspectRecovery',{});
    if(method==='repairRecovery'){
      if(input&&Object.keys(input).length)return {ok:false,error:{code:'INVALID_REQUEST'}};
      const first=await agent.call('inspectRecovery',{});
      if(!first.ok)return first;
      const summary=first.recovery;
      if(!summary?.context)return {ok:false,error:{code:'RECOVERY_FAILED'},data:agent.snapshot()};
      if(summary.pendingInbox>0)return {ok:false,error:{code:'RECOVERY_PENDING'},data:agent.snapshot()};
      const state=agent.snapshot();
      const choice=dialog.showMessageBoxSync(win,{type:'warning',noLink:true,defaultId:0,cancelId:0,
        buttons:['取消','确认修复并继续'],title:'恢复中断会话',
        message:'只修复这个已中断会话的尾部，并用官方 AgentLoop 补齐关闭记录；不会重发旧消息或自动开始新轮次。',
        detail:`会话：${state.selectedSessionId || '未知'}\n范围：${state.mode} / 已拥有的合成或所选模型会话\n原始事件：${summary.eventCount}；未闭合：${summary.unclosed?'是':'否'}；已闭合 interrupted：${summary.interruptedTurns}\n待处理队列：${summary.pendingInbox}；未知请求：${summary.pendingJournal.length}\n修复后仍需另行确认是否放弃未知请求；不会把它写成完成。`});
      if(choice!==1)return {ok:false,error:{code:'RECOVERY_CANCELLED'},data:agent.snapshot()};
      const second=await agent.call('inspectRecovery',{});
      if(!second.ok)return second;
      const current=second.recovery;
      if(!current?.context || !sameRecoveryBoundary(summary.context,current.context))return {ok:false,error:{code:'RECOVERY_CHANGED'},data:agent.snapshot()};
      const nonce=issueGrant('repair',agent,current.context);if(!takeGrant('repair',agent,nonce,current.context))return {ok:false,error:{code:'RECOVERY_CHANGED'},data:agent.snapshot()};return agent.call('repairRecovery',{confirmation:{nonce,context:current.context}});
    }
    if(method==='abandon'){
      const firstInspect=await agent.call('inspectCurrentRecovery',{});
      if(!firstInspect.ok)return firstInspect;
      const before=agent.snapshot(), request=before.conversation, first=firstInspect.recovery;
      if(!request?.requestId || !first?.context)return {ok:false,error:{code:'NO_REQUEST'},data:before};
      if(first.pendingInbox>0)return {ok:false,error:{code:'RECOVERY_PENDING'},data:before};
      const choice=dialog.showMessageBoxSync(win,{type:'warning',noLink:true,defaultId:0,cancelId:0,
        buttons:['取消','放弃等待并继续'],title:'放弃等待未知请求',
        message:'只会记录为“用户放弃等待，结果仍未知”，不会写成完成、已取消或失败。',
        detail:`会话：${before.selectedSessionId || '未知'}\n请求：${request.requestId}\n旧请求 ID 将永久不能再发送；之后只能发送新 ID。未知结果仍保留在审计记录中。`});
      if(choice!==1)return {ok:false,error:{code:'RECOVERY_CANCELLED'},data:agent.snapshot()};
      const secondInspect=await agent.call('inspectCurrentRecovery',{});
      if(!secondInspect.ok)return secondInspect;
      const after=agent.snapshot(), now=after.conversation, second=secondInspect.recovery;
      if(!now || now.requestId!==request.requestId || now.run!==request.run || now.status!==request.status
        || after.hostId!==before.hostId || after.selectedSessionId!==before.selectedSessionId
        || second.pendingInbox>0 || !second?.context || !sameRecoveryBoundary(first.context,second.context))
        return {ok:false,error:{code:'RECOVERY_CHANGED'},data:after};
      const context={version:1,hostId:after.hostId,sessionId:after.selectedSessionId,mode:after.mode,
        scope:second.context.scope,serviceEpoch:after.recoveryEpoch,requestId:now.requestId,run:now.run,status:now.status,
        digest:second.context.digest,revision:second.context.revision,eventState:second.context.eventState,
        pendingInbox:second.pendingInbox,journalDigest:second.context.journalDigest};
      const nonce=issueGrant('abandon',agent,context);if(!takeGrant('abandon',agent,nonce,context))return {ok:false,error:{code:'RECOVERY_CHANGED'},data:after};return agent.call('abandon',{confirmation:{nonce,context}});
    }
    return agent.call(method,input);
  };
  ipcMain.handle('real-agent:call',(event,method,input)=>{
    if(!allowed(event))return {ok:false,error:{code:'PERMISSION_DENIED'}};
    if(closeGate.pending)return {ok:false,error:{code:'SERVICE_CLOSING'}};
    return recoveryCall(realAgent,method,input);
  });
  win.on('closed',()=>{void realAgent.close().catch(()=>{});});
  ipcMain.handle('model-config:call',(event,method,input)=>{
    if(!allowed(event))return {ok:false,error:{code:'PERMISSION_DENIED'}};
    if(closeGate.pending)return {ok:false,error:{code:'SERVICE_CLOSING'}};
    if(method!=='status'&&['connecting','connected','closing'].includes(realAgent.snapshot().phase))return {ok:false,error:{code:'SERVICE_BUSY'}};
    return modelConfig.call(method,input);
  });
  win.on('closed',()=>modelConfig.call('clear'));
  ipcMain.handle('owned-agent:call',async(event,method,input)=>{
    if(!allowed(event))return {ok:false,error:{code:'PERMISSION_DENIED'}};
    if(closeGate.pending)return {ok:false,error:{code:'SERVICE_CLOSING'}};
    return recoveryCall(ownedAgent,method,input);
  });
  win.on('closed',()=>{void ownedAgent.close().catch(()=>{});});
  ipcMain.handle('agent:call',(event,method,input)=>{
    if(!allowed(event))return {ok:false,error:{code:'PERMISSION_DENIED',message:'Untrusted caller'}};
    return agent.call(method,input);
  });
  ipcMain.handle('notes:call',(event,method,input)=>{
    if(!allowed(event))return {ok:false,error:{code:'PERMISSION_DENIED',message:'Untrusted caller'}};
    return notes.call(method,input);
  });
  win.on('close',event=>{
    event.preventDefault();
    if(closeGate.pending)return;
    if(notes.busy){event.preventDefault();return;}
    if(notes.dirty){if(dialog.showMessageBoxSync(win,{type:'question',title:'未保存的笔记',message:'笔记有未保存的修改。是否放弃草稿并关闭工作台？',buttons:['取消关闭','放弃草稿并关闭'],defaultId:0,cancelId:0})!==1)return;try{notes.discard();}catch{dialog.showMessageBoxSync(win,{type:'error',message:'草稿清理失败，窗口保持打开；请保留编辑内容。'});return;}}
    void closeGate.request();
  });
  app.on('before-quit',event=>{if(!win.isDestroyed()){event.preventDefault();win.close();}});
  ipcMain.handle('transfer:call',(event,method,input)=>{
    if(!allowed(event))return {ok:false,error:{code:'PERMISSION_DENIED',message:'Untrusted caller'}};
    return transfer.call(method,input);
  });
  ipcMain.handle('time:call', (event, method, input) => {
    if (!allowed(event)) return { ok:false,error:{code:'PERMISSION_DENIED',message:'Untrusted caller'} };
    try {
      return getTime().call(method,input);
    } catch { return {ok:false,error:{code:'STORAGE_ERROR',message:'时间数据库无法打开，请保留原文件并检查恢复。'}}; }
  });
  win.on('closed', () => { clearTimeout(startupTimer); agent.dispose();notes.dispose();transfer.dispose();time?.close(); time = null; });
  for (const [channel, fn] of [['layout:read', () => preferences.read()], ['layout:write', input => preferences.write(input)]]) {
    ipcMain.handle(channel, (event, input) => {
      if (!allowed(event)) return { ok: false, error: 'PERMISSION_DENIED' };
      try { return { ok: true, data: fn(input) }; }
      catch { return { ok: false, error: 'LAYOUT_ERROR' }; }
    });
  }
  for (const [channel, fn] of [['time-view:read', () => timeView.read()], ['time-view:write', input => timeView.write(input)]]) {
    ipcMain.handle(channel, (event, input) => {
      if (!allowed(event)) return { ok:false,error:'PERMISSION_DENIED' };
      try { return { ok:true,data:fn(input) }; }
      catch { return { ok:false,error:'TIME_VIEW_ERROR' }; }
    });
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.loadFile(page, isSmoke ? { query: { smoke: '1' } } : {});

  if (!isSmoke) return;

  const timeout = setTimeout(() => {
    writeEvidence({
      ...baseEvidence(),
      pass: false,
      stage: 'renderer-report',
      error: 'Timed out waiting for renderer smoke report',
    }, 1);
  }, 20000);

  ipcMain.once('p2-smoke-report', (_event, renderer) => {
    clearTimeout(timeout);
    try {
      const sqlite = runSqliteSmoke(path.dirname(smokeOut));
      const pass = sqlite.pass === true
        && renderer?.pass === true
        && renderer.editor?.docLength > 0
        && renderer.preview?.hasHeading === true
        && renderer.preview?.hasList === true;
      writeEvidence({
        ...baseEvidence(),
        pass,
        sqlite,
        renderer,
        smokes: {
          windowsStartup: true,
          editorMounted: renderer?.editor?.docLength > 0,
          markdownPreview: renderer?.preview?.hasHeading === true,
          sqliteReadWrite: sqlite.pass === true,
        },
      }, pass ? 0 : 1);
    } catch (error) {
      writeEvidence({
        ...baseEvidence(),
        pass: false,
        stage: 'sqlite-smoke',
        error: String(error?.stack || error),
      }, 1);
    }
  });
}

app.whenReady().then(() => {
  try {
    createWindow();
  } catch (error) {
    startupFailed('create-window', error);
  }
}).catch(error => startupFailed('app-ready', error));

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
