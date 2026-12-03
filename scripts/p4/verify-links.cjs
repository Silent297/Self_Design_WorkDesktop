const {_electron}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
const {prepare,root}=require('../p3/runtime.cjs'),{png}=require('../../tests/p4/link-fixture.cjs');
const runDir=path.join(root,'_work/p4',`p4-02-${Date.now()}-${randomUUID().slice(0,8)}`),vault=path.join(runDir,'synthetic-vault');fs.mkdirSync(vault,{recursive:true});
const write=(name,body)=>{fs.mkdirSync(path.dirname(path.join(vault,name)),{recursive:true});fs.writeFileSync(path.join(vault,name),body);};
const source='# 链接样本\n\n[普通链接](课程/目标.md#目标标题)\n\n[[唯一|唯一别名]] · [[课程/目标#目标标题|明确路径]]\n\n[[同名|选择重名]] · [[缺失|缺失目标]]\n\n[[#当前标题|本页定位]] · [[唯一#不存在|缺失标题]]\n\n[外部网页](https://example.com) · [[file:///C:/private.md|禁止文件]] · [[附件/a.pdf|PDF限制]]\n\n[查看图片](附件/示例.png)\n\n![本地](附件/示例.png)\n\n![[示例.png|Wiki图]]\n\n![JPEG](附件/示例.jpg)\n\n![远程](https://example.com/remote.png)\n\n![损坏](附件/损坏.png)\n\n![[唯一]]\n\n`[[代码内容]]`\n\n```md\n[[代码块]]\n```\n\n## 当前标题\n正文\n';
write('起点.md',source);write('课程/目标.md','# 目标\n\n[返回起点](../起点.md)\n\n## 目标标题\n目标内容');write('唯一.md','# 唯一\n\n[[起点|回起点]]');write('同名.md','# 根目录重名');write('课程/同名.md','# 子目录重名');write('附件/示例.png',png(320,120));write('附件/损坏.png',png().subarray(0,33));write('多图片.md','# 图片上限\n\n'+Array.from({length:24},()=> '![示例](附件/示例.png)').join('\n\n'));
write('转义.md','[[唯一|<img src=x onerror="window.__wikiExecuted=1">]]\n\n[[x" onclick="alert(1)|危险目标]]');
const hashFiles=['src/main/files/notes.cjs','src/main/files/desktop-notes.cjs','src/main/files/note-links.cjs','src/renderer/notes.js','src/renderer/note-markdown.js','src/renderer/styles.css','scripts/p4/verify-links.cjs','tests/p4/link-fixture.cjs','package.json','dist/renderer.js'];
const hashes=()=>Object.fromEntries(hashFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')])),sources=hashes(),results=[],errors=[];let app,page,failure=null,currentCheck;
(async()=>{
 const runtime=prepare(),env={...process.env,P3_USER_DATA:path.join(runDir,'profile')};delete env.ELECTRON_RUN_AS_NODE;
 const ready=()=>page.waitForFunction(()=>!document.querySelector('[data-note="pick"]').disabled);
 const command=name=>page.locator(`[data-note="${name}"]`).click(),mode=value=>page.locator(`[data-note-mode="${value}"]`).click(),status=()=>page.locator('.notes-status'),link=text=>page.locator('.notes-preview .note-link').filter({hasText:text});
 const open=async name=>{await page.locator(`.notes-tree [data-path="${name}"]`).click();await page.waitForFunction(name=>document.querySelector('.notes-path').textContent===name,name);await ready();};
 const current=name=>page.waitForFunction(name=>document.querySelector('.notes-path').textContent===name,name);
 const goHome=async()=>{await open('起点.md');await mode('preview');};
 const check=async(name,fn)=>{currentCheck=name;await fn();results.push({name,pass:true});console.log('PASS '+name);};
 try{
  app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});await app.evaluate(({session,ipcMain})=>{global.__linkRequests=0;global.__resources=0;session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_request,reply)=>{global.__linkRequests++;reply({cancel:true});});global.__notesLinkHandler=ipcMain._invokeHandlers.get('notes:call');ipcMain.removeHandler('notes:call');ipcMain.handle('notes:call',(event,method,input)=>{if(method==='resource')global.__resources++;return global.__notesLinkHandler(event,method,input);});});
  const jpeg=await app.evaluate(({nativeImage},bytes)=>nativeImage.createFromBuffer(Buffer.from(bytes,'base64')).toJPEG(85).toString('base64'),png().toString('base64'));write('附件/示例.jpg',Buffer.from(jpeg,'base64'));
  page=await app.firstWindow();page.on('pageerror',e=>errors.push(String(e)));await page.waitForSelector('.module-entry',{state:'attached'});await page.waitForFunction(()=>!document.querySelector('#app').inert);await page.context().setOffline(true);await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,900));await page.locator('#home [data-action="preset"][data-id="notes"]').click();await page.getByRole('button',{name:'放大笔记',exact:true}).click();
  await app.evaluate(({dialog},vault)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[vault]});},vault);await command('pick');await ready();await open('起点.md');
  await check('source-mode-does-not-read-attachments-and-code-fences-remain-literal',async()=>{
   assert.equal(await app.evaluate(()=>global.__resources),0);assert.equal(await page.locator('.notes-preview > *').count(),0);
   assert.equal(fs.readFileSync(path.join(vault,'起点.md'),'utf8'),source);await mode('preview');await link('唯一别名').waitFor();
   assert.equal(await link('代码内容').count(),0);assert.equal(await link('代码块').count(),0);
  });
  await check('normal-markdown-link-navigates-and-scrolls-to-heading-with-relative-return',async()=>{
   await mode('split');const scroll=await page.evaluate(()=>scrollY);await link('普通链接').click();await current('课程/目标.md');await page.locator('.note-heading-target').getByText('目标标题',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>scrollY),scroll);
   assert.equal(await page.locator('[data-note-mode="split"]').getAttribute('aria-pressed'),'true');
   await link('返回起点').click();await current('起点.md');await mode('preview');
  });
  await check('wiki-alias-qualified-path-and-keyboard-enter-navigate',async()=>{
   await link('唯一别名').focus();await page.keyboard.press('Enter');await current('唯一.md');await link('回起点').click();await current('起点.md');await link('明确路径').click();await current('课程/目标.md');await page.locator('.note-heading-target').waitFor();await goHome();
  });
  await check('duplicate-name-picker-keeps-root-and-nested-files-distinct',async()=>{
   await link('选择重名').click();const dialog=page.locator('.notes-link-dialog[open]');assert.equal(await dialog.locator('[data-candidate]').count(),2);await dialog.locator('[data-candidate="同名.md"]').click();await current('同名.md');await page.locator('.notes-preview h1').getByText('根目录重名',{exact:true}).waitFor();await goHome();await link('选择重名').click();await page.locator('.notes-link-dialog [data-candidate="课程/同名.md"]').click();await current('课程/同名.md');await goHome();
  });
  await check('canceling-disambiguation-or-missing-target-does-not-create-or-change-files',async()=>{
   await link('选择重名').click();await page.locator('.notes-link-dialog').getByRole('button',{name:'取消',exact:true}).click();await current('起点.md');await link('缺失目标').click();await status().filter({hasText:'链接目标不存在'}).waitFor();assert.equal(fs.existsSync(path.join(vault,'缺失.md')),false);assert.equal(fs.readFileSync(path.join(vault,'起点.md'),'utf8'),source);
  });
  await check('same-note-and-missing-heading-feedback-are-explicit',async()=>{
   await link('本页定位').click();await current('起点.md');await page.locator('.note-heading-target').getByText('当前标题',{exact:true}).waitFor();await link('缺失标题').click();await current('唯一.md');await status().filter({hasText:'未找到标题'}).waitFor();await goHome();
  });
  await check('external-file-protocol-and-unsupported-PDF-cannot-open-navigation',async()=>{
   const url=page.url();for(const label of ['外部网页','禁止文件','PDF限制']){await link(label).click();await status().filter({hasText:label==='PDF限制'?'此附件格式暂不支持':'仅支持笔记库内'}).waitFor();assert.equal(page.url(),url);await current('起点.md');}assert.equal(app.windows().length,1);assert.equal(await page.locator('.notes-preview a[href],.notes-preview iframe').count(),0);
  });
  await check('dirty-link-switch-cancel-and-save-continue-preserve-the-source-draft',async()=>{
   await mode('source');const editor=page.locator('.notes-editor .cm-content');await editor.click();await page.keyboard.press('Control+A');await page.keyboard.insertText(source+'\n草稿保留');await mode('preview');await link('唯一别名').click();await page.locator('.notes-leave-dialog [data-choice="cancel"]').click();await page.locator('.notes-path').filter({hasText:'未保存'}).waitFor();assert.equal(fs.readFileSync(path.join(vault,'起点.md'),'utf8'),source);
   await link('唯一别名').click();await page.locator('.notes-leave-dialog [data-choice="save"]').click();await current('唯一.md');assert.ok(fs.readFileSync(path.join(vault,'起点.md'),'utf8').endsWith('草稿保留'));await goHome();
  });
  await check('local-PNG-JPEG-and-Wiki-image-embeds-decode-with-remote-and-broken-placeholders',async()=>{
   await page.waitForFunction(()=>[...document.querySelectorAll('.notes-preview img')].filter(n=>n.complete&&n.naturalWidth>0).length===3);assert.equal(await page.locator('.notes-preview img[src^="data:image/png"]').count(),2);assert.equal(await page.locator('.notes-preview img[src^="data:image/jpeg"]').count(),1);await page.locator('.note-resource').filter({hasText:'图片解码失败'}).waitFor();await page.locator('.note-resource').filter({hasText:'仅支持笔记库内'}).waitFor();assert.equal(await page.locator('.notes-preview img[src^="http"],.notes-preview img[src^="file:"]').count(),0);
  });
  await check('image-file-link-opens-an-in-app-preview-and-closes-with-Escape',async()=>{
   await link('查看图片').click();const dialog=page.locator('.notes-image-dialog[open]');await dialog.waitFor();await page.waitForFunction(()=>document.querySelector('.notes-image-dialog img')?.naturalWidth===320);await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});await current('起点.md');assert.equal(await page.getByRole('button',{name:'还原笔记',exact:true}).isVisible(),true);
  });
  await check('wiki-alias-and-target-attributes-stay-escaped-and-cannot-inject-DOM',async()=>{
   await open('转义.md');assert.equal(await page.locator('.notes-preview img,.notes-preview script,.notes-preview [onclick]').count(),0);assert.equal(await page.evaluate(()=>window.__wikiExecuted),undefined);await link('危险目标').click();await status().filter({hasText:'PATH_OUTSIDE_ROOT'}).waitFor();await goHome();
  });
  await check('preview-image-count-is-bounded-and-source-mode-has-no-attachment-IO',async()=>{
   await mode('source');await page.waitForTimeout(300);const before=await app.evaluate(()=>global.__resources);await open('多图片.md');assert.equal(await app.evaluate(()=>global.__resources),before);await mode('preview');await page.waitForFunction(()=>document.querySelectorAll('.notes-preview img').length===20);await page.locator('.note-resource').filter({hasText:'图片超过本次预览上限'}).first().waitFor();assert.equal(await page.locator('.notes-preview .note-resource').filter({hasText:'图片超过本次预览上限'}).count(),4);
  });
  await check('stale-image-response-cannot-repopulate-a-disconnected-preview',async()=>{
   await app.evaluate(({ipcMain})=>{const original=ipcMain._invokeHandlers.get('notes:call');ipcMain.removeHandler('notes:call');ipcMain.handle('notes:call',async(event,method,input)=>{const result=await original(event,method,input);if(method==='resource')await new Promise(resolve=>setTimeout(resolve,100));return result;});});
   await goHome();await command('disconnect');await page.locator('.notes-root').getByText('尚未连接笔记库',{exact:true}).waitFor();await page.waitForTimeout(250);assert.equal(await page.locator('.notes-preview img').count(),0);await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('notes:call');ipcMain.handle('notes:call',global.__notesLinkHandler);});await command('pick');await ready();await goHome();
  });
  await check('narrow-zoomed-disambiguation-controls-and-image-preview-stay-in-viewport',async()=>{
   await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setSize(820,600);w.webContents.setZoomFactor(1.25);});await link('选择重名').click();const dialog=page.locator('.notes-link-dialog[open]');await dialog.waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);const rect=await dialog.boundingBox();assert.ok(rect.width>100&&rect.y>=0);await page.keyboard.press('Escape');await link('查看图片').click();await page.waitForFunction(()=>document.querySelector('.notes-image-dialog img')?.naturalWidth===320);const image=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'links-image-820-125-native.png'),Buffer.from(image,'base64'),{flag:'wx'});await page.keyboard.press('Escape');assert.equal(await app.evaluate(()=>global.__linkRequests),0);
  });
  assert.deepEqual(errors,[]);
 }catch(error){failure=String(error.stack||error);if(page&&!page.isClosed()){await page.screenshot({path:path.join(runDir,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(runDir,'failure-dom.json'),JSON.stringify(await page.evaluate(()=>({status:document.querySelector('.notes-status')?.textContent,path:document.querySelector('.notes-path')?.textContent,preview:document.querySelector('.notes-preview')?.innerHTML,dialog:document.querySelector('dialog[open]')?.outerHTML})),null,2),{flag:'wx'});}}
 finally{if(app){await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;}).catch(()=>{});await app.close();}}
 const sourceUnchangedDuringRun=JSON.stringify(sources)===JSON.stringify(hashes());if(!sourceUnchangedDuringRun)failure='Sources changed during run';const report={pass:!failure,failure,currentCheck,results,errors,sources,sourceUnchangedDuringRun,runDir,scope:'P4-02 synthetic links and PNG/JPEG only; no private notes, OS attachment opening or network fetches'};fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report,null,2));process.exitCode=failure?1:0;
})();
