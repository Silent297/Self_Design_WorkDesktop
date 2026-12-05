const { _electron, chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { prepare, root, choosePreset } = require('./runtime.cjs');
const runDir = path.join(root,'_work/p3',`p3-02-${Date.now()}-${randomUUID().slice(0,8)}`);
fs.mkdirSync(runDir,{recursive:true});
const results = []; let app; let browser;
async function check(name,fn) { await fn(); results.push({name,pass:true}); }
(async () => {
  const runtime = prepare();
  const env = {...process.env,P3_USER_DATA:path.join(runDir,'profile')}; delete env.ELECTRON_RUN_AS_NODE;
  const launch = () => _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env,timeout:30000});
  let failure = null; let environment = null;
  try {
    await check('layout-unit-tests',async()=>{
      const run=require('node:child_process').spawnSync(process.execPath,['--test','--test-reporter=tap','tests/p3/*.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000});
      fs.writeFileSync(path.join(runDir,'unit-tests.log'),(run.stdout||'')+(run.stderr||''),{flag:'wx'});
      assert.equal(run.status,0); assert.match(run.stdout,/# fail 0/); assert.match(run.stdout,/# skipped 0/);
    });
    app = await launch(); const page = await app.firstWindow(); const errors = [];
    environment = await app.evaluate(({screen})=>({versions:process.versions,display:screen.getPrimaryDisplay()}));
    page.on('pageerror',e => errors.push(String(e)));
    await page.waitForSelector('.module-entry'); await page.waitForFunction(() => !document.querySelector('#app').inert);
    await check('home:4-modules-and-icons',async () => {
      assert.equal(await page.locator('.module-entry').count(),4);
      assert.equal(await page.locator('.module-entry svg').count(),4);
      await page.screenshot({path:path.join(runDir,'home.png')});
    });
    const click = (action,id) => action === 'preset' ? choosePreset(page,id) : page.locator(`#workspace [data-action="${action}"]${id ? `[data-id="${id}"]` : ''}`).first().click();
    await check('open-calendar-and-default-todos',async () => {
      await page.locator('.module-entry[data-id="calendar"]').click();
      assert.ok(await page.locator('#left-slot [data-module="calendar"]').isVisible());
      assert.ok(await page.locator('#top-slot [data-module="todos"]').isVisible());
    });
    await check('invalid-ipc-payload-does-not-save',async()=>{
      const before=await page.evaluate(()=>window.workbench.loadLayout());
      const rejected=await page.evaluate(()=>window.workbench.saveLayout({version:7,path:'no'}));
      assert.equal(rejected.ok,false);
      const after=await page.evaluate(()=>window.workbench.loadLayout());
      assert.deepEqual(after.data.state,before.data.state);
    });
    await check('home-time-preset-and-close-all',async()=>{
      await click('preset','time');
      await page.locator('.brand').click(); assert.ok(await page.locator('#home').isVisible());
      await page.getByRole('button',{name:'返回工作区',exact:true}).click();
      await page.getByRole('button',{name:'关闭日程',exact:true}).click();
      await page.getByRole('button',{name:'关闭待办',exact:true}).click();
      assert.ok(await page.locator('#home').isVisible());
      await page.locator('#home [data-action="preset"][data-id="notes"]').click();
    });
    await check('notes-preset-three-regions',async () => {
      await click('preset','notes');
      assert.ok(await page.locator('#bottom-slot [data-module="notes"]').isVisible());
      await page.screenshot({path:path.join(runDir,'notes-layout.png')});
    });
    await page.evaluate(() => { const el=document.createElement('textarea'); el.id='test-draft'; el.value='synthetic-draft'; document.querySelector('[data-module="notes"] .panel-body').append(el); window.testDraft=el; });
    await check('maximize-restore-keeps-component',async () => {
      await page.getByRole('button',{name:'放大笔记',exact:true}).click();
      assert.equal(await page.locator('#left-slot').isVisible(),false);
      await page.keyboard.press('Escape');
      assert.ok(await page.locator('#left-slot').isVisible());
      assert.ok(await page.evaluate(() => document.querySelector('#test-draft')===window.testDraft && window.testDraft.value==='synthetic-draft'));
    });
    await check('close-reopen-keeps-draft',async () => {
      await page.getByRole('button',{name:'关闭笔记',exact:true}).click();
      await page.locator('nav [data-id="notes"]').click();
      assert.equal(await page.locator('#test-draft').inputValue(),'synthetic-draft');
    });
    await page.evaluate(() => document.querySelector('#test-draft').remove());
    await check('divider-pointer-and-keyboard',async () => {
      const handle=page.getByRole('separator',{name:'调整左右宽度'});
      const before=await handle.getAttribute('aria-valuenow'); const box=await handle.boundingBox();
      await page.mouse.move(box.x+4,box.y+40); await page.mouse.down(); await page.mouse.move(box.x-80,box.y+40); await page.mouse.up();
      assert.notEqual(await handle.getAttribute('aria-valuenow'),before);
      await handle.focus(); await page.keyboard.press('Home'); assert.equal(await handle.getAttribute('aria-valuenow'),'35');
      await page.keyboard.press('End'); assert.equal(await handle.getAttribute('aria-valuenow'),'75');
      const horizontal=page.getByRole('separator',{name:'调整上下高度'}); await horizontal.focus(); await page.keyboard.press('End'); assert.equal(await horizontal.getAttribute('aria-valuenow'),'75');
    });
    await check('agent-switch-and-session-collapse',async () => {
      await click('preset','agent');
      assert.equal(await page.locator('#bottom-slot [data-module="notes"]').count(),0);
      await page.locator('[data-agent-mode="synthetic"]').click();
      await page.getByRole('button',{name:'折叠 Session 列表'}).click();
      assert.equal(await page.locator('.agent-view:not([hidden]) .session-sidebar').isVisible(),false);
      await page.locator('[data-agent-mode="real"]').click();
      assert.ok(await page.locator('[data-agent-view="real"] .owned-status').filter({hasText:' · disconnected · '}).isVisible());
    });
    await check('desktop-sizes-and-no-panel-overlap',async () => {
      for (const [width,height] of [[1440,900],[1024,768],[820,600]]) {
        await app.evaluate(({BrowserWindow},size) => BrowserWindow.getAllWindows()[0].setSize(...size),[width,height]);
        await page.waitForTimeout(150);
        const boxes=await page.locator('#panels .module-panel').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect(); return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};}));
        for (const b of boxes) assert.ok(b.width>=240 && b.height>=80);
        for(let i=0;i<boxes.length;i++) for(let j=i+1;j<boxes.length;j++) assert.ok(boxes[i].right<=boxes[j].x || boxes[j].right<=boxes[i].x || boxes[i].bottom<=boxes[j].y || boxes[j].bottom<=boxes[i].y);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await page.screenshot({path:path.join(runDir,`desktop-${width}.png`)});
      }
    });
    await check('125-percent-page-zoom',async()=>{
      await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.25));
      await page.waitForTimeout(200);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:path.join(runDir,'zoom-125.png')});
      await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
    });
    await check('restart-restores-exact-layout',async () => {
      const filename=path.join(runDir,'profile/workbench-layout/layout.json');
      await page.waitForFunction(()=>document.querySelector('[data-action="sessions"]').getAttribute('aria-expanded')==='false');
      for(let i=0;i<100;i++){if(fs.existsSync(filename) && JSON.parse(fs.readFileSync(filename,'utf8')).sessionsCollapsed)break; await page.waitForTimeout(50);}
      const saved=JSON.parse(fs.readFileSync(filename,'utf8')); assert.equal(saved.sessionsCollapsed,true);
      await app.close(); app=await launch(); const reopened=await app.firstWindow();
      await reopened.waitForSelector('#bottom-slot [data-module="agent"]');
      assert.equal(await reopened.locator('.agent-view:not([hidden]) .session-sidebar').isVisible(),false);
    });
    assert.deepEqual(errors,[]);
    await app.close(); app=null;
    await check('original-editor-and-sqlite-smoke',async()=>{
      const output=path.join(runDir,'p2-smoke.json');
      const run=require('node:child_process').spawnSync(runtime.executablePath,[runtime.application],{env:{...env,P2_SMOKE_OUT:output},windowsHide:true,encoding:'utf8',timeout:35000});
      fs.writeFileSync(path.join(runDir,'p2-smoke.log'),(run.stdout||'')+(run.stderr||''),{flag:'wx'});
      assert.equal(run.status,0); assert.equal(JSON.parse(fs.readFileSync(output,'utf8')).pass,true);
    });
    browser=await chromium.launch({channel:'msedge',headless:true});
    const mobile=await browser.newPage({viewport:{width:390,height:844}});
    await mobile.goto(require('node:url').pathToFileURL(path.join(root,'dist/index.html')).href);
    await mobile.waitForSelector('.module-entry');
    await check('narrow-window-fallback',async()=>{
      await mobile.locator('#home [data-action="preset"][data-id="agent"]').click();
      assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await mobile.screenshot({path:path.join(runDir,'narrow.png'),fullPage:true});
    });
    await browser.close(); browser=null;
  } catch(error) { failure=String(error.stack||error); }
  finally { if(app) await app.close(); if(browser)await browser.close(); }
  const summary={pass:!failure,failure,results,environment,runtime,runDir,scope:'P3-02 layout only; synthetic profile; no business data or DSH'};
  fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx'});
  console.log(JSON.stringify(summary,null,2)); process.exitCode=failure?1:0;
})();
