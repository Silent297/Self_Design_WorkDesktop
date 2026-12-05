const {_electron}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {prepare,root}=require('./runtime.cjs');
const runDir=path.join(root,'_work/p3',`p3-03b1-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
const localDate=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const now=new Date(),today=localDate(now),start=new Date(now);start.setDate(start.getDate()-(start.getDay()+6)%7);const monday=localDate(start);
const results=[],errors=[];let app,page;
(async()=>{
 const runtime=prepare(),env={...process.env,P3_USER_DATA:path.join(runDir,'profile')};delete env.ELECTRON_RUN_AS_NODE;
 const launch=async()=>{app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});page=await app.firstWindow();page.on('pageerror',e=>errors.push(String(e)));await page.waitForSelector('.module-entry',{state:'attached'});await page.waitForFunction(()=>!document.querySelector('#app').inert);};
 const command=action=>page.locator(`[data-time="${action}"]`).first().click();
 const save=()=>page.locator('dialog[open]').getByRole('button',{name:'保存',exact:true}).click();
 const closed=()=>page.waitForFunction(()=>!document.querySelector('.time-dialog').open);
 const cancel=()=>page.locator('dialog[open]').getByRole('button',{name:'取消',exact:true}).click();
 const read=()=>page.evaluate(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data,today);
 const titles=()=>page.locator('.todo-heading strong').allTextContents();
 const row=title=>page.locator('.todo-row').filter({has:page.locator('strong',{hasText:title})});
 async function check(name,fn){await fn();results.push({name,pass:true});}
 async function seedTodos(items){
  const result=await page.evaluate(async({today,items})=>{
   const {data:{state}}=await window.workbench.time('snapshot',{today,sortBy:'priority'});
   return window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:crypto.randomUUID(),changes:items.map(after=>({entityType:'todo',op:'create',after}))});
  },{today,items});assert.equal(result.ok,true,JSON.stringify(result));
 }
 let failure=null;
 try{
  await launch();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,900));
  await page.locator('.module-entry[data-id="calendar"]').click();
  await check('todo-important-is-independent-of-numeric-importance',async()=>{
   await command('new-semester');await page.getByLabel('学期名称',{exact:true}).fill('操作验收学期');await page.getByLabel('首周周一',{exact:true}).fill(monday);await save();await closed();
   await command('todo-new');await page.getByLabel('名称',{exact:true}).fill('独立重要待办');await page.getByLabel('重要性',{exact:true}).fill('2');await page.getByLabel('重要标记（独立于重要性）',{exact:true}).check();await save();await closed();
   await page.waitForSelector('.todo-row.important');const item=(await read()).state.todos[0];assert.equal(item.important,true);assert.equal(item.importance,2);
  });
  await check('course-period-form-and-minute-conversion',async()=>{
   await command('course-new');await page.getByLabel('课程名称',{exact:true}).fill('节次课程');await page.getByLabel('时间输入',{exact:true}).selectOption('period');await page.getByLabel('开始节次',{exact:true}).selectOption('2');await page.getByLabel('结束节次',{exact:true}).selectOption('3');await save();await closed();
   let item=(await read()).blocks.find(b=>b.entityType==='course');assert.deepEqual(item.range,[520,630]);assert.equal(item.startTime,null);
   await page.locator('[data-time="course-edit"]').click();assert.equal(await page.getByLabel('时间输入',{exact:true}).inputValue(),'period');
   await page.screenshot({path:path.join(runDir,'period-form.png')});
   await page.getByLabel('时间输入',{exact:true}).selectOption('minute');assert.equal(await page.getByLabel('开始时间',{exact:true}).inputValue(),'08:40');
   await page.getByLabel('开始时间',{exact:true}).fill('12:30');await page.getByLabel('结束时间',{exact:true}).fill('13:00');await save();await closed();
   item=(await read()).blocks.find(b=>b.entityType==='course');assert.deepEqual(item.range,[750,780]);assert.deepEqual([item.startPeriod,item.endPeriod],[5,5]);
  });
  await check('schedule-periods-and-independent-important',async()=>{
   await command('todo-schedule');assert.equal(await page.getByLabel('日程重要标记',{exact:true}).isChecked(),true);
   await page.getByLabel('时间输入',{exact:true}).selectOption('period');await page.getByLabel('开始节次',{exact:true}).selectOption('6');await page.getByLabel('结束节次',{exact:true}).selectOption('7');await page.getByLabel('日程重要标记',{exact:true}).uncheck();await save();await closed();
   const data=await read();assert.deepEqual(data.blocks.find(b=>b.entityType==='schedule').range,[840,935]);assert.equal(data.state.schedules[0].important,false);assert.equal(data.state.todos[0].important,true);
  });
  await check('schedule-minute-24h-and-failed-style-priority',async()=>{
   await page.locator('[data-time="schedule-edit"]').click();await page.getByLabel('时间输入',{exact:true}).selectOption('minute');await page.getByLabel('开始时间',{exact:true}).fill('23:00');await page.getByLabel('结束时间',{exact:true}).fill('24:00');await page.getByLabel('日程重要标记',{exact:true}).check();await save();await closed();
   let data=await read();assert.deepEqual(data.blocks.find(b=>b.entityType==='schedule').range,[1380,1440]);assert.equal(data.state.todos[0].importance,2);
   await page.locator('[data-time="schedule-edit"]').click();await command('schedule-failed');await closed();await page.waitForSelector('.calendar-block.failed');assert.equal(await page.locator('.calendar-block.failed.important').count(),0);
  });
  await check('routine-buttons-and-actual-drag-reorder',async()=>{
   await seedTodos([{title:'日常甲',todoType:'routine'},{title:'日常乙',todoType:'routine'},{title:'日常丙',todoType:'routine'},{title:'置顶日常',todoType:'routine',pinned:true}]);
   await page.locator('[data-time="type"][data-id="routine"]').click();await page.waitForFunction(()=>document.querySelectorAll('.todo-row').length===4);
   assert.deepEqual(await titles(),['置顶日常','日常甲','日常乙','日常丙']);assert.equal(await row('日常甲').getByRole('button',{name:'上移',exact:true}).isDisabled(),true);
   await row('日常乙').getByRole('button',{name:'上移',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.todo-heading strong')[1].textContent==='日常乙');
   await row('日常丙').dragTo(row('日常乙'));await page.waitForFunction(()=>document.querySelectorAll('.todo-heading strong')[1].textContent==='日常丙');
   assert.deepEqual(await titles(),['置顶日常','日常丙','日常乙','日常甲']);
  });
  await check('routine-cannot-cross-pinned-group',async()=>{
   const before=(await read()).state.revision;
   await row('日常丙').dragTo(row('置顶日常'));assert.deepEqual(await titles(),['置顶日常','日常丙','日常乙','日常甲']);assert.equal((await read()).state.revision,before);
   await page.screenshot({path:path.join(runDir,'routine-order.png')});
  });
  await check('stale-drag-rejected-without-changing-order',async()=>{
   await row('日常甲').dispatchEvent('dragstart',{dataTransfer:await page.evaluateHandle(()=>new DataTransfer())});
   await seedTodos([{title:'并发新增项',todoType:'undated'}]);
   await row('日常乙').dispatchEvent('drop');await page.locator('.time-notice').filter({hasText:'STALE_VERSION'}).waitFor();assert.deepEqual(await titles(),['置顶日常','日常丙','日常乙','日常甲']);
  });
  await check('reopen-persists-manual-order-and-flags',async()=>{
   await app.close();await launch();await page.locator('[data-time="type"][data-id="routine"]').click();assert.deepEqual(await titles(),['置顶日常','日常丙','日常乙','日常甲']);assert.equal((await read()).state.todos.find(t=>t.title==='独立重要待办').important,true);
  });
  await check('last-semester-cannot-be-deleted',async()=>{
   await command('settings');assert.equal(await page.getByRole('button',{name:'删除学期',exact:true}).isDisabled(),true);await cancel();
  });
  await check('semester-delete-review-cancel-and-stale-rejection',async()=>{
   const original=(await read()).state.semester.id;
   await command('new-semester');await page.getByLabel('学期名称',{exact:true}).fill('保留学期');await page.getByLabel('首周周一',{exact:true}).fill(monday);await save();await closed();await seedTodos([{title:'应保留的记录'}]);
   await page.locator('[data-control="semester"]').selectOption(original);await page.waitForFunction(()=>document.querySelectorAll('[data-time="course-edit"]').length===1);
   await command('settings');await command('semester-delete');await page.getByText(/1 门课程、6 项待办、1 条日程/).waitFor();await cancel();assert.equal((await read()).semesters.length,2);
   await command('settings');await command('semester-delete');await seedTodos([{title:'确认后新增项'}]);await page.getByLabel('输入“删除”确认',{exact:true}).fill('删除');await page.locator('dialog[open]').getByRole('button',{name:'删除学期',exact:true}).click();await page.locator('.form-error').filter({hasText:'STALE_VERSION'}).waitFor();assert.equal((await read()).semesters.length,2);await cancel();
  });
  await check('semester-delete-switches-and-preserves-other-records',async()=>{
   await command('settings');await command('semester-delete');await page.getByLabel('输入“删除”确认',{exact:true}).fill('删除');await page.locator('dialog[open]').getByRole('button',{name:'删除学期',exact:true}).click();await closed();
   const data=await read();assert.equal(data.semesters.length,1);assert.equal(data.state.semester.name,'保留学期');assert.deepEqual(data.state.todos.map(t=>t.title),['应保留的记录']);assert.equal(data.state.courses.length,0);assert.equal(data.state.schedules.length,0);
  });
  await check('small-window-form-and-screenshots',async()=>{
   await page.locator('[data-time="type"][data-id="normal"]').click();await command('todo-schedule');
   for(const size of [[1440,900],[820,600]]){
    await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setSize(...size),size);await page.waitForTimeout(120);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.ok(await page.locator('dialog.time-dialog').evaluate(d=>d.getBoundingClientRect().right<=innerWidth&&d.getBoundingClientRect().bottom<=innerHeight));
    await page.screenshot({path:path.join(runDir,`form-${size[0]}.png`)});
   }await cancel();
  });
  assert.deepEqual(errors,[]);
 }catch(error){failure=String(error.stack||error);if(page&&!page.isClosed())await page.screenshot({path:path.join(runDir,'failure.png')}).catch(()=>{});}
 finally{if(app)await app.close();}
 const summary={pass:!failure,failure,results,runDir,scope:'P3-03B1 synthetic UI: time modes, independent flags, routine sorting and semester deletion'};
 fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx'});console.log(JSON.stringify(summary,null,2));process.exitCode=failure?1:0;
})();
