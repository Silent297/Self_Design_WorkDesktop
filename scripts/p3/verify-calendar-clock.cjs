const {_electron}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {prepare,root}=require('./runtime.cjs');
const runDir=path.join(root,'_work/p3',`p3-03b5-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
const results=[],errors=[];let app,page,failure=null;
(async()=>{
 const runtime=prepare(),env={...process.env,P3_USER_DATA:path.join(runDir,'profile')};delete env.ELECTRON_RUN_AS_NODE;
 const ready=async()=>{await page.waitForSelector('.module-entry',{state:'attached'});await page.waitForFunction(()=>!document.querySelector('#app').inert);};
 const launch=async()=>{app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});page=await app.firstWindow();page.on('pageerror',e=>errors.push(String(e)));await ready();await page.clock.install({time:new Date(2026,10,12,10,15)});await page.reload();await ready();};
 const setTime=async value=>{await page.clock.setSystemTime(new Date(value));await page.evaluate(()=>window.dispatchEvent(new Event('focus')));};
 const read=()=>page.evaluate(async()=>{const n=new Date(),today=`${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,'0')}-${String(n.getDate()).padStart(2,'0')}`;return (await window.workbench.time('snapshot',{today,sortBy:'priority'})).data;});
 const mutate=changes=>page.evaluate(async changes=>{const {data:{state}}=await window.workbench.time('snapshot',{today:'2026-11-12',sortBy:'priority'});return window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,idempotencyKey:crypto.randomUUID(),changes});},changes);
 const command=action=>page.locator(`[data-time="${action}"]`).first().click(),label=name=>page.getByLabel(name,{exact:true});
 const save=()=>page.locator('dialog[open]').getByRole('button',{name:'保存',exact:true}).click();
 const cancel=()=>page.locator('dialog[open]').getByRole('button',{name:'取消',exact:true}).click();
 const closed=()=>page.waitForFunction(()=>!document.querySelector('dialog').open);
 const line=()=>page.locator('.calendar-now');
 const check=async(name,fn)=>{await fn();results.push({name,pass:true});};
 const point=async(day,minute)=>{await page.locator('.calendar-scroll').evaluate((n,m)=>n.scrollTop=Math.max(0,(m-Number(n.querySelector('.calendar-axis').dataset.start))*.9-100),minute);return page.evaluate(({day,minute})=>{const lane=document.querySelectorAll('.calendar-lane')[day].getBoundingClientRect(),axis=document.querySelector('.calendar-axis');return {x:lane.left+lane.width/2,y:lane.top+(minute-Number(axis.dataset.start))*.9};},{day,minute});};
 const todoId=randomUUID(),courseId=randomUUID();let semesterId;
 try {
  await launch();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,900));await page.locator('.module-entry[data-id="calendar"]').click();
  await check('no-semester-or-monday-does-not-invent-current-time',async()=>{
   assert.equal(await line().count(),0);await command('new-semester');await label('学期名称').fill('时钟合成学期');await save();await closed();await command('locate-now');await page.locator('.time-notice').filter({hasText:'没有包含今天'}).waitFor();assert.equal(await line().count(),0);
   await command('settings');await label('首周周一').fill('2026-11-09');await save();await closed();await line().waitFor();semesterId=(await read()).state.semester.id;
  });
  assert.equal((await mutate([{entityType:'todo',entityId:todoId,op:'create',after:{title:'跨日学习',dueDate:'2026-11-12',importance:5}},{entityType:'course',entityId:courseId,op:'create',after:{name:'时钟课程',day:3,startPeriod:2,endPeriod:3,startTime:'09:00',endTime:'10:00',startWeek:1,endWeek:18}}])).ok,true);await page.locator('.calendar-block').waitFor();
  await check('current-line-geometry-first-location-and-grid-toggle',async()=>{
   assert.match(await line().getAttribute('aria-label'),/2026-11-12 10:15/);assert.equal(await line().evaluate(n=>parseFloat(n.style.top)),175.5);assert.equal(await page.locator('.calendar-days .today').getAttribute('data-day'),'2026-11-12');
   assert.ok(await page.locator('.calendar-scroll').evaluate(n=>n.scrollTop>0));const state=(await read()).state;await command('grid-mode');assert.equal(await line().evaluate(n=>parseFloat(n.style.top)),175.5);await command('grid-mode');assert.deepEqual((await read()).state,state);
  });
  await check('minute-timer-preserves-scroll-dom-and-business-revision',async()=>{
   await page.locator('.calendar-scroll').evaluate(n=>{n.scrollTop=300;window.__clockScroll=n;window.__clockAxis=n.querySelector('.calendar-axis');});const before=(await read()).state;
   await page.clock.fastForward('01:00');assert.match(await line().getAttribute('aria-label'),/10:16/);assert.equal(await page.locator('.calendar-scroll').evaluate(n=>n.scrollTop),300);assert.equal(await page.evaluate(()=>window.__clockAxis===document.querySelector('.calendar-axis')),true);assert.deepEqual((await read()).state,before);
   await label('排序').selectOption('importance');await page.waitForFunction(()=>window.__clockAxis!==document.querySelector('.calendar-axis'));assert.equal(await page.locator('.calendar-scroll').evaluate(n=>n.scrollTop),300);
  });
  await check('minute-update-does-not-dismiss-open-context-menu',async()=>{
   const course=page.locator(`[data-id="${courseId}"].calendar-block`);await course.scrollIntoViewIfNeeded();await page.waitForTimeout(100);await course.click({button:'right'});await page.getByRole('menu').waitFor();const before=(await read()).state.revision;
   await page.clock.fastForward('01:00');assert.equal(await page.getByRole('menu').isVisible(),true);assert.equal((await read()).state.revision,before);await page.keyboard.press('Escape');
  });
  await check('minute-update-keeps-active-selection-and-line-is-click-through',async()=>{
   const p=await point(4,541),q=await point(4,569);await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(q.x,q.y);await page.locator('.calendar-selection').waitFor();
   await page.clock.fastForward('01:00');assert.equal(await page.locator('.calendar-selection').count(),1);await page.mouse.up();await page.getByRole('heading',{name:'框选新建待办'}).waitFor();await cancel();await closed();
   const minute=await page.evaluate(()=>new Date().getHours()*60+new Date().getMinutes()),target=await point(2,minute);
   assert.equal(await page.evaluate(p=>document.elementFromPoint(p.x,p.y).closest('.calendar-now')===null,target),true);await page.mouse.click(target.x,target.y);await page.getByRole('heading',{name:'框选新建待办'}).waitFor();await cancel();await closed();
  });
  await check('midnight-refreshes-highlight-score-and-preserves-draft',async()=>{
   await label('排序').selectOption('priority');await setTime('2026-11-12T23:59:50+08:00');await command('todo-new');await label('名称').fill('跨日未保存草稿');const before=(await read()).state;
   const score=await page.locator(`[data-todo="${todoId}"] .todo-score`).textContent();await page.clock.fastForward('00:40');await page.locator('.calendar-days .today[data-day="2026-11-13"]').waitFor();
   assert.equal(await line().count(),0);assert.equal(await label('名称').inputValue(),'跨日未保存草稿');assert.notEqual(await page.locator(`[data-todo="${todoId}"] .todo-score`).textContent(),score);assert.deepEqual((await read()).state,before);await cancel();await closed();
  });
  await check('week-boundary-does-not-force-navigation-and-explicit-locate-returns',async()=>{
   await setTime('2026-11-16T10:00:00+08:00');await page.waitForTimeout(100);assert.equal(await line().count(),0);assert.equal(await page.locator('.calendar-days .today').count(),0);assert.match(await page.locator('.time-toolbar strong').textContent(),/第 1\//);
   await command('locate-now');await line().waitFor();assert.match(await page.locator('.time-toolbar strong').textContent(),/第 2\//);assert.match(await line().getAttribute('aria-label'),/2026-11-16 10:00/);await command('next');assert.equal(await line().count(),0);await command('this-week');await line().waitFor();
  });
  await check('early-axis-and-zero-hour-geometry',async()=>{
   await setTime('2026-11-16T06:30:00+08:00');assert.equal(await line().count(),0);await command('locate-now');assert.equal(await page.locator('.calendar-scroll').evaluate(n=>n.scrollTop),0);
   assert.equal((await mutate([{entityType:'schedule',op:'create',after:{todoId,date:'2026-11-16',startPeriod:1,endPeriod:1,startTime:'00:15',endTime:'00:45'}}])).ok,true);await line().waitFor();assert.equal(await page.locator('.calendar-axis').getAttribute('data-start'),'0');assert.equal(await line().evaluate(n=>parseFloat(n.style.top)),351);
   await setTime('2026-11-17T00:00:00+08:00');await line().waitFor();assert.equal(await line().evaluate(n=>parseFloat(n.style.top)),0);
  });
  await check('outside-semester-has-no-line-and-cannot-locate-today',async()=>{
   await command('new-semester');await label('学期名称').fill('过去学期');await label('首周周一').fill('2026-01-05');await label('总周数').fill('2');await save();await closed();await command('locate-now');await page.locator('.time-notice').filter({hasText:'没有包含今天'}).waitFor();assert.equal(await line().count(),0);
   await page.locator('[data-control="semester"]').selectOption(semesterId);await line().waitFor();
  });
  await check('zoom-and-horizontal-scroll-locate-today-without-writes',async()=>{
   await setTime('2026-11-22T13:15:00+08:00');await page.waitForTimeout(100);const before=(await read()).state;
   await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setSize(820,600);w.webContents.setZoomFactor(1);});await page.waitForTimeout(150);await command('locate-now');
   assert.equal(await page.locator('.calendar-scroll').evaluate(n=>n.scrollLeft>0),true);
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.25));await page.waitForTimeout(150);await command('locate-now');assert.equal(await line().evaluate(n=>n.style.pointerEvents||getComputedStyle(n).pointerEvents),'none');
   const geometry=await page.evaluate(()=>{const line=document.querySelector('.calendar-now').getBoundingClientRect(),axis=document.querySelector('.calendar-axis').getBoundingClientRect();return {delta:line.top-axis.top,expected:Number(document.querySelector('.calendar-now').style.top.slice(0,-2))};});assert.ok(Math.abs(geometry.delta-geometry.expected)<1);
   const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'clock-820-125-native.png'),Buffer.from(png,'base64'),{flag:'wx'});assert.deepEqual((await read()).state,before);
  });
  await check('reopen-retains-business-and-has-one-current-time-line',async()=>{
   const before=(await read()).state;await app.close();await launch();assert.deepEqual((await read()).state,before);await line().waitFor();await page.clock.fastForward('02:00');assert.equal(await line().count(),1);
  });
  assert.deepEqual(errors,[]);
 }catch(error){failure=String(error.stack||error);if(page&&!page.isClosed())await page.screenshot({path:path.join(runDir,'failure.png')}).catch(()=>{});}
 finally{if(app)await app.close();}
 const summary={pass:!failure,failure,results,runDir,scope:'P3-03B5 synthetic renderer clock only; no OS clock changes, private data or DSH'};
 fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx'});console.log(JSON.stringify(summary,null,2));process.exitCode=failure?1:0;
})();
