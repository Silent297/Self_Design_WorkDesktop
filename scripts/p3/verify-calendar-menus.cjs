const {_electron}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {prepare,root}=require('./runtime.cjs');
const runDir=path.join(root,'_work/p3',`p3-03b4-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
const date=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const now=new Date(),today=date(now),start=new Date(now);start.setDate(start.getDate()-(start.getDay()+6)%7);const monday=date(start);
const results=[],errors=[];let app,page,failure=null;
(async()=>{
 const runtime=prepare(),env={...process.env,P3_USER_DATA:path.join(runDir,'profile')};delete env.ELECTRON_RUN_AS_NODE;
 const launch=async()=>{app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});page=await app.firstWindow();page.on('pageerror',e=>errors.push(String(e)));await page.waitForSelector('.module-entry',{state:'attached'});await page.waitForFunction(()=>!document.querySelector('#app').inert);};
 const read=()=>page.evaluate(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data,today);
 const mutate=changes=>page.evaluate(async({today,changes})=>{const {data:{state}}=await window.workbench.time('snapshot',{today,sortBy:'priority'});return window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:crypto.randomUUID(),changes});},{today,changes});
 const command=action=>page.locator(`[data-time="${action}"]`).first().click(),label=name=>page.getByLabel(name,{exact:true});
 const save=()=>page.locator('dialog[open]').getByRole('button',{name:'保存',exact:true}).click();
 const cancel=()=>page.locator('dialog[open]').getByRole('button',{name:'取消',exact:true}).click();
 const closed=()=>page.waitForFunction(()=>!document.querySelector('dialog').open);
 const block=id=>page.locator(`.calendar-block[data-id="${id}"]`);
 const menu=()=>page.getByRole('menu');
 const open=async id=>{await block(id).scrollIntoViewIfNeeded();await block(id).click({button:'right'});await menu().waitFor();};
 const pick=name=>menu().getByRole('menuitem',{name,exact:true}).click();
 const check=async(name,fn)=>{await fn();results.push({name,pass:true});};
 const updated=async()=>{await page.waitForTimeout(100);};
 const point=async(day,minute)=>{
  await page.locator('.calendar-scroll').evaluate((node,minute)=>{const start=Number(node.querySelector('.calendar-axis').dataset.start);node.scrollTop=Math.max(0,(minute-start)*.9-160);},minute);
  return page.evaluate(({day,minute})=>{const r=document.querySelectorAll('.calendar-lane')[day].getBoundingClientRect(),start=Number(document.querySelector('.calendar-axis').dataset.start);return {x:r.left+r.width*.55,y:r.top+(minute-start)*.9};},{day,minute});
 };
 const place=async(day,minute)=>{const p=await point(day,minute);await page.mouse.click(p.x,p.y);};
 const courseId=randomUUID(),todoId=randomUUID(),otherId=randomUUID(),sourceId=randomUUID(),doneId=randomUUID();
 const change=(id,after)=>({entityType:'schedule',entityId:id,baseVersion:null,op:'update',after});
 async function updateSchedule(id,after){const s=(await read()).state.schedules.find(s=>s.id===id);const c=change(id,after);c.baseVersion=s.version;assert.equal((await mutate([c])).ok,true);await updated();}
 try {
  await launch();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,900));await page.locator('.module-entry[data-id="calendar"]').click();
  await command('new-semester');await label('学期名称').fill('菜单复制合成学期');await label('首周周一').fill(monday);await save();await closed();const data=await read();
  assert.equal((await mutate([
   {entityType:'course',entityId:courseId,op:'create',after:{name:'合成课程',day:1,startPeriod:2,endPeriod:3,startTime:'09:00',endTime:'10:00',startWeek:1,endWeek:18}},
   {entityType:'todo',entityId:todoId,op:'create',after:{title:'合成学习',importance:4}},
   {entityType:'todo',entityId:otherId,op:'create',after:{title:'独立事项'}},
   {entityType:'schedule',entityId:sourceId,op:'create',after:{todoId,date:data.dates[0],startPeriod:2,endPeriod:3,startTime:'09:10',endTime:'10:17',failed:true,important:true}},
   {entityType:'schedule',entityId:doneId,op:'create',after:{todoId:otherId,date:data.dates[0],startPeriod:5,endPeriod:6,startTime:'13:00',endTime:'14:00',done:true}}
  ])).ok,true);await block(sourceId).waitFor();
  await check('course-menu-dismiss-and-keyboard-completion',async()=>{
   const before=(await read()).state.revision;await open(courseId);assert.equal(await menu().getByRole('menuitem').count(),3);await page.keyboard.press('Escape');assert.equal(await menu().count(),0);assert.equal(await block(courseId).evaluate(n=>n===document.activeElement),true);
   assert.equal((await read()).state.revision,before);await page.keyboard.press('Shift+F10');await menu().waitFor();await page.keyboard.press('End');assert.equal(await page.locator(':focus').textContent(),'删除课程');await page.keyboard.press('Home');await page.keyboard.press('Enter');
   await page.waitForFunction(({id,date})=>document.querySelector(`.calendar-block[data-id="${id}"]`)?.classList.contains('done'),{id:courseId,date:data.dates[1]});
   assert.deepEqual((await read()).state.courses[0].doneDates,[data.dates[1]]);await command('next');assert.equal(await block(courseId).evaluate(n=>n.classList.contains('done')),false);await command('previous');
   await open(courseId);await pick('取消本次完成');await updated();assert.deepEqual((await read()).state.courses[0].doneDates,[]);
  });
  await check('course-menu-edit-and-delete-cancel-are-zero-write',async()=>{
   const before=(await read()).state.revision;await open(courseId);await pick('编辑课程');await label('课程名称').fill('未保存名称');await cancel();await closed();
   await open(courseId);await pick('删除课程');await page.getByRole('heading',{name:'确认删除',exact:true}).waitFor();await cancel();await closed();assert.equal((await read()).state.revision,before);
   await open(courseId);await pick('编辑课程');await label('课程名称').fill('菜单编辑课程');await save();await closed();assert.equal((await read()).state.courses[0].name,'菜单编辑课程');
  });
  await check('schedule-menu-completion-failure-and-importance-stay-exclusive',async()=>{
   await open(sourceId);await pick('标记完成');await updated();let s=(await read()).state.schedules.find(s=>s.id===sourceId);assert.equal(s.done,true);assert.equal(s.failed,false);assert.equal(await block(sourceId).evaluate(n=>n.classList.contains('done')),true);
   await open(sourceId);await pick('标记失败');await updated();s=(await read()).state.schedules.find(s=>s.id===sourceId);assert.equal(s.done,false);assert.equal(s.failed,true);assert.equal(await block(sourceId).evaluate(n=>n.classList.contains('failed')&&!n.classList.contains('done')),true);
   await open(sourceId);await pick('取消失败');await updated();await open(sourceId);await pick('取消重要标记');await updated();s=(await read()).state.schedules.find(s=>s.id===sourceId);assert.equal(s.failed,false);assert.equal(s.important,false);assert.equal((await read()).state.todos.find(t=>t.id===todoId).importance,4);
  });
  await check('associated-todo-opens-unified-editor-and-retains-links',async()=>{
   await open(sourceId);await pick('编辑关联待办');assert.equal(await label('名称').inputValue(),'合成学习');assert.equal(await label('名称').evaluate(n=>n===document.activeElement),true);
   await label('名称').fill('菜单修改学习');await save();await closed();const state=(await read()).state;assert.equal(state.todos.find(t=>t.id===todoId).title,'菜单修改学习');assert.equal(state.schedules.find(s=>s.id===sourceId).todoId,todoId);assert.equal(state.todos.length,2);
  });
  await check('menu-time-edit-rejects-conflict-and-preserves-draft',async()=>{
   await open(sourceId);await pick('修改日程时间');const before=(await read()).state.revision;
   await label('开始时间').fill('13:30');await label('结束时间').fill('14:37');await save();await page.locator('.form-error').filter({hasText:'CONFLICT'}).waitFor();assert.equal(await label('开始时间').inputValue(),'13:30');assert.equal((await read()).state.revision,before);
   await label('开始时间').fill('10:20');await label('结束时间').fill('11:27');await save();await closed();assert.equal((await read()).state.schedules.find(s=>s.id===sourceId).endTime,'11:27');
  });
  await check('copy-conflict-preview-and-failed-source-copy-flags',async()=>{
   await updateSchedule(sourceId,{failed:true,important:true});const original=(await read()).state.schedules.find(s=>s.id===sourceId),before=(await read()).state.revision;
   await open(sourceId);await pick('复制日程');await page.getByRole('button',{name:'退出复制',exact:true}).waitFor();const p=await point(0,631);await page.mouse.move(p.x,p.y);await page.mouse.down();await page.locator('.calendar-selection.conflict').waitFor();await page.screenshot({path:path.join(runDir,'copy-conflict.png')});await page.mouse.up();await page.locator('.time-notice').filter({hasText:'CONFLICT'}).waitFor();assert.equal((await read()).state.revision,before);assert.equal(await page.getByRole('button',{name:'退出复制'}).isVisible(),true);
   await place(2,541);await page.locator('.time-notice').filter({hasText:'副本已创建'}).waitFor();const state=(await read()).state,child=state.schedules.find(s=>![sourceId,doneId].includes(s.id));
   assert.equal(state.schedules.length,3);assert.equal(state.todos.length,2);assert.equal(child.todoId,todoId);assert.equal(child.startTime,'09:00');assert.equal(child.endTime,'10:07');assert.equal(child.failed,false);assert.equal(child.done,false);assert.equal(child.important,true);assert.deepEqual(state.schedules.find(s=>s.id===sourceId),original);assert.equal(await page.getByRole('button',{name:'退出复制'}).count(),0);
  });
  await check('completed-copy-retains-done-exact-duration-and-midnight-clamp',async()=>{
   await open(sourceId);await pick('标记完成');await updated();await open(sourceId);await pick('复制日程');await place(6,1438);await page.locator('.time-notice').filter({hasText:'副本已创建'}).waitFor();
   const late=(await read()).state.schedules.find(s=>s.endTime==='24:00');assert.equal(late.startTime,'22:53');assert.equal(late.done,true);assert.equal(late.failed,false);assert.equal(late.important,true);
  });
  await check('copy-escape-outside-and-view-switch-cancel-without-writes',async()=>{
   const before=(await read()).state.revision;await open(sourceId);await pick('复制日程');await page.mouse.click(2,2);await page.keyboard.press('Escape');assert.equal(await page.getByRole('button',{name:'退出复制'}).count(),0);
   await open(sourceId);await pick('复制日程');await command('next');assert.equal(await page.getByRole('button',{name:'退出复制'}).count(),0);await command('previous');
   await open(sourceId);await pick('复制日程');await command('grid-mode');assert.equal(await page.getByRole('button',{name:'退出复制'}).count(),0);await command('grid-mode');
   await open(sourceId);await pick('复制日程');await page.locator('#workspace [data-action="preset"][data-id="agent"]').click();assert.equal(await page.getByRole('button',{name:'退出复制'}).count(),0);await page.locator('#workspace [data-action="preset"][data-id="time"]').click();assert.equal((await read()).state.revision,before);
  });
  await check('refresh-closes-menu-and-invalidates-copy-source',async()=>{
   await open(sourceId);await updateSchedule(sourceId,{important:false});assert.equal(await menu().count(),0);
   await open(sourceId);await pick('复制日程');await updateSchedule(sourceId,{important:true});await page.locator('.time-notice').filter({hasText:'已退出复制'}).waitFor();assert.equal(await page.getByRole('button',{name:'退出复制'}).count(),0);
  });
  await check('deleting-copy-source-exits-mode-and-keeps-parent',async()=>{
   const state=(await read()).state,child=state.schedules.find(s=>![sourceId,doneId].includes(s.id)&&!s.done);
   await open(child.id);await pick('复制日程');assert.equal((await mutate([{entityType:'schedule',entityId:child.id,baseVersion:child.version,op:'delete'}])).ok,true);await updated();assert.equal(await page.getByRole('button',{name:'退出复制'}).count(),0);assert.equal((await read()).state.todos.some(t=>t.id===todoId),true);
  });
  await check('stale-delete-confirmation-rejects-and-fresh-delete-retains-parent',async()=>{
   await open(doneId);await pick('取消日程');await page.getByRole('heading',{name:'确认删除'}).waitFor();assert.equal((await mutate([{entityType:'todo',op:'create',after:{title:'并发待办'}}])).ok,true);await updated();const before=(await read()).state;
   await save();await page.locator('.form-error').filter({hasText:'STALE_VERSION'}).waitFor();assert.deepEqual((await read()).state,before);await cancel();await closed();
   await open(doneId);await pick('取消日程');await save();await closed();assert.equal((await read()).state.schedules.some(s=>s.id===doneId),false);assert.equal((await read()).state.todos.some(t=>t.id===otherId),true);
  });
  await check('course-delete-removes-course-only',async()=>{
   const before=(await read()).state;await open(courseId);await pick('删除课程');await save();await closed();const after=(await read()).state;assert.equal(after.courses.length,0);assert.deepEqual(after.todos,before.todos);assert.deepEqual(after.schedules,before.schedules);
  });
  await check('semester-switch-clears-copy-without-cross-writing',async()=>{
   const original=(await read()).state;await open(sourceId);await pick('复制日程');await command('new-semester');assert.equal(await page.getByRole('button',{name:'退出复制'}).count(),0);await label('学期名称').fill('复制隔离学期');await label('首周周一').fill(monday);await save();await closed();assert.equal((await read()).state.schedules.length,0);
   await page.locator('[data-control="semester"]').selectOption(original.semester.id);await block(sourceId).waitFor();assert.deepEqual((await read()).state.schedules,original.schedules);
  });
  await check('menu-is-clamped-in-zoomed-narrow-window-and-dismisses-on-scroll',async()=>{
   await app.evaluate(({BrowserWindow})=>{BrowserWindow.getAllWindows()[0].setSize(820,600);BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.25);});await updated();const late=(await read()).state.schedules.find(s=>s.endTime==='24:00');await open(late.id);
   const box=await menu().boundingBox(),size=await page.evaluate(()=>({w:document.documentElement.clientWidth,h:document.documentElement.clientHeight}));assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=size.w&&box.y+box.height<=size.h);await page.screenshot({path:path.join(runDir,'menu-820-125.png')});
   const native=await app.evaluate(async({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0],img=await w.webContents.capturePage();return {png:img.toPNG().toString('base64'),size:img.getSize(),bounds:w.getContentBounds(),zoom:w.webContents.getZoomFactor()};});
   fs.writeFileSync(path.join(runDir,'menu-820-125-native.png'),Buffer.from(native.png,'base64'),{flag:'wx'});delete native.png;
   fs.writeFileSync(path.join(runDir,'menu-viewport.json'),JSON.stringify({menu:box,viewport:size,native,document:await page.evaluate(()=>({clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,visualWidth:visualViewport.width,visualHeight:visualViewport.height,devicePixelRatio}))},null,2),{flag:'wx'});
   await page.keyboard.press('ArrowDown');await page.keyboard.press('Tab');assert.equal(await menu().count(),0);await open(sourceId);await page.locator('.calendar-scroll').evaluate(n=>n.scrollTop+=10);await updated();assert.equal(await menu().count(),0);
  });
  await check('reopen-retains-data-and-not-transient-menu-or-copy',async()=>{
   const before=(await read()).state;await app.close();await launch();assert.deepEqual((await read()).state,before);assert.equal(await menu().count(),0);assert.equal(await page.getByRole('button',{name:'退出复制'}).count(),0);
  });
  assert.deepEqual(errors,[]);
 } catch(error){failure=String(error.stack||error);if(page&&!page.isClosed())await page.screenshot({path:path.join(runDir,'failure.png')}).catch(()=>{});}
 finally{if(app)await app.close();}
 const summary={pass:!failure,failure,results,runDir,scope:'P3-03B4 synthetic native pointer/keyboard menus and copy; no private data or DSH'};
 fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx'});console.log(JSON.stringify(summary,null,2));process.exitCode=failure?1:0;
})();
