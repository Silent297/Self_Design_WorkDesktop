const {_electron}=require('playwright');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');const {prepare,root}=require('./runtime.cjs');
const runDir=path.join(root,'_work/p3',`p3-03a-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
const localDate=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const now=new Date(),day=localDate(now),start=new Date(now);start.setDate(start.getDate()-(start.getDay()+6)%7);
const monday=localDate(start),tuesday=new Date(start);tuesday.setDate(tuesday.getDate()+1);
const holiday=new Date(start);holiday.setDate(holiday.getDate()+13);const holidayDate=localDate(holiday);
const results=[];let app;
(async()=>{
 const runtime=prepare(),env={...process.env,P3_USER_DATA:path.join(runDir,'profile')};delete env.ELECTRON_RUN_AS_NODE;
 const launch=()=>_electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});
 let failure=null;
 try{
  app=await launch();let page=await app.firstWindow();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  const check=async(name,fn)=>{await fn();results.push({name,pass:true});};
  await page.waitForSelector('.module-entry');await page.waitForFunction(()=>!document.querySelector('#app').inert);
  await page.locator('.module-entry[data-id="calendar"]').click();
  const command=(action)=>page.locator(`[data-time="${action}"]`).first().click();
  const save=()=>page.locator('dialog[open]').getByRole('button',{name:'保存',exact:true}).click();
  const closed=()=>page.waitForFunction(()=>!document.querySelector('dialog').open);
  await check('create-empty-semester-and-settings',async()=>{
   await command('new-semester');await page.getByLabel('学期名称',{exact:true}).fill('UI合成学期');await page.getByLabel('首周周一',{exact:true}).fill(monday);await save();await closed();
   await page.waitForSelector('.calendar-days');
  });
  await check('semester-settings-validation-and-switch',async()=>{
   const first=await page.locator('[data-control="semester"]').inputValue();
   await command('settings');await page.getByLabel('首周周一',{exact:true}).fill(localDate(tuesday));await save();
   await page.locator('dialog .form-error').filter({hasText:'VALIDATION_ERROR'}).waitFor();
   await page.getByLabel('首周周一',{exact:true}).fill(monday);await page.getByLabel('节假日',{exact:true}).fill(`${holidayDate},${holidayDate}`);await save();await closed();
   await command('next');await page.waitForSelector('.calendar-lane.holiday');await command('this-week');
   await command('new-semester');await page.getByLabel('学期名称',{exact:true}).fill('UI第二学期');await page.getByLabel('首周周一',{exact:true}).fill(monday);await save();await closed();
   await page.locator('[data-control="semester"]').selectOption(first);
   await page.waitForFunction(id=>document.querySelector('[data-control="semester"]').value===id,first);
  });
  await check('create-todo-with-duration',async()=>{
   await command('todo-new');await page.getByLabel('名称',{exact:true}).fill('合成学习任务');await page.getByLabel('预计耗时（分钟，可留空）',{exact:true}).fill('60');await save();await closed();
   await page.locator('.todo-row').filter({hasText:'合成学习任务'}).waitFor();
  });
  await check('edit-pin-and-mark-todo',async()=>{
   await command('todo-edit');await page.getByLabel('名称',{exact:true}).fill('合成学习任务修改');await save();await closed();
   await command('todo-pin');await page.locator('.todo-meta').getByText('已置顶',{exact:true}).waitFor();
   await page.getByLabel('完成 合成学习任务修改',{exact:true}).check();await page.waitForSelector('.todo-row.done');
   await page.getByLabel('完成 合成学习任务修改',{exact:true}).uncheck();
  });
  await check('stale-form-retains-draft-and-independent-important',async()=>{
   await command('todo-edit');await page.getByLabel('名称',{exact:true}).fill('不得覆盖的草稿');
   const changed=await page.evaluate(async today=>{
    const {data:{state}}=await window.workbench.time('snapshot',{today,sortBy:'priority'}),item=state.todos[0];
    return window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:crypto.randomUUID(),changes:[{entityType:'todo',entityId:item.id,baseVersion:item.version,op:'update',after:{important:true}}]});
   },day);assert.equal(changed.ok,true);
   await save();await page.locator('dialog .form-error').filter({hasText:'STALE_VERSION'}).waitFor();
   assert.equal(await page.getByLabel('名称',{exact:true}).inputValue(),'不得覆盖的草稿');await page.getByRole('button',{name:'取消',exact:true}).click();
   await command('todo-edit');assert.equal(await page.getByLabel('名称',{exact:true}).inputValue(),'合成学习任务修改');await save();await closed();
   assert.equal(await page.evaluate(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data.state.todos[0].important,day),true);
  });
  await check('routine-undated-forms-and-literal-title',async()=>{
   for(const type of ['routine','undated']){
    await page.locator(`[data-time="type"][data-id="${type}"]`).click();await command('todo-new');
    await page.getByLabel('名称',{exact:true}).fill('<b>合成特殊类型</b>');assert.equal(await page.getByLabel('截止日期',{exact:true}).isDisabled(),true);await save();await closed();
    assert.equal(await page.locator('.todo-heading strong').textContent(),'<b>合成特殊类型</b>');assert.equal(await page.locator('.todo-heading b').count(),0);
    assert.equal(await page.locator('.todo-heading input').count(),type==='routine'?0:1);
    await command('todo-delete');await save();await closed();
   }
   await page.locator('[data-time="type"][data-id="normal"]').click();
  });
  await check('schedule-create-and-conflict-rejection',async()=>{
   await command('todo-schedule');await page.getByLabel('日期',{exact:true}).fill(day);await page.getByLabel('开始时间',{exact:true}).fill('10:00');await page.getByLabel('结束时间',{exact:true}).fill('11:00');await save();await closed();
   await command('todo-schedule');await page.getByLabel('日期',{exact:true}).fill(day);await page.getByLabel('开始时间',{exact:true}).fill('10:30');await page.getByLabel('结束时间',{exact:true}).fill('11:30');await save();
   await page.locator('dialog .form-error').filter({hasText:'CONFLICT'}).waitFor();assert.equal(await page.locator('dialog[open]').count(),1);
   await page.getByRole('button',{name:'取消',exact:true}).click();assert.equal(await page.locator('.calendar-block[data-time="schedule-edit"]').count(),1);
  });
  await check('early-morning-range-remains-visible',async()=>{
   await command('todo-schedule');await page.getByLabel('日期',{exact:true}).fill(day);await page.getByLabel('开始时间',{exact:true}).fill('00:15');await page.getByLabel('结束时间',{exact:true}).fill('01:00');await save();await closed();
   const early=page.locator('.calendar-block[title$="00:15–01:00"]');assert.ok(await early.evaluate(node=>parseFloat(node.style.top)>=0));
   assert.equal((await early.textContent()).trim(),'合成学习任务修改');
   assert.equal(await early.evaluate(node=>getComputedStyle(node).fontSize),'13px');
   assert.equal(await early.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(255, 224, 179)');
   await early.click();await command('schedule-delete');await save();await closed();
  });
  await check('course-create-update-and-completion',async()=>{
   await command('course-new');await page.getByLabel('课程名称',{exact:true}).fill('合成课程');await page.getByLabel('开始时间',{exact:true}).fill('08:00');await page.getByLabel('结束时间',{exact:true}).fill('09:00');await save();await closed();
   assert.equal(await page.locator('.calendar-block.course').evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(249, 238, 194)');
   await page.locator('.calendar-block.course').click();await page.getByLabel('课程名称',{exact:true}).fill('合成课程修改');await save();await closed();
   await page.locator('.calendar-block.course').click();await command('course-complete');await closed();await page.waitForSelector('.calendar-block.done');
  });
  await check('grid-toggle-does-not-move-blocks',async()=>{
   const before=await page.locator('.calendar-block').evaluateAll(nodes=>nodes.map(n=>n.style.top));await command('grid-mode');
   assert.deepEqual(await page.locator('.calendar-block').evaluateAll(nodes=>nodes.map(n=>n.style.top)),before);
  });
  await check('stale-dialog-status-does-not-flip-new-state',async()=>{
   await page.locator('.calendar-block[data-time="schedule-edit"]').click();
   const result=await page.evaluate(async today=>{
    const {data:{state}}=await window.workbench.time('snapshot',{today,sortBy:'priority'}),item=state.schedules[0];
    return window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:crypto.randomUUID(),changes:[{entityType:'schedule',entityId:item.id,baseVersion:item.version,op:'update',after:{done:true}}]});
   },day);assert.equal(result.ok,true);
   await command('schedule-complete');await page.locator('dialog .form-error').filter({hasText:'STALE_VERSION'}).waitFor();
   await page.getByRole('button',{name:'取消',exact:true}).click();
   assert.equal(await page.evaluate(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data.state.schedules[0].done,day),true);
  });
  await check('schedule-failed-and-bulk-completion',async()=>{
   await page.locator('.calendar-block[data-time="schedule-edit"]').click();await command('schedule-failed');await closed();await page.waitForSelector('.calendar-block.failed');
   await page.getByLabel('完成 合成学习任务修改',{exact:true}).check();await page.waitForSelector('.todo-row.done');
  });
  await check('stale-write-and-protected-method-denied',async()=>{
   const result=await page.evaluate(async today=>{
    const s=await window.workbench.time('snapshot',{today,sortBy:'priority'}),state=s.data.state;
    const a=await window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision-1,idempotencyKey:crypto.randomUUID(),changes:[{entityType:'todo',op:'create',after:{title:'must-not-write'}}]});
    const b=await window.workbench.time('approve',{});return [a,b];
   },day);assert.equal(result[0].error.code,'STALE_VERSION');assert.equal(result[1].ok,false);
  });
  await check('three-module-resize-screenshots',async()=>{
   await page.locator('#workspace [data-action="preset"][data-id="agent"]').click();
   for(const [width,height]of [[1440,900],[820,600]]){
    await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setSize(...size),[width,height]);await page.waitForTimeout(120);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.ok(await page.locator('.todo-list').evaluate(node=>node.clientHeight>=40));
    const widths=await page.locator('.calendar-block').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().width));
    const laneWidth=await page.locator('.calendar-lane').first().evaluate(node=>node.getBoundingClientRect().width);
    assert.ok(widths.every(width=>width<=laneWidth));
    await page.screenshot({path:path.join(runDir,`business-${width}.png`)});
   }
  });
  await check('restart-retains-business-data',async()=>{
   await app.close();app=await launch();page=await app.firstWindow();page.on('pageerror',e=>errors.push(String(e)));await page.waitForSelector('.todo-row');
   assert.equal(await page.locator('.todo-row').count(),1);assert.equal(await page.locator('.calendar-block').count(),2);
  });
  await check('todo-recycle-bin-archives-and-reopens',async()=>{
   await command('todo-trash');await page.getByText('回收站为空',{exact:true}).waitFor();
   await page.getByRole('button',{name:'关闭',exact:true}).click();await closed();
   const future=new Date(now);future.setDate(future.getDate()+8);await page.clock.setFixedTime(future);
   await page.getByLabel('排序',{exact:true}).selectOption('urgency');await page.locator('.todo-list .todo-row').waitFor({state:'detached'});
   assert.equal(await page.locator('.calendar-block').count(),2);
   await command('todo-trash');const trash=page.locator('dialog[open]');
   await trash.getByText('合成学习任务修改',{exact:true}).waitFor();
   assert.equal(await trash.getByText(`完成于 ${day}`,{exact:true}).count(),1);
   await trash.getByRole('button',{name:'取消完成',exact:true}).click();await closed();
   await page.locator('.todo-list .todo-row:not(.done)').waitFor();
   await command('todo-trash');await page.getByText('回收站为空',{exact:true}).waitFor();
   await page.getByRole('button',{name:'关闭',exact:true}).click();await closed();
   await page.clock.setFixedTime(new Date());
  });
  await check('delete-todo-cascades-and-course-delete',async()=>{
   await command('todo-delete');await save();await closed();assert.equal(await page.locator('.todo-row').count(),0);assert.equal(await page.locator('.calendar-block').count(),1);
   await page.locator('.calendar-block').click();await command('course-delete');await save();await closed();assert.equal(await page.locator('.calendar-block').count(),0);
  });
  assert.deepEqual(errors,[]);
 }catch(error){failure=String(error.stack||error);}
 finally{if(app)await app.close();}
 const summary={pass:!failure,failure,results,runtime,runDir,scope:'P3-03A synthetic business UI; no old data or DSH'};
 fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx'});console.log(JSON.stringify(summary,null,2));process.exitCode=failure?1:0;
})();
