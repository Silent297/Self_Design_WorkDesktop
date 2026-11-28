const { app, BrowserWindow, ipcMain, dialog, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path'), { randomUUID } = require('node:crypto');
const { hash: scopeHash } = require('./agent/host-storage.cjs');
const { createBusinessTools } = require('./agent/business-tools.cjs');
const { createApprovalController } = require('./agent/approval-controller.cjs');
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
    icon: path.join(__dirname, 'assets', 'workdesktop-icon.png'),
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
        time = require('./time/desktop.cjs').createDesktopTime(path.join(app.getPath('userData'),'time-workbench.sqlite'), { getNotes: () => notes.adapter });
        time.subscribe(change => { if (!win.isDestroyed()) win.webContents.send(change?.type === 'notes.changed' ? 'notes:changed' : 'time:changed', change); });
      }
      return time;
  }
  const notes=require('./files/desktop-notes.cjs').createDesktopNotes({dialog,parent:win,privateDirectory:app.getPath('userData')});
  const transfer=require('./transfer.cjs').createTransfer({getTime,dialog,parent:win,privateDirectory:app.getPath('userData')});
  const toolScope = () => { if (!modelConfig.forWorker()) return 'synthetic'; const { apiKey, ...route } = modelConfig.forWorker(); return scopeHash(JSON.stringify(route)); };
  const syntheticTools=createBusinessTools({getTime,getNotes:()=>notes.adapter,getScope:()=> 'synthetic',getServiceEpoch:()=>ownedAgent.snapshot().recoveryEpoch,receiptDirectory:path.join(app.getPath('userData'),'business-tool-receipts'),notify:event=>{if(!win.isDestroyed())win.webContents.send('business-tools:changed',event);}});
  const realTools=createBusinessTools({getTime,getNotes:()=>notes.adapter,getScope:toolScope,getServiceEpoch:()=>realAgent.snapshot().recoveryEpoch,receiptDirectory:path.join(app.getPath('userData'),'business-tool-receipts'),notify:event=>{if(!win.isDestroyed())win.webContents.send('business-tools:changed',event);}});
  const agent=require('./agent/desktop-agent.cjs').createDesktopAgent({changed:data=>{if(!win.isDestroyed())win.webContents.send('agent:changed',data);}});
  const runtimeSettings = require('./agent/dsh-runtime.cjs').createRuntimeSettings(app.getPath('userData'));
  const { startOwnedHost } = require('./agent/owned-host.cjs');
  const startHost = options => startOwnedHost({ ...options, runtimeExecutable: runtimeSettings.read() });
  const ownedAgent=require('./agent/session-desktop.cjs').createSessionDesktop({root:path.join(app.getPath('userData'),'agent-synthetic-validation'),toolBroker:syntheticTools,startHost,changed:data=>{if(!win.isDestroyed())win.webContents.send('owned-agent:changed',data);}});
  const closeGate=require('./agent/close-gate.cjs').createCloseGate({close:()=>Promise.all([ownedAgent.close(),realAgent.close()]),finished:()=>{if(!win.isDestroyed())win.destroy();},failed:()=>{if(!win.isDestroyed())dialog.showMessageBoxSync(win,{type:'error',message:'会话宿主未能关闭，窗口已保留。请重试关闭并保留当前记录。'});}});
  const modelConfigStore = require('./agent/model-config-storage.cjs').createModelConfigStorage(
    path.join(app.getPath('userData'), 'agent-model-config.sqlite'), safeStorage);
  const modelConfig = require('./agent/model-config.cjs').createModelConfig({ store: modelConfigStore });
  const realAgent=require('./agent/session-desktop.cjs').createSessionDesktop({root:path.join(app.getPath('userData'),'agent-real-chat'),mode:'real-chat',toolBroker:realTools,startHost,getModelConfig:()=>modelConfig.forWorker(),changed:data=>{if(!win.isDestroyed())win.webContents.send('real-agent:changed',data);}});
  const activeHost = () => [ownedAgent, realAgent].some(service => ['connecting','connected','closing'].includes(service.snapshot().phase));
  let choosingRuntime = false;
  ipcMain.handle('dsh-runtime:call', async (event, method) => {
    const reject = code => ({ ok: false, error: { code } });
    if (!allowed(event)) return reject('PERMISSION_DENIED');
    if (closeGate.pending) return reject('SERVICE_CLOSING');
    try {
      if (method === 'status') return { ok: true, data: { executable: runtimeSettings.read() } };
      if (method !== 'choose') return reject('INVALID_REQUEST');
      if (choosingRuntime || activeHost()) return reject('SERVICE_BUSY');
      choosingRuntime = true;
      try {
        const picked = await dialog.showOpenDialog(win, { title: '选择 DeepSeek Harness.exe', properties: ['openFile'],
          filters: [{ name: 'Windows 应用程序', extensions: ['exe'] }] });
        if (closeGate.pending || win.isDestroyed() || !allowed(event)) return reject('SERVICE_CLOSING');
        if (picked.canceled) return { ok: true, data: { canceled: true } };
        if (activeHost()) return reject('SERVICE_BUSY');
        return { ok: true, data: { executable: runtimeSettings.save(picked.filePaths[0]) } };
      } finally { choosingRuntime = false; }
    } catch (error) {
      return reject(['DSH_RUNTIME_NOT_FOUND','DSH_RUNTIME_UNSUPPORTED'].includes(error?.code) ? error.code : 'DSH_RUNTIME_SETTINGS');
    }
  });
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
    if(method==='disconnect')approvals.invalidate('real-chat');
    return recoveryCall(realAgent,method,input);
  });
  win.on('closed',()=>{void realAgent.close().catch(()=>{});});
  ipcMain.handle('model-config:call',(event,method,input)=>{
    if(!allowed(event))return {ok:false,error:{code:'PERMISSION_DENIED'}};
    if(closeGate.pending)return {ok:false,error:{code:'SERVICE_CLOSING'}};
    if(method!=='status'&&['connecting','connected','closing'].includes(realAgent.snapshot().phase))return {ok:false,error:{code:'SERVICE_BUSY'}};
    return modelConfig.call(method,input);
  });
  win.on('closed', () => modelConfig.dispose());
  ipcMain.handle('owned-agent:call',async(event,method,input)=>{
    if(!allowed(event))return {ok:false,error:{code:'PERMISSION_DENIED'}};
    if(closeGate.pending)return {ok:false,error:{code:'SERVICE_CLOSING'}};
    if(method==='disconnect')approvals.invalidate('synthetic-validation');
    return recoveryCall(ownedAgent,method,input);
  });
  win.on('closed',()=>{void ownedAgent.close().catch(()=>{});});
  ipcMain.handle('agent:call',(event,method,input)=>{
    if(!allowed(event))return {ok:false,error:{code:'PERMISSION_DENIED',message:'Untrusted caller'}};
    if(closeGate.pending)return {ok:false,error:{code:'SERVICE_CLOSING',message:'工作台正在关闭'}};
    return agent.call(method,input);
  });
  ipcMain.handle('notes:call',(event,method,input)=>{
    if(!allowed(event))return {ok:false,error:{code:'PERMISSION_DENIED',message:'Untrusted caller'}};
    return notes.call(method,input);
  });
  const businessError = code => ({ ok:false, error:{ code } });
  const businessAgent = mode => mode === 'real-chat' ? realAgent : mode === 'synthetic-validation' ? ownedAgent : null;
  const businessBroker = mode => mode === 'real-chat' ? realTools : mode === 'synthetic-validation' ? syntheticTools : null;
  const businessContext = mode => {
    const agent = businessAgent(mode), snapshot = agent?.snapshot();
    if (!snapshot || snapshot.phase !== 'connected' || !snapshot.selectedSessionId || !snapshot.hostId) return null;
    return { mode, hostId:snapshot.hostId, sessionId:snapshot.selectedSessionId, serviceEpoch:snapshot.recoveryEpoch };
  };
  const activeSemesterId = () => {
    try {
      const result = getTime().call('snapshot', { today:new Date().toISOString().slice(0,10), sortBy:'priority' });
      return result.ok ? result.data.state?.semester?.id ?? null : null;
    } catch { return null; }
  };
  // Human review/approval/undo coordinator. Its nonces and native capability
  // never leave this process; the renderer receives only opaque references.
  const approvals = createApprovalController({ getTime, getBroker:businessBroker,
    getContext:businessContext, getActiveSemester:activeSemesterId, dialog, parent:win });
  ipcMain.handle('business-tools:call', async (event, method, input = {}) => {
    if (!allowed(event) || closeGate.pending) return businessError('PERMISSION_DENIED');
    if (!input || typeof input !== 'object' || Array.isArray(input)) return businessError('INVALID_REQUEST');
    const mode = input.mode;
    const broker = businessBroker(mode), agent = businessAgent(mode);
    if (!broker || !agent) return businessError('INVALID_REQUEST');
    const context = businessContext(mode);
    try {
      if (method === 'status' || method === 'proposals') {
        if (Object.keys(input).join(',') !== 'mode') return businessError('INVALID_REQUEST');
        if (!context) return { ok:true, data:method === 'status' ? { granted:false, mode } : { granted:false, proposals:[] } };
        return { ok:true, data:method === 'status' ? broker.status({ mode, sessionId:context.sessionId })
          : broker.proposals({ mode, sessionId:context.sessionId }) };
      }
      if (method === 'revoke') {
        if (Object.keys(input).join(',') !== 'mode') return businessError('INVALID_REQUEST');
        approvals.invalidate(mode);
        return { ok:true, data:context ? broker.revoke({ mode, sessionId:context.sessionId }) : broker.revokeMode(mode) };
      }
      const approvalFields = { review:['mode','proposalId'], execute:['mode','proposalId','reviewId'],
        withdraw:['mode','proposalId','reviewId'], undoPreview:['mode','executionId'],
        undo:['mode','executionId','undoId'], recoveryPreview:['mode','executionId'],
        recover:['mode','executionId','recoveryId'], history:['mode'] };
      if (Object.hasOwn(approvalFields, method)) {
        const allowed = approvalFields[method], keys = Object.keys(input);
        const optional = method === 'execute' ? ['reviewId'] : [];
        if (keys.some(key => !allowed.includes(key))
          || allowed.some(key => key !== 'mode' && !optional.includes(key) && input[key] === undefined)) {
          return businessError('INVALID_REQUEST');
        }
        return approvals[method](input);
      }
      if (method === 'authorize') {
        if (!['mode', 'semesterId'].includes(Object.keys(input).join(',')) || (input.semesterId !== undefined && typeof input.semesterId !== 'string')) return businessError('INVALID_REQUEST');
        if (!context) return businessError('DISCONNECTED');
        const initial = context, initialModelScope = mode === 'real-chat' ? toolScope() : 'synthetic';
        const snapshotNow = businessAgent(mode)?.snapshot();
        if (!snapshotNow || ['dispatching', 'sending', 'running', 'canceling', 'unknown'].includes(snapshotNow.conversation?.run)) return businessError('SERVICE_BUSY');
        const stateSnapshot = () => {
          const result = getTime().call('snapshot', { today:new Date().toISOString().slice(0,10), sortBy:'priority' });
          if (!result.ok) throw Object.assign(Error('STORAGE_ERROR'), { code: result.error?.code || 'STORAGE_ERROR' });
          const state = result.data.state;
          return { result, state, semester: state?.semester, semesters: result.data.semesters };
        };
        let time = stateSnapshot();
        if (!time.state || !time.semester) return businessError('INVALID_REQUEST');
        const semesterId = input.semesterId || time.semester.id;
        if (!semesterId || !time.semesters.some(item => item.id === semesterId) || semesterId !== time.semester.id) return businessError('INVALID_REQUEST');
        const status = await notes.call('status', {});
        let notePaths = [];
        if (status.ok && status.data.connected) {
          const picked = await dialog.showOpenDialog(win, { defaultPath:status.data.root, title:'选择允许 Agent 读取的笔记文件',
            buttonLabel:'选择这些文件', properties:['openFile','multiSelections'], filters:[{ name:'Markdown', extensions:['md'] }] });
          if (!picked.canceled) for (const file of picked.filePaths || []) {
            const rel = path.relative(status.data.root, file).split(path.sep).join('/');
            if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !/\.md$/i.test(rel)) return businessError('INVALID_REQUEST');
            notePaths.push(rel);
          }
        }
        const initialNotes = new Map();
        if (notePaths.length) {
          for (const notePath of notePaths) { const read = await notes.call('read', { token:status.data.token, path:notePath }); if (!read.ok) return businessError(read.error?.code || 'AUTHORIZATION_STALE'); initialNotes.set(notePath, read.data.sha256); }
        }
        const choice = dialog.showMessageBoxSync(win, { type:'warning', noLink:true, defaultId:1, cancelId:0,
          buttons:['取消','授权当前范围'], title:'授权 Agent 业务工具',
          message:'只授权当前自有 Session、当前学期和选定笔记文件的读取与未批准提案。模型不能批准、执行或撤销。',
          detail:`会话：${initial.sessionId}
学期：${semesterId}
日期范围：${time.semester.firstWeekMonday || '未设置'}
笔记文件：${notePaths.length} 个
撤销只影响后续工具调用，不会抹除已进入聊天历史的文本。` });
        if (choice !== 1) return businessError('AUTHORIZATION_CANCELLED');
        const afterContext = businessContext(mode), afterTime = stateSnapshot(), afterNotes = await notes.call('status', {});
        if (!afterContext || afterContext.hostId !== initial.hostId || afterContext.sessionId !== initial.sessionId
          || afterContext.serviceEpoch !== initial.serviceEpoch || afterTime.semester?.id !== semesterId
          || afterTime.state.revision !== time.state.revision || afterTime.semester.firstWeekMonday !== time.semester.firstWeekMonday
          || (mode === 'real-chat' ? toolScope() : 'synthetic') !== initialModelScope
          || !afterNotes.ok || JSON.stringify(afterNotes.data) !== JSON.stringify(status.data)) return businessError('AUTHORIZATION_STALE');
        if (notePaths.length) {
          if (!afterNotes.data.connected) return businessError('AUTHORIZATION_STALE');
          for (const notePath of notePaths) { const read = await notes.call('read', { token:afterNotes.data.token, path:notePath }); if (!read.ok || read.data.sha256 !== initialNotes.get(notePath)) return businessError('AUTHORIZATION_STALE'); }
        }
        const grant = await broker.authorize({ ...afterContext, semesterId, from:time.semester.firstWeekMonday || undefined,
          to:time.semester.firstWeekMonday ? new Date(new Date(`${time.semester.firstWeekMonday}T00:00:00Z`).getTime() + Math.max(1,time.semester.totalWeeks || 1) * 7 * 86400000 - 86400000).toISOString().slice(0,10) : undefined,
          notePaths, modelScope: initialModelScope });
        return { ok:true, data:{ grant } };
      }
      return businessError('INVALID_REQUEST');
    } catch (error) { return businessError(error?.code || 'TOOL_ERROR'); }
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
