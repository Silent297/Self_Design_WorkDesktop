const {_electron}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {prepare,root}=require('./runtime.cjs');
const runDir=path.join(root,'_work/p3',`p3-03b2-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
const localDate=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const now=new Date(),today=localDate(now),start=new Date(now);start.setDate(start.getDate()-(start.getDay()+6)%7);const monday=localDate(start);
const results=[],errors=[];let app,page;
(async()=>{
 const runtime=prepare(),profile=path.join(runDir,'profile'),viewFile=path.join(profile,'workbench-layout','time-view.json');
 const env={...process.env,P3_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;
 const launch=async()=>{
  app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});page=await app.firstWindow();page.on('pageerror',e=>errors.push(String(e)));
  await page.waitForSelector('.module-entry',{state:'attached'});await page.waitForFunction(()=>!document.querySelector('#app').inert);await page.waitForSelector('[data-time="new-semester"]',{state:'attached'});
 };
 const command=action=>page.locator(`[data-time="${action}"]`).first().click();
 const label=name=>page.getByLabel(name,{exact:true});
 const save=()=>page.locator('dialog[open]').getByRole('button',{name:'保存',exact:true}).click();
 const cancel=()=>page.locator('dialog[open]').getByRole('button',{name:'取消',exact:true}).click();
 const closed=()=>page.waitForFunction(()=>!document.querySelector('.time-dialog').open);
 const read=()=>page.evaluate(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data,today);
 const row=title=>page.locator('.todo-row').filter({has:page.locator('strong',{hasText:title})});
 const parsed=()=>page.waitForFunction(()=>document.querySelector('.quick-hint')?.textContent.includes('确认后再保存'));
 const check=async(name,fn)=>{await fn();results.push({name,pass:true});};
 let failure=null;
 try{
  await launch();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,900));
  await page.locator('.module-entry[data-id="calendar"]').click();
  await command('new-semester');await label('学期名称').fill('本地录入合成学期');await label('首周周一').fill(monday);await save();await closed();
  await check('quick-input-is-review-only-and-cancel-is-zero-write',async()=>{
   const before=(await read()).state.revision;
   await command('todo-new');await label('一句话输入（可选）').fill('大后天提交重要论文');await parsed();
   assert.equal(await label('名称').inputValue(),'提交重要论文');assert.equal(await label('分类').inputValue(),'project');assert.equal(await label('重要标记（独立于重要性）').isChecked(),true);
   const expected=new Date(now);expected.setDate(expected.getDate()+3);assert.equal(await label('截止日期').inputValue(),localDate(expected));
   assert.equal((await read()).state.revision,before);await page.screenshot({path:path.join(runDir,'quick-preview.png')});await cancel();await closed();assert.equal((await read()).state.revision,before);
  });
  await check('manual-fields-win-and-save-retains-duration',async()=>{
   await command('todo-new');await label('一句话输入（可选）').fill('明天提交重要论文');await parsed();
   await label('名称').fill('手动标题');await label('分类').selectOption('errand');await label('截止日期').fill('2026-12-20');await label('重要标记（独立于重要性）').uncheck();await label('重要性').fill('2');await label('预计耗时（分钟，可留空）').fill('75');
   await label('一句话输入（可选）').fill('后天紧急运动');await page.waitForTimeout(350);
   assert.equal(await label('名称').inputValue(),'手动标题');assert.equal(await label('分类').inputValue(),'errand');assert.equal(await label('截止日期').inputValue(),'2026-12-20');assert.equal(await label('重要标记（独立于重要性）').isChecked(),false);
   await save();await closed();const item=(await read()).state.todos[0];assert.equal(item.title,'手动标题');assert.equal(item.importance,2);assert.equal(item.estimatedMinutes,75);assert.equal(item.important,false);
  });
  await check('invalid-calendar-date-stays-visible-and-does-not-roll-over',async()=>{
   await command('todo-new');await label('一句话输入（可选）').fill('2026-02-30交作业');await parsed();
   assert.equal(await label('截止日期').inputValue(),'');assert.equal(await label('名称').inputValue(),'2026-02-30交作业');assert.match(await page.locator('.quick-hint').textContent(),/无法确定日期/);await cancel();await closed();
  });
  await check('debounced-empty-clears-suggestions-and-cancel-timer-does-not-leak',async()=>{
   await command('todo-new');await label('一句话输入（可选）').fill('明天交论文');await parsed();await label('一句话输入（可选）').fill('');await page.waitForTimeout(350);
   assert.equal(await label('名称').inputValue(),'');assert.equal(await label('截止日期').inputValue(),'');assert.equal(await label('分类').inputValue(),'homework');
   await label('一句话输入（可选）').fill('明天不应泄漏的论文');await cancel();await command('todo-new');await page.waitForTimeout(350);assert.equal(await label('名称').inputValue(),'');await cancel();await closed();
  });
  await check('manual-type-wins-over-inferred-date',async()=>{
   await command('todo-new');await label('类型').selectOption('routine');await label('一句话输入（可选）').fill('明天运动');await parsed();
   assert.equal(await label('类型').inputValue(),'routine');assert.equal(await label('截止日期').isDisabled(),true);await save();await closed();
   const item=(await read()).state.todos.find(t=>t.title==='运动');assert.equal(item.todoType,'routine');assert.equal(item.dueDate,null);
  });
  await check('manual-date-survives-removing-inferred-date-from-undated-form',async()=>{
   await page.locator('[data-time="type"][data-id="undated"]').click();await command('todo-new');await label('一句话输入（可选）').fill('明天需要保留日期');await parsed();
   assert.equal(await label('类型').inputValue(),'normal');await label('截止日期').fill('2026-12-25');
   await label('一句话输入（可选）').fill('去掉日期词');await page.waitForTimeout(350);assert.equal(await label('类型').inputValue(),'normal');assert.equal(await label('截止日期').inputValue(),'2026-12-25');await cancel();await closed();await page.locator('[data-time="type"][data-id="normal"]').click();
  });
  await check('immediate-click-and-enter-flush-before-form-validation',async()=>{
   await command('todo-new');await label('一句话输入（可选）').fill('明天即时保存');await save();await closed();assert.ok((await read()).state.todos.some(t=>t.title==='即时保存'));
   await command('todo-new');await label('一句话输入（可选）').fill('后天回车保存');await label('一句话输入（可选）').press('Enter');await closed();assert.ok((await read()).state.todos.some(t=>t.title==='回车保存'));
  });
  await check('stale-quick-draft-is-retained-without-silent-retry',async()=>{
   await command('todo-new');await label('一句话输入（可选）').fill('明天过期草稿');await parsed();
   const result=await page.evaluate(async today=>{
    const {data:{state}}=await window.workbench.time('snapshot',{today,sortBy:'priority'});
    return window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:crypto.randomUUID(),changes:[{entityType:'todo',op:'create',after:{title:'并发写入'}}]});
   },today);assert.equal(result.ok,true);await save();await page.locator('.form-error').filter({hasText:'STALE_VERSION'}).waitFor();assert.equal(await label('名称').inputValue(),'过期草稿');assert.equal((await read()).state.todos.some(t=>t.title==='过期草稿'),false);await cancel();await closed();
  });
  await check('scores-over-100-and-selected-week-badge-come-from-service',async()=>{
   const seeded=await page.evaluate(async({today,monday})=>{
    const {data:{state}}=await window.workbench.time('snapshot',{today,sortBy:'priority'}),id=crypto.randomUUID();
    const result=await window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:crypto.randomUUID(),changes:[{entityType:'todo',entityId:id,op:'create',after:{title:'高分已排程',dueDate:'2020-01-01',importance:5}},{entityType:'schedule',op:'create',after:{todoId:id,date:monday,startPeriod:1,endPeriod:1}}]});return result;
   },{today,monday});assert.equal(seeded.ok,true);await row('高分已排程').locator('.todo-score').getByText('优先级 115',{exact:true}).waitFor();await row('高分已排程').locator('.todo-week').waitFor();
   await command('next');await page.waitForFunction(()=>!Array.from(document.querySelectorAll('.todo-row')).find(n=>n.textContent.includes('高分已排程'))?.querySelector('.todo-week'));
   await command('previous');await row('高分已排程').locator('.todo-week').waitFor();
   await page.locator('[name="sort"]').selectOption('urgency');await row('高分已排程').locator('.todo-score').getByText('紧急度 130',{exact:true}).waitFor();
   await page.screenshot({path:path.join(runDir,'scores-and-week.png')});
   await row('高分已排程').getByLabel('完成 高分已排程',{exact:true}).check();await row('高分已排程').and(page.locator('.done')).waitFor();assert.equal(await row('高分已排程').locator('.todo-week').count(),0);
  });
  await check('type-sort-grid-persist-without-business-revision-change',async()=>{
   const before=(await read()).state.revision;
   await page.locator('[data-time="type"][data-id="undated"]').click();await page.locator('[name="sort"]').selectOption('importance');await command('grid-mode');
   await page.waitForFunction(async()=>{const result=await window.workbench.loadTimeView();return result.data.state.todoType==='undated'&&result.data.state.sortBy==='importance'&&result.data.state.gridMode==='period';});
   assert.equal((await read()).state.revision,before);await app.close();await launch();
   assert.equal(await page.locator('[data-time="type"][data-id="undated"]').getAttribute('aria-selected'),'true');assert.equal(await page.locator('[name="sort"]').inputValue(),'importance');assert.ok(await page.locator('.calendar-axis.period').count());assert.equal((await read()).state.revision,before);
  });
  await check('routine-hides-scores-and-reset-restores-only-view',async()=>{
   const before=(await read()).state.revision;
   await page.locator('[data-time="type"][data-id="routine"]').click();assert.equal(await page.locator('.todo-score').count(),0);assert.equal(await page.locator('[name="sort"]').count(),0);
   await command('reset-view');await page.waitForSelector('.calendar-axis.halfhour');assert.equal(await page.locator('[name="sort"]').inputValue(),'priority');assert.equal(await page.locator('[data-time="type"][data-id="normal"]').getAttribute('aria-selected'),'true');assert.equal((await read()).state.revision,before);
   const result=await page.evaluate(()=>window.workbench.saveTimeView({version:1,todoType:'routine',sortBy:'priority',gridMode:'period',path:'no'}));assert.equal(result.ok,false);
   await page.waitForFunction(async()=>{const result=await window.workbench.loadTimeView();return result.data.state.todoType==='normal'&&result.data.state.gridMode==='halfhour';});
  });
  await check('completed-routine-occurrence-does-not-complete-parent',async()=>{
   const result=await page.evaluate(async({today,monday})=>{
    const {data:{state}}=await window.workbench.time('snapshot',{today,sortBy:'priority'}),todo=state.todos.find(t=>t.todoType==='routine');
    return window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:crypto.randomUUID(),changes:[{entityType:'schedule',op:'create',after:{todoId:todo.id,date:monday,startPeriod:2,endPeriod:2,done:true}}]});
   },{today,monday});assert.equal(result.ok,true);
   await page.locator('[data-time="type"][data-id="routine"]').click();await row('运动').getByText('1/1 已完成 · 0 失败',{exact:true}).waitFor();
   assert.equal(await row('运动').evaluate(n=>n.classList.contains('done')),false);assert.equal(await row('运动').locator('input[type="checkbox"]').count(),0);assert.equal(await row('运动').locator('.todo-score').count(),0);await row('运动').locator('.todo-week').waitFor();
   await command('reset-view');await page.waitForSelector('[name="sort"]');
  });
  await check('small-window-preview-has-contained-scroll-and-readable-fields',async()=>{
   await command('todo-new');await label('一句话输入（可选）').fill('下周一提交重要论文');await parsed();
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(820,600));await page.waitForTimeout(100);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   assert.ok(await page.locator('dialog.time-dialog').evaluate(d=>d.getBoundingClientRect().bottom<=innerHeight&&d.scrollWidth<=d.clientWidth));
   await page.screenshot({path:path.join(runDir,'quick-820.png')});await page.locator('dialog [type="submit"]').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(runDir,'quick-820-bottom.png')});await cancel();await closed();
  });
  await check('corrupt-view-recovery-preserves-file-and-business-data',async()=>{
   const before=(await read()).state;await app.close();fs.writeFileSync(viewFile,'{corrupt-synthetic');await launch();
   await page.locator('.time-notice').filter({hasText:'原文件已留存'}).waitFor();assert.equal(await page.locator('[data-time="type"][data-id="normal"]').getAttribute('aria-selected'),'true');
   const backup=fs.readdirSync(path.dirname(viewFile)).find(name=>name.startsWith('time-view.json.invalid-'));assert.equal(fs.readFileSync(path.join(path.dirname(viewFile),backup),'utf8'),'{corrupt-synthetic');assert.deepEqual((await read()).state,before);
  });
  assert.deepEqual(errors,[]);
 }catch(error){failure=String(error.stack||error);if(page&&!page.isClosed())await page.screenshot({path:path.join(runDir,'failure.png')}).catch(()=>{});}
 finally{if(app)await app.close();}
 const summary={pass:!failure,failure,results,runDir,scope:'P3-03B2 synthetic local parsing, independent view preferences, shared score and selected-week badges'};
 fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx'});console.log(JSON.stringify(summary,null,2));process.exitCode=failure?1:0;
})();
