const {_electron}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {prepare,root}=require('./runtime.cjs');
const runDir=path.join(root,'_work/p3',`p3-03b6-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
const results=[],errors=[];let app,page,failure=null;
(async()=>{
 const runtime=prepare(),env={...process.env,P3_USER_DATA:path.join(runDir,'profile')};delete env.ELECTRON_RUN_AS_NODE;
 const launch=async()=>{app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});page=await app.firstWindow();page.on('pageerror',e=>errors.push(String(e)));await page.waitForSelector('.module-entry',{state:'attached'});await page.waitForFunction(()=>!document.querySelector('#app').inert);};
 const command=name=>page.locator(`[data-time="${name}"]`).first().click(),label=name=>page.getByLabel(name,{exact:true});
 const dialog=()=>page.locator('dialog[open]'),preview=()=>dialog().getByRole('button',{name:'预检计划',exact:true}).click(),create=()=>dialog().getByRole('button',{name:'创建可排日程',exact:true}),output=()=>page.locator('.repeat-preview');
 const closed=()=>page.waitForFunction(()=>!document.querySelector('dialog').open),cancel=async()=>{await dialog().getByRole('button',{name:'取消',exact:true}).click();await closed();};
 const read=()=>page.evaluate(async()=>(await window.workbench.time('snapshot',{today:'2026-11-12',sortBy:'priority'})).data);
 const mutate=changes=>page.evaluate(async changes=>{const {data:{state}}=await window.workbench.time('snapshot',{today:'2026-11-12',sortBy:'priority'});return window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:crypto.randomUUID(),changes});},changes);
 const check=async(name,fn)=>{await fn();results.push({name,pass:true});};
 async function open(title='每日学习',start='2026-11-12'){await command('repeat-new');await label('计划名称').fill(title);await label('开始日期').fill(start);}
 async function summary(text){await output().getByText(text,{exact:false}).first().waitFor();}
 try {
  await launch();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,900));await page.locator('.module-entry[data-id="calendar"]').click();
  await command('new-semester');await label('学期名称').fill('重复计划合成学期');await label('首周周一').fill('2026-11-09');await dialog().getByRole('button',{name:'保存',exact:true}).click();await closed();
  await check('no-preview-and-cancel-are-zero-write',async()=>{
   const before=(await read()).state;await open();assert.equal(await create().isDisabled(),true);await label('计划名称').press('Enter');assert.deepEqual((await read()).state,before);
   await preview();await summary('共 28 天，可排 28 天，跳过 0 天');assert.equal(await output().locator('ol li').count(),20);assert.equal(await output().locator('details summary').textContent(),'其余 8 天');assert.deepEqual((await read()).state,before);await cancel();assert.deepEqual((await read()).state,before);
  });
  await check('daily-four-weeks-is-28-and-parent-is-routine',async()=>{
   await open();await label('重要标记').check();await preview();await summary('2026-11-12 至 2026-12-09');await create().click();await closed();await page.locator('.todo-row strong').filter({hasText:'每日学习'}).waitFor();
   const {state}=await read(),dates=state.schedules.map(s=>s.date).sort();assert.equal(state.todos.length,1);assert.equal(state.todos[0].todoType,'routine');assert.equal(state.todos[0].importance,5);assert.equal(state.todos[0].dueDate,null);assert.equal(state.schedules.length,28);assert.equal(dates[0],'2026-11-12');assert.equal(dates.at(-1),'2026-12-09');assert.ok(state.schedules.every(s=>s.important));await page.locator('.time-notice').filter({hasText:'28 条日程，跳过 0 天'}).waitFor();
  });
  await check('all-conflicts-retains-draft-and-adjustment-requires-new-review',async()=>{
   const before=(await read()).state;await open('全冲突后调整');await preview();await summary('可排 0 天，跳过 28 天');assert.equal(await create().isDisabled(),true);assert.deepEqual((await read()).state,before);
   await label('开始时间').fill('10:00');assert.equal(await create().isDisabled(),true);await summary('内容已变化');await preview();await summary('可排 28 天，跳过 0 天');assert.equal(await label('计划名称').inputValue(),'全冲突后调整');await create().click();await closed();assert.equal((await read()).state.todos.length,2);assert.equal((await read()).state.schedules.length,56);
  });
  await check('weekly-weekdays-use-complete-window-and-empty-selection-is-invalid',async()=>{
   await open('每周指定');await label('重复方式').selectOption('weekly');for(const day of ['周一','周二','周三','周四','周五'])await dialog().getByLabel(day,{exact:true}).uncheck();await preview();await page.locator('.form-error').filter({hasText:'至少一个星期'}).waitFor();assert.equal(await create().isDisabled(),true);
   await dialog().getByLabel('周一',{exact:true}).check();await dialog().getByLabel('周四',{exact:true}).check();await label('开始时间').fill('11:00');await preview();await summary('共 8 天，可排 8 天');await create().click();await closed();const state=(await read()).state,parent=state.todos.find(t=>t.title==='每周指定');assert.equal(state.schedules.filter(s=>s.todoId===parent.id).length,8);assert.equal(parent.order,2);
  });
  await check('holiday-course-and-schedule-conflicts-are-explicit-and-only-available-write',async()=>{
   await command('settings');await label('节假日').fill('2026-12-11,2026-12-11');await dialog().getByRole('button',{name:'保存',exact:true}).click();await closed();
   assert.equal((await mutate([{entityType:'course',op:'create',after:{name:'占用课程',day:0,startPeriod:1,endPeriod:1,startTime:'12:00',endTime:'13:00',startWeek:1,endWeek:18}},{entityType:'schedule',op:'create',after:{todoId:(await read()).state.todos[0].id,date:'2026-12-12',startPeriod:1,endPeriod:1,startTime:'12:00',endTime:'13:00'}}])).ok,true);
   await page.locator('.calendar-block').filter({hasText:'占用课程'}).waitFor();await open('部分冲突','2026-12-10');await label('开始时间').fill('12:00');await label('持续周数').fill('1');const before=(await read()).state;await preview();await summary('共 7 天，可排 4 天，跳过 3 天');for(const text of ['节假日','与课程冲突','与已有日程冲突'])await output().getByText(text,{exact:false}).waitFor();assert.deepEqual((await read()).state,before);await create().click();await closed();const state=(await read()).state,parent=state.todos.find(t=>t.title==='部分冲突');assert.equal(state.schedules.filter(s=>s.todoId===parent.id).length,4);
  });
  await check('stale-review-rejects-all-writes-and-repreview-keeps-draft',async()=>{
   await open('并发后重检','2026-12-10');await label('开始时间').fill('14:00');await label('持续周数').fill('1');await preview();await summary('可排 6 天');const before=(await read()).state;
   assert.equal((await mutate([{entityType:'todo',op:'create',after:{title:'并发新增'}}])).ok,true);await create().click();await page.locator('.form-error').filter({hasText:'STALE_VERSION'}).waitFor();assert.equal(await create().isDisabled(),true);assert.equal(await label('计划名称').inputValue(),'并发后重检');assert.equal((await read()).state.schedules.length,before.schedules.length);
   await preview();await summary('可排 6 天');await create().click();await closed();assert.equal((await read()).state.schedules.length,before.schedules.length+6);
  });
  await check('invalid-time-range-stays-open-and-midnight-end-is-exact',async()=>{
   await open('午夜计划');await label('开始时间').fill('23:30');await label('每次时长（分钟）').fill('31');await label('持续周数').fill('1');await preview();await page.locator('.form-error').filter({hasText:'24:00'}).waitFor();assert.equal(await create().isDisabled(),true);await label('每次时长（分钟）').fill('30');await preview();await summary('23:30–24:00');await create().click();await closed();const state=(await read()).state,id=state.todos.find(t=>t.title==='午夜计划').id;assert.ok(state.schedules.filter(s=>s.todoId===id).every(s=>s.endTime==='24:00'));
  });
  await check('late-preview-response-cannot-enable-edited-draft-or-reopened-form',async()=>{
   await open('延迟旧预览');await label('开始时间').fill('16:00');await app.evaluate(({ipcMain})=>{global.__repeatOriginal=ipcMain._invokeHandlers.get('time:call');ipcMain.removeHandler('time:call');ipcMain.handle('time:call',async(event,method,input)=>{const result=await global.__repeatOriginal(event,method,input);if(method==='repeatPreview')await new Promise(resolve=>global.__releaseRepeat=resolve);return result;});});
   const held=()=>app.evaluate(async()=>{const end=Date.now()+5000;while(typeof global.__releaseRepeat!=='function'){if(Date.now()>end)throw Error('Preview response was not held');await new Promise(resolve=>setTimeout(resolve,10));}});
   const release=()=>app.evaluate(()=>{global.__releaseRepeat();global.__releaseRepeat=null;});
   await preview();await held();await label('计划名称').fill('改动后的草稿');await release();await page.waitForTimeout(100);assert.equal(await create().isDisabled(),true);await summary('内容已变化');await cancel();
   await open('重开保留隔离');await preview();await held();await cancel();await open('另一个草稿');await release();await page.waitForTimeout(100);assert.equal(await create().isDisabled(),true);assert.equal(await label('计划名称').inputValue(),'另一个草稿');await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('time:call');ipcMain.handle('time:call',global.__repeatOriginal);delete global.__repeatOriginal;delete global.__releaseRepeat;});await cancel();
  });
  await check('lost-save-receipt-retries-same-intent-without-duplicates',async()=>{
   await open('回执丢失重试','2026-12-17');await label('开始时间').fill('17:00');await label('持续周数').fill('1');await preview();await summary('可排 7 天');const before=(await read()).state;
   await app.evaluate(({ipcMain})=>{global.__saveOriginal=ipcMain._invokeHandlers.get('time:call');let lose=true;ipcMain.removeHandler('time:call');ipcMain.handle('time:call',async(event,method,input)=>{const result=await global.__saveOriginal(event,method,input);if(method==='mutate'&&lose&&result.ok){lose=false;return {ok:false,error:{code:'INTERNAL',message:'模拟成功后回执丢失'}};}return result;});});
   await create().click();await page.locator('.form-error').filter({hasText:'结果尚未确认'}).waitFor();assert.equal((await read()).state.schedules.length,before.schedules.length+7);assert.equal(await create().isEnabled(),true);await create().click();await closed();const after=(await read()).state;assert.equal(after.schedules.length,before.schedules.length+7);assert.equal(after.todos.filter(t=>t.title==='回执丢失重试').length,1);
   await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('time:call');ipcMain.handle('time:call',global.__saveOriginal);delete global.__saveOriginal;});
  });
  await check('narrow-zoomed-preview-and-escape-are-zero-write',async()=>{
   await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setSize(820,600);w.webContents.setZoomFactor(1.25);});await page.waitForTimeout(150);const before=(await read()).state;await open('窄窗口预览');await preview();await summary('共 28 天');await output().locator('details summary').click();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await create().scrollIntoViewIfNeeded();assert.equal(await create().evaluate(n=>{const b=n.getBoundingClientRect();return b.top>=0&&b.bottom<=document.documentElement.clientHeight;}),true);const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'repeat-820-125-native.png'),Buffer.from(png,'base64'),{flag:'wx'});await page.keyboard.press('Escape');await closed();assert.deepEqual((await read()).state,before);
  });
  await check('semester-isolation-and-reopen-retain-exact-business-state',async()=>{
   const before=(await read()).state;await command('new-semester');await label('学期名称').fill('重复隔离学期');await dialog().getByRole('button',{name:'保存',exact:true}).click();await closed();assert.equal((await read()).state.todos.length,0);await open('隔离预览');await preview();await summary('可排 28 天');await cancel();await page.locator('[data-control="semester"]').selectOption(before.semester.id);await page.locator('.todo-row strong').filter({hasText:'每日学习'}).waitFor();assert.deepEqual((await read()).state,before);await app.close();await launch();assert.deepEqual((await read()).state,before);
  });
  assert.deepEqual(errors,[]);
 }catch(error){failure=String(error.stack||error);if(page&&!page.isClosed())await page.screenshot({path:path.join(runDir,'failure.png')}).catch(()=>{});}
 finally{if(app)await app.close();}
 const report={pass:!failure,failure,results,runDir,scope:'P3-03B6 synthetic repeat preview and atomic manual batches; no private data or DSH'};fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report,null,2));process.exitCode=failure?1:0;
})();
