const {_electron}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const {prepare,root}=require('./runtime.cjs');
const runDir=path.join(root,'_work/p3',`p3-04-${Date.now()}-${randomUUID().slice(0,8)}`);
fs.mkdirSync(runDir,{recursive:true});
const profile=path.join(runDir,'profile'),results=[],errors=[];
const today='2026-11-12',monday='2026-11-09';
let app,page,failure=null,currentCheck;
(async()=>{
 const runtime=prepare();
 async function launch(directory=profile){
  const env={...process.env,P3_USER_DATA:directory};delete env.ELECTRON_RUN_AS_NODE;
  app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});
  await app.evaluate(({session})=>{global.__p3Requests=0;session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,reply)=>{global.__p3Requests++;reply({cancel:true});});});
  page=await app.firstWindow();page.on('pageerror',e=>errors.push(String(e)));
  await page.waitForSelector('.module-entry',{state:'attached'});await page.waitForFunction(()=>!document.querySelector('#app').inert);
  await page.context().setOffline(true);
  await page.clock.install({time:new Date(2026,10,12,10,15)});await page.reload();
  await page.waitForSelector('.module-entry',{state:'attached'});await page.waitForFunction(()=>!document.querySelector('#app').inert);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,900));
 }
 const command=action=>page.locator(`[data-time="${action}"]`).first().click();
 const label=name=>page.getByLabel(name,{exact:true});
 const dialog=()=>page.locator('dialog[open]');
 const save=()=>dialog().getByRole('button',{name:'保存',exact:true}).click();
 const closed=()=>page.waitForFunction(()=>!document.querySelector('dialog').open);
 const cancel=async()=>{await dialog().getByRole('button',{name:'取消',exact:true}).click();await closed();};
 const read=(semesterId)=>page.evaluate(async({today,semesterId})=>{const r=await window.workbench.time('snapshot',{today,sortBy:'priority',...(semesterId?{semesterId}:{})});assertOk(r);return r.data;function assertOk(r){if(!r.ok)throw Error(JSON.stringify(r));}},{today,semesterId});
 const call=(method,input)=>page.evaluate(({method,input})=>window.workbench.time(method,input),{method,input});
 const row=title=>page.locator('.todo-row').filter({has:page.locator('strong',{hasText:title})});
 async function check(name,fn){currentCheck=name;await fn();results.push({name,pass:true});console.log('PASS '+name);}
 async function mutate(changes,semesterId){const {state}=await read(semesterId);const r=await call('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:randomUUID(),changes});assert.equal(r.ok,true,JSON.stringify(r));return r.data;}
 async function selectSemester(id){await page.locator('[data-control="semester"]').selectOption(id);await page.waitForFunction(id=>document.querySelector('[data-control="semester"]').value===id,id);}
 async function createSemester(name,firstWeekMonday=monday){await command('new-semester');await label('学期名称').fill(name);if(firstWeekMonday)await label('首周周一').fill(firstWeekMonday);await save();await closed();return (await read()).state.semester.id;}
 const todoA=randomUUID(),scheduleA=randomUUID(),courseA=randomUUID();let a,b,baseline;
 try{
  await launch();
  await check('offline-home-and-empty-service-have-no-fabricated-data',async()=>{
   assert.equal((await read()).state,null);assert.equal(await page.locator('.module-entry').count(),4);
   await page.locator('#home [data-action="preset"][data-id="agent"]').click();
   await page.locator('[data-agent-view="real"] .owned-status').filter({hasText:' · disconnected · '}).waitFor();
   assert.equal(await page.locator('[data-agent-view="real"] .owned-sessions button').count(),0);
   assert.equal(await page.locator('[data-agent-view="real"]').getByRole('button',{name:'发送消息',exact:true}).isDisabled(),true);
   assert.equal((await page.evaluate(()=>window.workbench.ownedAgent('status'))).data.phase,'disconnected');
   await page.locator('[data-agent-mode="gateway"]').click();
   await page.locator('.agent-status').getByText('尚未连接 DSH',{exact:true}).waitFor();
   assert.equal(await page.locator('[data-agent-view="gateway"]').getByRole('button',{name:'发送',exact:true}).isDisabled(),true);
   assert.equal((await page.evaluate(()=>window.workbench.agent('status',{}))).data.status,'disconnected');
   assert.equal((await call('ai:schedule',{})).ok,false);assert.equal((await call('approve',{})).ok,false);
   assert.equal(await page.getByRole('button',{name:'AI 排程',exact:true}).count(),0);
  });
  await check('missing-monday-week-boundaries-and-cancel-do-not-write',async()=>{
   a=await createSemester('整体验收甲',null);await page.getByText('请在学期设置中选择首周周一',{exact:true}).waitFor();
   const before=(await read()).state;await command('settings');await label('学期名称').fill('取消设置');await page.keyboard.press('Escape');await closed();assert.deepEqual((await read()).state,before);
   await command('settings');await label('首周周一').fill(monday);await label('总周数').fill('2');await save();await closed();
   await command('previous');assert.equal((await page.locator('.time-toolbar strong').textContent()).trim(),'第 1/2 周');
   await command('next');await command('next');assert.equal((await page.locator('.time-toolbar strong').textContent()).trim(),'第 2/2 周');await command('this-week');
  });
  await mutate([{entityType:'todo',entityId:todoA,op:'create',after:{title:'甲学习任务',dueDate:today,estimatedMinutes:45,splittable:true}},{entityType:'schedule',entityId:scheduleA,op:'create',after:{todoId:todoA,date:today,startTime:'10:00',endTime:'10:45',startPeriod:3,endPeriod:4}},{entityType:'course',entityId:courseA,op:'create',after:{name:'甲课程',day:0,startTime:'08:00',endTime:'09:00',startPeriod:1,endPeriod:2,startWeek:1,endWeek:2}}]);
  await check('shared-write-refreshes-calendar-todos-with-scroll-preserved',async()=>{
   await row('甲学习任务').waitFor();await page.locator('.calendar-scroll').evaluate(n=>n.scrollTop=180);
   await mutate([{entityType:'todo',op:'create',after:{title:'共享写入新增'}}]);await row('共享写入新增').waitFor();
   assert.equal(await page.locator('.calendar-scroll').evaluate(n=>n.scrollTop),180);
   await row('甲学习任务').getByLabel('完成 甲学习任务',{exact:true}).check();await page.locator(`[data-id="${scheduleA}"].done`).waitFor();await row('甲学习任务').and(page.locator('.done')).waitFor();
   await row('甲学习任务').getByLabel('完成 甲学习任务',{exact:true}).uncheck();await page.locator(`[data-id="${scheduleA}"].schedule`).waitFor();
  });
  await check('hidden-todos-and-calendar-remain-live-without-data-loss',async()=>{
   baseline=(await read()).state;
   await page.getByRole('button',{name:'关闭待办',exact:true}).click();
   await mutate([{entityType:'todo',entityId:todoA,baseVersion:baseline.todos.find(t=>t.id===todoA).version,op:'update',after:{title:'甲任务隐藏时修改'}}]);
   await page.locator('nav [data-id="todos"]').click();await row('甲任务隐藏时修改').waitFor();
   await page.getByRole('button',{name:'关闭日程',exact:true}).click();
   await row('甲任务隐藏时修改').getByLabel('完成 甲任务隐藏时修改',{exact:true}).check();await row('甲任务隐藏时修改').and(page.locator('.done')).waitFor();
   await page.locator('nav [data-id="calendar"]').click();await page.locator(`[data-id="${scheduleA}"].done`).waitFor();
   await row('甲任务隐藏时修改').getByLabel('完成 甲任务隐藏时修改',{exact:true}).uncheck();
  });
  await check('close-all-home-maximize-and-restore-keep-business-and-component',async()=>{
   const before=(await read()).state;await page.evaluate(()=>window.__p3Calendar=document.querySelector('[data-module="calendar"]'));
   await page.getByRole('button',{name:'放大日程',exact:true}).click();await page.keyboard.press('Escape');
   for(const name of ['日程','待办','Agent'])await page.getByRole('button',{name:`关闭${name}`,exact:true}).click();
   assert.equal(await page.locator('#home').isVisible(),true);
   await page.locator('#home [data-action="preset"][data-id="notes"]').click();
   assert.deepEqual((await read()).state,before);assert.equal(await page.evaluate(()=>window.__p3Calendar===document.querySelector('[data-module="calendar"]')),true);
   await page.locator('[data-module="notes"]').getByText('尚未连接笔记库',{exact:true}).waitFor();
  });
  await check('semester-switch-clears-scheduling-mode-and-keeps-records-separate',async()=>{
   await row('甲任务隐藏时修改').getByRole('button',{name:'框选排程',exact:true}).click();await page.locator('.calendar-mode:not([hidden])').waitFor();
   b=await createSemester('整体验收乙');assert.equal(await page.locator('.calendar-mode').isVisible(),false);assert.equal(await page.locator('.todo-row').count(),0);
   await mutate([{entityType:'todo',op:'create',after:{title:'乙独立待办'}}]);await row('乙独立待办').waitFor();
   await selectSemester(a);await row('甲任务隐藏时修改').waitFor();assert.equal(await row('乙独立待办').count(),0);
   await command('next');await page.locator(`[data-id="${courseA}"]`).waitFor();await selectSemester(b);assert.equal(await page.locator('.calendar-block').count(),0);
   await selectSemester(a);await command('this-week');
  });
  await check('external-active-semester-event-follows-shared-service-and-rejects-old-draft',async()=>{
   await row('甲任务隐藏时修改').getByRole('button',{name:'编辑待办',exact:true}).click();await label('名称').fill('旧学期草稿不得误写');
   assert.equal((await call('semesters.switch',{semesterId:b})).ok,true);
   await page.waitForFunction(id=>document.querySelector('[data-control="semester"]').value===id,b);
   await save();await dialog().locator('.form-error').filter({hasText:'学期已切换'}).waitFor();
   assert.equal(await label('名称').inputValue(),'旧学期草稿不得误写');await cancel();
   assert.equal((await read(a)).state.todos.some(t=>t.title==='旧学期草稿不得误写'),false);assert.equal((await read(b)).state.todos.some(t=>t.title==='旧学期草稿不得误写'),false);
   await selectSemester(a);
  });
  await check('refresh-preserves-open-draft-and-stale-delete-is-rejected',async()=>{
   await row('甲任务隐藏时修改').getByRole('button',{name:'删除待办',exact:true}).click();
   await mutate([{entityType:'todo',op:'create',after:{title:'删除确认后的新增'}}]);await save();await dialog().locator('.form-error').filter({hasText:'STALE_VERSION'}).waitFor();await cancel();
   await row('甲任务隐藏时修改').waitFor();await row('删除确认后的新增').waitFor();
  });
  await check('invalid-batch-is-atomic-and-failed-state-refreshes-both-modules',async()=>{
   let state=(await read()).state;const before=state;
   const invalid=await call('mutate',{semesterId:a,expectedRevision:state.revision,idempotencyKey:randomUUID(),changes:[{entityType:'todo',op:'create',after:{title:'原子批次不得保留'}},{entityType:'schedule',op:'create',after:{todoId:todoA,date:today,startTime:'10:15',endTime:'11:00',startPeriod:3,endPeriod:4}}]});
   assert.equal(invalid.ok,false);assert.deepEqual((await read()).state,before);
   const item=state.schedules.find(s=>s.id===scheduleA);await mutate([{entityType:'schedule',entityId:item.id,baseVersion:item.version,op:'update',after:{failed:true,done:true}}]);
   await page.locator(`[data-id="${scheduleA}"].failed`).waitFor();await row('甲任务隐藏时修改').getByText('0/1 已完成 · 1 失败',{exact:true}).waitFor();
   assert.equal((await read()).state.schedules.find(s=>s.id===scheduleA).done,false);
  });
  await check('all-semester-export-roundtrip-and-undo-refresh-shared-views',async()=>{
   const out=path.join(runDir,'synthetic-export.json');await app.evaluate(({dialog},out)=>dialog.showSaveDialog=async()=>({canceled:false,filePath:out}),out);
   await command('export');await dialog().getByRole('button',{name:'选择位置并导出',exact:true}).click();await closed();assert.equal(fs.existsSync(out),true);
   const bytes=fs.readFileSync(out),transfer=(method,input)=>page.evaluate(({method,input})=>window.workbench.transfer(method,input),{method,input});
   await app.evaluate(({dialog},out)=>dialog.showOpenDialog=async()=>({canceled:false,filePaths:[out]}),out);
   const picked=await transfer('pick',{});assert.equal(picked.ok,true);const batch=await transfer('preview',{token:picked.data.token,mode:'as-new',sourceSemesterId:a});assert.equal(batch.ok,true);
   const before=(await read()).state,applied=await transfer('apply',{id:batch.data.id,revision:batch.data.revision,contentHash:batch.data.contentHash,idempotencyKey:`overall:${batch.data.id}`});assert.equal(applied.ok,true,JSON.stringify(applied));
   await page.waitForFunction(()=>document.querySelectorAll('[data-control="semester"] option').length===3);
   const active=(await read()).state;await page.waitForFunction(id=>document.querySelector('[data-control="semester"]').value===id,active.semester.id);await row('甲任务隐藏时修改').waitFor();
   assert.equal((await transfer('undo',{id:batch.data.id})).ok,true);await page.waitForFunction(()=>document.querySelectorAll('[data-control="semester"] option').length===2);
   assert.deepEqual((await read()).state,before);assert.deepEqual(fs.readFileSync(out),bytes);await transfer('release',{token:picked.data.token});
  });
  await check('all-todo-types-counts-pin-and-sort-match-service-projection',async()=>{
   await mutate(['normal','routine','undated'].flatMap(todoType=>[
    {entityType:'todo',op:'create',after:{title:`排序置顶${todoType}`,todoType,pinned:true,done:todoType!=='routine',importance:1}},
    {entityType:'todo',op:'create',after:{title:`排序高分${todoType}`,todoType,importance:5,...(todoType==='normal'?{dueDate:'2020-01-01'}:{})}},
   ]));
   for(const type of ['normal','routine','undated']){
    await page.locator(`[data-time="type"][data-id="${type}"]`).click();
    for(const sortBy of type==='routine'?['priority']:['priority','urgency','importance']){
     if(type!=='routine')await label('排序').selectOption(sortBy);
     const expected=await page.evaluate(async({today,type,sortBy})=>(await window.workbench.time('snapshot',{today,sortBy})).data.todos[type].map(t=>t.title),{today,type,sortBy});
     await page.waitForFunction(expected=>JSON.stringify(Array.from(document.querySelectorAll('.todo-heading strong'),n=>n.textContent))===JSON.stringify(expected),expected);
     assert.ok((await page.locator(`[data-time="type"][data-id="${type}"]`).textContent()).endsWith(String(expected.length)));
     assert.equal(expected[0],`排序置顶${type}`);
    }
    const item=row(`排序高分${type}`);await item.getByRole('button',{name:'置顶',exact:true}).click();await item.getByRole('button',{name:'取消置顶',exact:true}).waitFor();
    await item.getByRole('button',{name:'取消置顶',exact:true}).click();await item.getByRole('button',{name:'置顶',exact:true}).waitFor();
   }
   await page.locator('[data-time="type"][data-id="normal"]').click();await label('排序').selectOption('priority');
  });
  await check('pending-save-blocks-escape-backdrop-and-duplicate-submit',async()=>{
   await app.evaluate(({ipcMain})=>{
    global.__p3TimeHandler=ipcMain._invokeHandlers.get('time:call');global.__p3SaveCalls=0;ipcMain.removeHandler('time:call');
    ipcMain.handle('time:call',async(event,method,input)=>{const result=await global.__p3TimeHandler(event,method,input);
     if(method==='mutate'&&input.changes?.some(c=>c.after?.title==='待返回保存')){global.__p3SaveCalls++;await new Promise(resolve=>global.__p3ReleaseSave=resolve);}return result;});
   });
   await command('todo-new');await label('名称').fill('待返回保存');await save();
   await page.waitForFunction(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data.state.todos.some(t=>t.title==='待返回保存'),today);
   await page.keyboard.press('Escape');assert.equal(await dialog().count(),1);assert.equal(await dialog().locator('[type="submit"]').isDisabled(),true);
   await page.evaluate(()=>document.querySelector('dialog form').requestSubmit());await page.mouse.click(1,1);assert.equal(await dialog().count(),1);
   assert.equal(await app.evaluate(()=>global.__p3SaveCalls),1);await app.evaluate(()=>global.__p3ReleaseSave());await closed();
   assert.equal((await read()).state.todos.filter(t=>t.title==='待返回保存').length,1);
   await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('time:call');ipcMain.handle('time:call',global.__p3TimeHandler);delete global.__p3TimeHandler;delete global.__p3ReleaseSave;});
  });
  await check('zoomed-business-layout-keeps-controls-reachable-and-no-overlap',async()=>{
   await page.locator('#workspace [data-action="preset"][data-id="agent"]').click();
   for(const [width,height,zoom]of [[1366,768,1],[1440,900,1.25],[820,600,1.25]]){
    await app.evaluate(({BrowserWindow},[w,h,z])=>{const win=BrowserWindow.getAllWindows()[0];win.setSize(w,h);win.webContents.setZoomFactor(z);},[width,height,zoom]);await page.waitForTimeout(120);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.ok(await page.locator('.todo-list').evaluate(n=>n.clientHeight>=40));
    await command('todo-new');await label('名称').fill('缩放取消草稿');await dialog().locator('[type="submit"]').scrollIntoViewIfNeeded();assert.ok(await dialog().locator('[type="submit"]').isVisible());
    assert.ok(await dialog().evaluate(d=>d.getBoundingClientRect().bottom<=innerHeight&&d.scrollWidth<=d.clientWidth));await cancel();
    const captured=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.capturePage().then(image=>image.toDataURL()));
    fs.writeFileSync(path.join(runDir,`overall-${width}-${zoom}.png`),Buffer.from(captured.split(',')[1],'base64'),{flag:'wx'});
   }
   await app.evaluate(({BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0];win.setSize(1440,900);win.webContents.setZoomFactor(1);});
  });
  await check('reopen-persists-both-semesters-layout-and-remains-offline',async()=>{
   const aa=(await read(a)).state,bb=(await read(b)).state;assert.equal(await app.evaluate(()=>global.__p3Requests),0);
   await app.close();await launch();await page.locator('.calendar-days').waitFor();assert.deepEqual((await read(a)).state,aa);assert.deepEqual((await read(b)).state,bb);
   assert.equal(await page.locator('[data-module="agent"]').isVisible(),true);assert.equal(await app.evaluate(()=>global.__p3Requests),0);
  });
  await check('corrupt-database-is-explicit-and-original-bytes-are-preserved',async()=>{
   await app.close();const corrupt=path.join(runDir,'corrupt-profile');fs.mkdirSync(corrupt);const filename=path.join(corrupt,'time-workbench.sqlite'),bytes=Buffer.from('synthetic-invalid-sqlite-do-not-replace');fs.writeFileSync(filename,bytes,{flag:'wx'});
   const hash=createHash('sha256').update(bytes).digest('hex');await launch(corrupt);await page.locator('.module-entry[data-id="calendar"]').click();
   await page.locator('.time-notice').filter({hasText:'时间数据库无法打开'}).waitFor();assert.equal(await page.getByText('尚无学期',{exact:true}).count(),0);assert.equal(await page.locator('[data-time="new-semester"]').count(),0);
   await app.close();app=null;assert.equal(createHash('sha256').update(fs.readFileSync(filename)).digest('hex'),hash);
  });
  assert.deepEqual(errors,[]);
 }catch(error){failure=String(error.stack||error);if(page&&!page.isClosed()){await page.screenshot({path:path.join(runDir,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(runDir,'failure-dom.txt'),await page.locator('body').innerText().catch(()=>''),{flag:'wx'});}}
 finally{if(app)await app.close();}
 const summary={pass:!failure,failure,failedCheck:failure?currentCheck:null,results,runDir,scope:'P3-04 synthetic-only integration; offline, cross-module and semester, events, export/undo, corrupt database; no real notes or DSH'};
 fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx'});console.log(JSON.stringify(summary,null,2));process.exitCode=failure?1:0;
})();
