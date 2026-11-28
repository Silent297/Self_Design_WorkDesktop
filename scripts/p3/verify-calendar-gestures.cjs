const {_electron}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {prepare,root}=require('./runtime.cjs');
const runDir=path.join(root,'_work/p3',`p3-03b3-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
const localDate=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const now=new Date(),today=localDate(now),start=new Date(now);start.setDate(start.getDate()-(start.getDay()+6)%7);const monday=localDate(start);
const results=[],errors=[];let app,page,currentCheck;
(async()=>{
 const runtime=prepare(),env={...process.env,P3_USER_DATA:path.join(runDir,'profile')};delete env.ELECTRON_RUN_AS_NODE;
 const launch=async()=>{app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});page=await app.firstWindow();page.on('pageerror',e=>errors.push(String(e)));await page.waitForSelector('.module-entry',{state:'attached'});await page.waitForFunction(()=>!document.querySelector('#app').inert);
  await page.evaluate(()=>{window.__gestureTrace=[];for(const type of ['pointerdown','pointerup','pointercancel','lostpointercapture','blur','resize','scroll'])window.addEventListener(type,event=>{window.__gestureTrace.push({type,at:performance.now(),x:event.clientX,y:event.clientY,target:event.target?.className,dialog:document.querySelector('dialog')?.open,focused:document.hasFocus()});if(window.__gestureTrace.length>256)window.__gestureTrace.shift();},true);});
 };
 const command=action=>page.locator(`[data-time="${action}"]`).first().click();
 const label=name=>page.getByLabel(name,{exact:true});
 const save=()=>page.locator('dialog[open]').getByRole('button',{name:'保存',exact:true}).click();
 const cancel=()=>page.locator('dialog[open]').getByRole('button',{name:'取消',exact:true}).click();
 const closed=()=>page.waitForFunction(()=>!document.querySelector('dialog').open);
 const read=()=>page.evaluate(async today=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data,today);
 const row=title=>page.locator('.todo-row').filter({has:page.locator('strong',{hasText:title})});
 const check=async(name,fn)=>{currentCheck=name;await fn();results.push({name,pass:true});};
 const waitSchedules=count=>page.waitForFunction(async({today,count})=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data.state.schedules.length===count,{today,count});
 async function point(day,minute,scroll=true){
  if(scroll)await page.locator('.calendar-scroll').evaluate((node,minute)=>{
   const axisStart=Number(node.querySelector('.calendar-axis').dataset.start),header=node.querySelector('.calendar-days').offsetHeight;
   node.scrollTop=Math.max(0,(minute-axisStart)*.9-Math.max(0,(node.clientHeight-header)/2));
  },minute);
  return page.evaluate(({day,minute})=>{
   const lane=document.querySelectorAll('.calendar-lane')[day],rect=lane.getBoundingClientRect(),axisStart=Number(document.querySelector('.calendar-axis').dataset.start);
   return {x:rect.left+rect.width*.55,y:rect.top+(minute-axisStart)/(1440-axisStart)*rect.height};
  },{day,minute});
 }
 async function select(day,a,b){const from=await point(day,(a+b)/2),p=await point(day,a,false),q=await point(day,b,false);await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(q.x,q.y,{steps:8});await page.mouse.up();}
 async function dragSchedule(id,day,minute,edge=null){
  const block=page.locator(`.calendar-block[data-id="${id}"]`);await block.scrollIntoViewIfNeeded();
  const from=await (edge?block.locator(`[data-resize="${edge}"]`):block).boundingBox();
  const target=await point(day,minute,false);await page.mouse.move(from.x+from.width/2,from.y+from.height/2);await page.mouse.down();await page.mouse.move(target.x,target.y,{steps:12});await page.mouse.up();
 }
 async function mutate(changes){return page.evaluate(async({today,changes})=>{const {data:{state}}=await window.workbench.time('snapshot',{today,sortBy:'priority'});return window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:crypto.randomUUID(),changes});},{today,changes});}
 let failure=null;
 try{
  await launch();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,900));await page.locator('.module-entry[data-id="calendar"]').click();
  await command('new-semester');await label('学期名称').fill('日历手势合成学期');await label('首周周一').fill(monday);await save();await closed();await page.waitForSelector('.calendar-lane');
  await check('empty-halfhour-selection-opens-review-cancel-is-zero-write',async()=>{
   const before=(await read()).state.revision;await select(0,541,599);await page.getByRole('heading',{name:'框选新建待办',exact:true}).waitFor();await page.getByText(/09:00–10:00/).waitFor();assert.equal((await read()).state.revision,before);await cancel();await closed();assert.equal((await read()).state.revision,before);
  });
  await check('selected-todo-creates-parent-and-schedule',async()=>{
   await select(0,541,599);await label('名称').fill('框选学习');await label('预计耗时（分钟，可留空）').fill('60');await label('重要标记（独立于重要性）').check();await save();await closed();await waitSchedules(1);
   const data=await read();assert.equal(data.state.todos.length,1);assert.deepEqual(data.blocks[0].range,[540,600]);assert.equal(data.state.schedules[0].important,true);assert.equal(data.state.todos[0].dueDate,monday);
  });
  await check('reverse-course-selection-snaps-full-periods',async()=>{
   await command('grid-mode');await select(1,599,541);await page.getByRole('heading',{name:'新建课程',exact:true}).waitFor();assert.equal(await label('时间输入').inputValue(),'period');assert.equal(await label('开始节次').inputValue(),'2');assert.equal(await label('结束节次').inputValue(),'3');assert.equal(await label('星期').inputValue(),'1');
   await label('课程名称').fill('框选课程');await save();await closed();const course=(await read()).state.courses[0];assert.equal(course.startTime,null);assert.equal(course.startWeek,1);assert.equal(course.endWeek,18);await command('grid-mode');
  });
  await check('collision-creates-only-parent-and-recovery-uses-existing-parent',async()=>{
   // Start in empty space and include the existing course in the selection.
   await select(1,511,599);await label('名称').fill('冲突保留待办');await save();await closed();await page.locator('.time-notice').filter({hasText:'日程未创建'}).waitFor();const data=await read();assert.equal(data.state.todos.length,2);assert.equal(data.state.schedules.length,1);
   await row('冲突保留待办').getByRole('button',{name:'框选排程',exact:true}).click();await page.locator('.calendar-mode').waitFor();await select(2,541,569);await waitSchedules(2);assert.equal((await read()).state.todos.length,2);assert.equal(await page.locator('.calendar-mode').isVisible(),false);
  });
  await check('schedule-mode-conflict-keeps-mode-and-escape-clears',async()=>{
   const before=(await read()).state.revision;await row('冲突保留待办').getByRole('button',{name:'框选排程',exact:true}).click();await select(1,541,569);await page.locator('.time-notice').filter({hasText:'CONFLICT'}).waitFor();assert.equal((await read()).state.revision,before);assert.equal(await page.locator('.calendar-mode').isVisible(),true);await page.keyboard.press('Escape');assert.equal(await page.locator('.calendar-mode').isVisible(),false);
  });
  let movingId;
  await check('drag-schedule-preserves-duration-parent-and-flags',async()=>{
   movingId=(await read()).state.schedules.find(s=>s.important).id;await dragSchedule(movingId,3,661);
   await page.waitForFunction(async({today,id})=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data.state.schedules.find(s=>s.id===id).startTime==='11:00',{today,id:movingId});
   const data=await read(),item=data.state.schedules.find(s=>s.id===movingId);assert.equal(item.endTime,'12:00');assert.equal(item.important,true);assert.equal(data.state.todos.length,2);assert.equal(data.state.schedules.length,2);
  });
  await check('resize-end-and-start-keep-opposite-edge',async()=>{
   await dragSchedule(movingId,3,750,'end');await page.waitForFunction(async({today,id})=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data.state.schedules.find(s=>s.id===id).endTime==='12:30',{today,id:movingId});
   await dragSchedule(movingId,3,690,'start');await page.waitForFunction(async({today,id})=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data.state.schedules.find(s=>s.id===id).startTime==='11:30',{today,id:movingId});assert.equal((await read()).state.schedules.find(s=>s.id===movingId).endTime,'12:30');
  });
  await check('drag-conflict-shows-preview-and-does-not-write',async()=>{
   const before=(await read()).state.revision,block=page.locator(`.calendar-block[data-id="${movingId}"]`);
   await page.waitForFunction(id=>document.querySelector(`.calendar-block[data-id="${id}"]`)?.title.endsWith('11:30–12:30'),movingId);
   await block.scrollIntoViewIfNeeded();const box=await block.boundingBox(),target=await point(1,541,false);
   await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(target.x,target.y,{steps:10});await page.locator('.calendar-selection.conflict').waitFor();await page.screenshot({path:path.join(runDir,'conflict-preview.png')});await page.mouse.up();await page.locator('.time-notice').filter({hasText:'CONFLICT'}).waitFor();assert.equal((await read()).state.revision,before);
  });
  await check('escape-outside-and-cross-day-selection-are-zero-write',async()=>{
   const before=(await read()).state.revision,p=await point(4,541),q=await point(4,599,false);
   await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(q.x,q.y);await page.keyboard.press('Escape');await page.mouse.up();assert.equal(await page.locator('dialog[open]').count(),0);
   await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(2,2);await page.mouse.up();assert.equal(await page.locator('dialog[open]').count(),0);
   const other=await point(5,599,false);await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(other.x,other.y);await page.mouse.up();assert.equal(await page.locator('dialog[open]').count(),0);assert.equal((await read()).state.revision,before);
  });
  await check('in-flight-refresh-cancels-old-pointer-intent',async()=>{
   const block=page.locator(`.calendar-block[data-id="${movingId}"]`);await block.scrollIntoViewIfNeeded();const b=await block.boundingBox(),target=await point(4,781,false);
   await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.mouse.move(target.x,target.y,{steps:8});assert.equal((await mutate([{entityType:'todo',op:'create',after:{title:'并发新增'}}])).ok,true);
   await page.locator('.time-notice').filter({hasText:'本次操作已取消'}).waitFor();await page.mouse.up();const item=(await read()).state.schedules.find(s=>s.id===movingId);assert.equal(item.startTime,'11:30');assert.equal(item.endTime,'12:30');
  });
  await check('switch-week-and-layout-clear-scheduling-mode',async()=>{
   await row('框选学习').getByRole('button',{name:'框选排程',exact:true}).click();await command('next');assert.equal(await page.locator('.calendar-mode').isVisible(),false);await command('previous');
   await row('框选学习').getByRole('button',{name:'框选排程',exact:true}).click();await page.locator('#workspace [data-action="preset"][data-id="agent"]').click();assert.equal(await page.locator('.calendar-mode').isVisible(),false);await page.locator('#workspace [data-action="preset"][data-id="time"]').click();
  });
  await check('new-semester-clears-mode-and-old-records-remain-isolated',async()=>{
   const original=(await read()).state.semester.id;await row('框选学习').getByRole('button',{name:'框选排程',exact:true}).click();await command('new-semester');await label('学期名称').fill('隔离空学期');await save();await closed();
   assert.equal(await page.locator('.calendar-mode').isVisible(),false);assert.equal((await read()).state.todos.length,0);
   await command('todo-new');await label('名称').fill('未配置周一');await save();await closed();await row('未配置周一').getByRole('button',{name:'框选排程',exact:true}).click();await page.locator('.time-notice').filter({hasText:'填写首周周一'}).waitFor();assert.equal(await page.locator('.calendar-mode').isVisible(),false);
   await page.locator('[data-control="semester"]').selectOption(original);await row('框选学习').waitFor();assert.equal((await read()).state.todos.length,3);
  });
  await check('holiday-blocks-new-schedule-but-retains-selected-todo',async()=>{
   const data=await read(),holiday=data.dates[5];await command('settings');await label('节假日').fill(`${holiday},${holiday}`);await save();await closed();
   const count=(await read()).state.schedules.length;await select(5,541,569);await label('名称').fill('假日待办');await save();await closed();await page.locator('.time-notice').filter({hasText:'日程未创建'}).waitFor();assert.equal((await read()).state.schedules.length,count);assert.ok((await read()).state.todos.some(t=>t.title==='假日待办'));
  });
  await check('midnight-boundary-and-persistence',async()=>{
   // Use the form to place a late record, then move it at the bottom of the grid.
   await row('框选学习').getByRole('button',{name:'安排日程',exact:true}).click();await label('日期').fill((await read()).dates[6]);await label('开始时间').fill('22:45');await label('结束时间').fill('23:30');await save();await closed();
   const late=(await read()).state.schedules.find(s=>s.startTime==='22:45');await page.locator('.calendar-scroll').evaluate(node=>{node.scrollTop=node.scrollHeight;});await dragSchedule(late.id,6,1438);
   await page.waitForFunction(async({today,id})=>(await window.workbench.time('snapshot',{today,sortBy:'priority'})).data.state.schedules.find(s=>s.id===id).endTime==='24:00',{today,id:late.id});assert.equal((await read()).state.schedules.find(s=>s.id===late.id).startTime,'23:15');
   const before=(await read()).state;await app.close();await launch();assert.deepEqual((await read()).state,before);
  });
  await check('zoomed-and-narrow-selection-coordinates',async()=>{
   await app.evaluate(({BrowserWindow})=>{BrowserWindow.getAllWindows()[0].setSize(1440,900);BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.25);});await page.waitForTimeout(100);
   await select(4,601,629);await page.getByRole('heading',{name:'框选新建待办',exact:true}).waitFor();await page.getByText(/10:00–10:30/).waitFor();await cancel();await closed();
   await app.evaluate(({BrowserWindow})=>{BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1);BrowserWindow.getAllWindows()[0].setSize(820,600);});await page.waitForTimeout(100);
   await page.locator('.calendar-scroll').evaluate(node=>{node.scrollLeft=node.scrollWidth;});await select(6,601,629);await page.getByRole('heading',{name:'框选新建待办',exact:true}).waitFor();await page.screenshot({path:path.join(runDir,'selection-820.png')});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await cancel();await closed();
  });
  assert.deepEqual(errors,[]);
 }catch(error){failure=String(error.stack||error);if(page&&!page.isClosed()){
  const diagnostic=await page.evaluate(()=>({trace:window.__gestureTrace,dialog:document.querySelector('dialog')?.outerHTML,notice:document.querySelector('.time-notice')?.textContent,focused:document.hasFocus()})).catch(e=>({error:String(e)}));
  fs.writeFileSync(path.join(runDir,'failure-diagnostic.json'),JSON.stringify(diagnostic,null,2),{flag:'wx'});
  await page.screenshot({path:path.join(runDir,'failure.png')}).catch(e=>fs.writeFileSync(path.join(runDir,'screenshot-error.txt'),String(e),{flag:'wx'}));
 }}
 finally{if(app)await app.close();}
 const summary={pass:!failure,failure,failedCheck:failure?currentCheck:null,results,runDir,scope:'P3-03B3 synthetic real pointer selection/move/resize; no private data or DSH'};
 fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx'});console.log(JSON.stringify(summary,null,2));process.exitCode=failure?1:0;
})();
