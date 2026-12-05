const {_electron}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const {prepare,root}=require('../p3/runtime.cjs');
const runDir=path.join(root,'_work/p4',`p4-01-${Date.now()}-${randomUUID().slice(0,8)}`),vault=path.join(runDir,'synthetic-vault'),profile=path.join(runDir,'profile');fs.mkdirSync(vault,{recursive:true});
const write=(name,body)=>{fs.mkdirSync(path.dirname(path.join(vault,name)),{recursive:true});fs.writeFileSync(path.join(vault,name),body);};
const original='# 合成笔记\r\n\r\n- 课程复习\r\n\r\n| 课程 | 时间 |\r\n| --- | --- |\r\n| 概率论 | 30 分钟 |\r\n\r\n```js\r\nconst safe = true;\r\n```\r\n\r\n<script>window.__unsafe=1</script>\r\n[网址](https://example.com/)\r\n![图片](https://example.com/image.png)\r\n';
const inlineSource='# 单栏标题\n\n**加粗内容**、*斜体内容*、~~删除内容~~与 `行内代码`。\n\n- 列表项目\n- [ ] 单栏任务\n\n> 引用内容\n\n[普通链接](课程/概率论.md#概率论) · [[另一个|笔记别名]]\n\n```md\n**字面源码**\n```\n\n![远程图片](https://example.com/example.png)\n<script>window.__inlineUnsafe=1</script>\n';
write('中文笔记.md',Buffer.from('\ufeff'+original));write('课程/概率论.md','# 概率论\n第二行搜索目标');write('另一个.md','# 另一个');write('.obsidian/hidden.md','搜索目标');write('private.png','not markdown');write('长文.md','# 长文\n\n'+'合成学习文本。'.repeat(52000));
write('单栏笔记.md',inlineSource);
const results=[],errors=[],metrics={};let app,page,failure=null,currentCheck;
const hashes=()=>Object.fromEntries(['src/main/main.cjs','src/main/files/desktop-notes.cjs','src/main/files/notes.cjs','src/preload/preload.cjs','src/renderer/notes.js','src/renderer/note-inline-markdown.js','src/renderer/note-wiki.js','src/renderer/note-markdown.js','src/renderer/workspace.js','src/renderer/styles.css','scripts/p4/verify-notes.cjs','package.json','dist/renderer.js'].map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const sources=hashes();
(async()=>{
 const runtime=prepare(),env={...process.env,P3_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;
 const launch=async()=>{app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});await app.evaluate(({session})=>{global.__noteRequests=0;session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_request,reply)=>{global.__noteRequests++;reply({cancel:true});});});page=await app.firstWindow();page.on('pageerror',e=>errors.push(String(e)));await page.waitForSelector('.module-entry',{state:'attached'});await page.waitForFunction(()=>!document.querySelector('#app').inert);await page.context().setOffline(true);await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,900));};
 const command=name=>page.locator(`[data-note="${name}"]`).click();
 const mode=value=>page.locator(`[data-note-mode="${value}"]`);
 const ready=()=>page.waitForFunction(()=>!document.querySelector('[data-note="pick"]').disabled);
 const editor=()=>page.locator('.notes-editor .cm-content'),status=()=>page.locator('.notes-status');
 const setOpen=filename=>app.evaluate(({dialog},filename)=>{dialog.showOpenDialog=async()=>filename?{canceled:false,filePaths:[filename]}:{canceled:true};},filename);
 const choose=async()=>{await setOpen(vault);await command('pick');await page.locator('.notes-root').filter({hasText:'synthetic-vault'}).waitFor();await ready();};
 const open=async filename=>{await page.locator(`.notes-tree button[data-path="${filename}"]`).click();await page.locator('.notes-path').filter({hasText:filename}).waitFor();await ready();};
 // Focus the first line rather than the centre of the content: in a short panel the centre can sit below the visible editor.
 const focusEditor=()=>page.locator('.notes-editor .cm-line').first().click();
 const edit=async text=>{await focusEditor();await page.keyboard.press('Control+A');await page.keyboard.insertText(text);await page.locator('.notes-path').filter({hasText:'未保存'}).waitFor();};
 const saved=async()=>{await status().filter({hasText:'已保存到原 Markdown 文件'}).waitFor();await ready();assert.equal(await page.locator('[data-note="save"]').isDisabled(),true);};
 const dialog=()=>page.locator('.notes-leave-dialog[open]');
 const dismiss=async choice=>{await dialog().locator(`[data-choice="${choice}"]`).click();await dialog().waitFor({state:'detached'});await ready();};
 const check=async(name,fn)=>{currentCheck=name;await fn();results.push({name,pass:true});console.log('PASS '+name);};
 try{
  await launch();await page.locator('#home [data-action="preset"][data-id="notes"]').click();
  await check('unconnected-module-and-real-native-folder-cancel-have-no-note-access',async()=>{
   assert.deepEqual(await page.evaluate(()=>window.workbench.notes('status',{})),{ok:true,data:{connected:false}});assert.equal(fs.existsSync(path.join(profile,'notes-snapshots')),false);
   await command('pick');const pid=await app.evaluate(()=>process.pid),r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(root,'scripts/p3/cancel-transfer-dialog.ps1'),'-AppPid',String(pid),'-Title','选择笔记文件夹'],{encoding:'utf8',windowsHide:true,timeout:20000});fs.writeFileSync(path.join(runDir,'native-picker-cancel.log'),(r.stdout||'')+(r.stderr||''),{flag:'wx'});assert.equal(r.status,0,(r.stdout||'')+(r.stderr||''));await ready();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].focus());assert.equal(fs.existsSync(path.join(profile,'notes-snapshots')),false);
  });
  await check('main-frame-and-arbitrary-root-boundaries-are-enforced',async()=>{
   const denied=await app.evaluate(async({ipcMain,BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0];return ipcMain._invokeHandlers.get('notes:call')({sender:win.webContents,senderFrame:{url:win.webContents.getURL()}},'pick',{});});assert.equal(denied.error.code,'PERMISSION_DENIED');assert.equal((await page.evaluate(root=>window.workbench.notes('pick',{root}),vault)).ok,false);
  });
  await check('selected-directory-lazy-tree-and-chinese-filenames',async()=>{
   await choose();assert.equal(await page.locator('.notes-tree [data-path="课程/概率论.md"]').count(),0);assert.equal(await page.locator('.notes-tree').getByText('hidden.md',{exact:true}).count(),0);assert.equal(await page.locator('.notes-tree [data-path="private.png"]').count(),0);
   await page.locator('.notes-tree summary').filter({hasText:'课程'}).click();await page.locator('.notes-tree [data-path="课程/概率论.md"]').waitFor();await ready();await open('中文笔记.md');assert.ok((await editor().textContent()).includes('合成笔记'));
  });
  await check('inline-editor-formats-in-one-pane-and-reveals-markers-on-the-active-line',async()=>{
   await open('单栏笔记.md');await page.getByRole('button',{name:'放大笔记',exact:true}).click();await mode('inline').click();
   assert.equal(await mode('inline').getAttribute('aria-pressed'),'true');
   assert.equal(await page.locator('.notes-preview').isVisible(),false);
   const heading=editor().locator('.note-inline-heading-1');
   await heading.getByText('单栏标题',{exact:true}).waitFor();
   assert.equal(await heading.textContent(),'单栏标题');
   for(const [tag,text]of [['strong','加粗内容'],['em','斜体内容'],['s','删除内容'],['code','行内代码']]){
    await editor().locator(tag).getByText(text,{exact:true}).waitFor();
   }
   assert.equal(await editor().locator('.note-inline-quote').textContent(),'引用内容');
   assert.equal(await editor().locator('.note-inline-bullet').count(),1);
   assert.equal(await editor().getByText('**字面源码**',{exact:true}).count(),1);
   const nativeImage=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
   fs.writeFileSync(path.join(runDir,'notes-inline-native.png'),Buffer.from(nativeImage,'base64'),{flag:'wx'});
   await heading.click();await editor().getByText('# 单栏标题',{exact:true}).waitFor();
   await page.keyboard.press('End');await page.keyboard.insertText('修改');
   await editor().getByText('# 单栏标题修改',{exact:true}).waitFor();
   await page.keyboard.press('ArrowDown');await heading.getByText('单栏标题修改',{exact:true}).waitFor();
   assert.equal(await heading.textContent(),'单栏标题修改');
   assert.equal(fs.readFileSync(path.join(vault,'单栏笔记.md'),'utf8'),inlineSource);
   await mode('source').click();await editor().focus();await page.keyboard.press('Control+Z');
   await editor().getByText('# 单栏标题',{exact:true}).waitFor();
   assert.equal(await mode('source').getAttribute('aria-pressed'),'true');
   await page.getByRole('button',{name:'还原笔记',exact:true}).click();
  });
  await check('inline-checkbox-updates-markdown-and-control-click-opens-notes-safely',async()=>{
   await mode('inline').click();
   const checkbox=editor().getByRole('checkbox',{name:'切换任务完成状态',exact:true});
   await checkbox.click();
   await page.waitForFunction(()=>document.querySelector('.note-inline-task')?.checked===true);
   await command('save');await saved();
   assert.equal(fs.readFileSync(path.join(vault,'单栏笔记.md'),'utf8'),inlineSource.replace('[ ]','[x]'));
   await mode('source').click();await editor().getByText('- [x] 单栏任务',{exact:true}).waitFor();
   await editor().focus();await page.keyboard.press('Control+Z');await editor().getByText('- [ ] 单栏任务',{exact:true}).waitFor();
   await command('save');await saved();
   await mode('inline').click();
   await editor().locator('.note-inline-link').getByText('普通链接',{exact:true}).click({modifiers:['Control']});
   await page.locator('.notes-path').getByText('课程/概率论.md',{exact:true}).waitFor();
   await editor().getByText('# 概率论',{exact:true}).waitFor();
   await open('单栏笔记.md');
   await editor().locator('.note-inline-link').getByText('笔记别名',{exact:true}).click({modifiers:['Control']});
   await page.locator('.notes-path').getByText('另一个.md',{exact:true}).waitFor();
   assert.equal(fs.readFileSync(path.join(vault,'单栏笔记.md'),'utf8'),inlineSource);
   assert.equal(await page.evaluate(()=>window.__inlineUnsafe),undefined);
   assert.equal(await app.evaluate(()=>global.__noteRequests),0);
   await mode('source').click();await open('中文笔记.md');
  });
  await check('source-reading-and-split-switches-keep-the-draft-and-undo-history',async()=>{
   const group=page.getByRole('group',{name:'笔记显示方式',exact:true});
   assert.equal(await mode('source').getAttribute('aria-pressed'),'true');
   assert.equal(await page.locator('.notes-preview h1').count(),0);
   await edit('# 未保存的标题\n\n**加粗正文**');
   await group.getByRole('button',{name:'阅读',exact:true}).focus();await page.keyboard.press('Enter');
   await page.locator('.notes-preview h1').getByText('未保存的标题',{exact:true}).waitFor();
   assert.equal(await page.locator('.notes-preview strong').textContent(),'加粗正文');
   assert.equal(await mode('preview').getAttribute('aria-pressed'),'true');
   assert.equal(await editor().isVisible(),false);
   assert.deepEqual(fs.readFileSync(path.join(vault,'中文笔记.md')),Buffer.from('\ufeff'+original));
   await group.getByRole('button',{name:'即时预览',exact:true}).click();
   assert.equal(await mode('split').getAttribute('aria-pressed'),'true');
   assert.ok(await editor().isVisible());
   await editor().focus();await page.keyboard.press('Control+Z');
   await page.locator('.notes-preview h1').getByText('合成笔记',{exact:true}).waitFor();
  });
  await check('live-preview-renders-markdown-and-inerts-html-links-images',async()=>{
   await mode('split').click();await page.locator('.notes-preview h1').getByText('合成笔记',{exact:true}).waitFor();assert.equal(await page.locator('.notes-preview table').count(),1);assert.equal(await page.locator('.notes-preview ul').count(),1);assert.equal(await page.locator('.notes-preview pre code').count(),1);assert.equal(await page.locator('.notes-preview img,.notes-preview a,.notes-preview script,.notes-preview iframe').count(),0);assert.equal(await page.evaluate(()=>window.__unsafe),undefined);assert.equal(await app.evaluate(()=>global.__noteRequests),0);
   await edit('# 即时预览\n\n- 新条目');await page.locator('.notes-preview h1').getByText('即时预览',{exact:true}).waitFor();assert.deepEqual(fs.readFileSync(path.join(vault,'中文笔记.md')),Buffer.from('\ufeff'+original));
   await page.keyboard.press('Control+Z');await page.locator('.notes-preview h1').getByText('合成笔记',{exact:true}).waitFor();assert.equal(await page.locator('[data-note="save"]').isDisabled(),true);await page.keyboard.press('Control+Y');await page.locator('.notes-preview h1').getByText('即时预览',{exact:true}).waitFor();
  });
  await check('ctrl-s-writes-original-file-preserving-BOM-and-CRLF-with-private-snapshot',async()=>{
   await page.keyboard.press('Control+S');await saved();assert.deepEqual(fs.readFileSync(path.join(vault,'中文笔记.md')),Buffer.from('\ufeff# 即时预览\r\n\r\n- 新条目'));const files=fs.readdirSync(path.join(profile,'notes-snapshots'),{recursive:true});assert.ok(files.some(n=>n.endsWith('.blob')));
  });
  await check('unsaved-file-switch-cancel-discard-and-save-continue-are-explicit',async()=>{
   await edit('# 草稿取消');await page.locator('.notes-tree [data-path="另一个.md"]').click();await dismiss('cancel');assert.ok((await editor().textContent()).includes('草稿取消'));
   await page.locator('.notes-tree [data-path="另一个.md"]').click();await dismiss('discard');await page.locator('.notes-path').getByText('另一个.md',{exact:true}).waitFor();assert.ok(fs.readFileSync(path.join(vault,'中文笔记.md'),'utf8').includes('即时预览'));
   await edit('# 保存后继续');await page.locator('.notes-tree [data-path="中文笔记.md"]').click();await dismiss('save');await page.locator('.notes-path').getByText('中文笔记.md',{exact:true}).waitFor();assert.equal(fs.readFileSync(path.join(vault,'另一个.md'),'utf8'),'# 保存后继续');
  });
  await check('native-close-cancel-and-picker-cancel-preserve-a-draft',async()=>{
   await edit('# 退出仍保留');await app.evaluate(({dialog,BrowserWindow})=>{global.__closePrompt=null;dialog.showMessageBoxSync=(_parent,options)=>{global.__closePrompt=options;return 0;};BrowserWindow.getAllWindows()[0].close();});assert.equal(page.isClosed(),false);assert.equal((await app.evaluate(()=>global.__closePrompt)).cancelId,0);assert.ok((await editor().textContent()).includes('退出仍保留'));
   await command('pick');await dismiss('cancel');assert.ok((await editor().textContent()).includes('退出仍保留'));await command('save');await saved();
   await setOpen(null);await command('pick');await ready();assert.ok((await editor().textContent()).includes('退出仍保留'));
  });
  await check('dirty-window-reloads-are-blocked-repeatedly-with-editor-and-native-close-protection-intact',async()=>{
   await edit('# 刷新保护草稿');await page.evaluate(()=>{window.__notesReloadMarker='preserved';});
   for(let i=0;i<2;i++){await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].reload());await status().filter({hasText:'等待笔记操作结束后刷新'}).waitFor();await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>window.__notesReloadMarker),'preserved');assert.ok((await editor().textContent()).includes('刷新保护草稿'));}
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());assert.equal(page.isClosed(),false);await command('save');await saved();
  });
  await check('lost-save-receipt-retains-draft-and-retries-the-same-intent',async()=>{
   await app.evaluate(({ipcMain})=>{global.__notesOriginal=ipcMain._invokeHandlers.get('notes:call');let once=true;ipcMain.removeHandler('notes:call');ipcMain.handle('notes:call',async(event,method,input)=>{const result=await global.__notesOriginal(event,method,input);if(method==='save'&&result.ok&&once){once=false;return {ok:false,error:{code:'INTERNAL',message:'模拟保存回执丢失'}};}return result;});});
   await edit('# 重试保存');await command('save');await status().filter({hasText:'模拟保存回执丢失'}).waitFor();assert.ok((await editor().textContent()).includes('重试保存'));assert.ok(fs.readFileSync(path.join(vault,'中文笔记.md'),'utf8').includes('重试保存'));await command('save');await saved();await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('notes:call');ipcMain.handle('notes:call',global.__notesOriginal);delete global.__notesOriginal;});
  });
  await check('external-change-refuses-overwrite-and-explicit-reload-keeps-cancel-option',async()=>{
   await edit('# 本地草稿');write('中文笔记.md','# 外部修改');await command('save');await status().filter({hasText:'EXTERNAL_CHANGE'}).waitFor();assert.ok((await editor().textContent()).includes('本地草稿'));assert.equal(fs.readFileSync(path.join(vault,'中文笔记.md'),'utf8'),'# 外部修改');
   await command('reload');await dismiss('cancel');assert.ok((await editor().textContent()).includes('本地草稿'));await command('reload');await dismiss('discard');await status().filter({hasText:'手动保存'}).waitFor();assert.ok((await editor().textContent()).includes('外部修改'));
  });
  await check('hide-agent-switch-maximize-restore-preserve-notes-and-calendar',async()=>{
   await edit('# 模块切换草稿');await page.getByRole('button',{name:'关闭笔记',exact:true}).click();await page.locator('nav [data-id="agent"]').click();await page.locator('nav [data-id="notes"]').click();assert.ok((await editor().textContent()).includes('模块切换草稿'));assert.equal(await page.locator('[data-module="calendar"]').isVisible(),true);assert.equal(await page.locator('[data-module="todos"]').isVisible(),true);
   await page.getByRole('button',{name:'放大笔记',exact:true}).click();await page.keyboard.press('Escape');assert.ok((await editor().textContent()).includes('模块切换草稿'));await command('save');await saved();
  });
  await check('bounded-body-search-excludes-private-files-and-opens-results',async()=>{
   await page.getByLabel('搜索笔记',{exact:true}).fill('搜索目标');await page.locator('.notes-search button[type="submit"]').click();await status().filter({hasText:'1 条结果'}).waitFor();assert.equal(await page.locator('.notes-tree button').count(),1);await open('课程/概率论.md');assert.ok((await editor().textContent()).includes('第二行搜索目标'));await command('clear-search');await ready();
  });
  await check('refresh-keeps-draft-and-deleted-current-file-cannot-be-resurrected-by-save',async()=>{
   await edit('# 删除后草稿');await command('refresh');await ready();assert.ok((await editor().textContent()).includes('删除后草稿'));fs.renameSync(path.join(vault,'课程/概率论.md'),path.join(vault,'课程/removed.txt'));await command('save');await status().filter({hasText:'NOT_FOUND'}).waitFor();assert.equal(fs.existsSync(path.join(vault,'课程/概率论.md')),false);await page.locator('.notes-tree [data-path="另一个.md"]').click();await dismiss('discard');await page.locator('.notes-path').getByText('另一个.md',{exact:true}).waitFor();
  });
  await check('one-megabyte-note-load-preview-and-editor-remain-operable',async()=>{
   const begin=Date.now();await open('长文.md');metrics.largeNoteBytes=fs.statSync(path.join(vault,'长文.md')).size;await page.locator('.notes-preview h1').getByText('长文',{exact:true}).waitFor();metrics.largeOpenAndPreviewMs=Date.now()-begin;
   await mode('inline').click();await editor().locator('.note-inline-heading-1').getByText('长文',{exact:true}).waitFor();
   await mode('source').click();await focusEditor();await page.keyboard.press('Control+Home');await page.keyboard.insertText('修改');await page.locator('.notes-path').filter({hasText:'未保存'}).waitFor();await command('save');await saved();assert.ok(fs.readFileSync(path.join(vault,'长文.md'),'utf8').startsWith('修改# 长文'));
  });
  await check('narrow-125-percent-zoom-and-native-capture-show-usable-editor',async()=>{
   await open('另一个.md');await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setSize(820,600);w.webContents.setZoomFactor(1.25);});await page.getByRole('button',{name:'放大笔记',exact:true}).click();await mode('split').click();
   const surfaces=page.locator('.notes-surfaces');
   const checkLayout=async direction=>{
    await page.waitForFunction(direction=>getComputedStyle(document.querySelector('.notes-surfaces')).flexDirection===direction,direction,{timeout:4000});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    for(const surface of ['.notes-editor','.notes-preview']){
     const rect=await surfaces.locator(surface).boundingBox();assert.ok(rect.width>80&&rect.height>75,JSON.stringify(rect));
    }
   };
   await checkLayout('row');
   await mode('inline').click();assert.equal(await surfaces.locator('.notes-preview').isVisible(),false);
   assert.ok((await surfaces.locator('.notes-editor').boundingBox()).width>300);
   await mode('split').click();
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(820,820));
   await checkLayout('column');
   const image=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,'notes-820-125-native.png'),Buffer.from(image,'base64'),{flag:'wx'});await page.keyboard.press('Escape');
  });
  await check('disconnect-and-restart-require-new-folder-consent-with-saved-files-intact',async()=>{
   await mode('inline').click();await command('disconnect');await page.locator('.notes-root').getByText('尚未连接笔记库',{exact:true}).waitFor();assert.equal(await page.locator('.notes-tree button').count(),0);await app.close();await launch();await page.locator('nav [data-id="notes"]').click();await page.locator('.notes-root').getByText('尚未连接笔记库',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.workbench.notes('status',{})),{ok:true,data:{connected:false}});await choose();await open('另一个.md');assert.ok((await editor().textContent()).includes('保存后继续'));assert.equal(await mode('inline').getAttribute('aria-pressed'),'true');assert.equal(await app.evaluate(()=>global.__noteRequests),0);
  });
  await check('explicit-native-discard-closes-without-a-second-unload-block',async()=>{
   await edit('# 明确放弃退出');const closed=page.waitForEvent('close');await app.evaluate(({dialog,BrowserWindow})=>{dialog.showMessageBoxSync=()=>1;BrowserWindow.getAllWindows()[0].close();});await closed;assert.equal(fs.readFileSync(path.join(vault,'另一个.md'),'utf8'),'# 保存后继续');
  });
  assert.deepEqual(errors,[]);
 }catch(error){failure=String(error.stack||error);if(page&&!page.isClosed()){await page.screenshot({path:path.join(runDir,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(runDir,'failure-dom.json'),JSON.stringify(await page.evaluate(()=>({status:document.querySelector('.notes-status')?.textContent,path:document.querySelector('.notes-path')?.textContent,dialog:document.querySelector('dialog[open]')?.outerHTML,errors:document.querySelector('#startup-error')?.textContent})),null,2),{flag:'wx'});}}
 finally{if(app){await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;}).catch(()=>{});await app.close().catch(error=>{if(app.process().exitCode===null)throw error;});}}
 const sourceUnchangedDuringRun=JSON.stringify(sources)===JSON.stringify(hashes());if(!sourceUnchangedDuringRun)failure='Sources changed during verification';
 const report={pass:!failure,failure,currentCheck,results,errors,metrics,sources,sourceUnchangedDuringRun,runDir,scope:'P4-01 synthetic vault only; actual native folder cancellation; controlled synthetic selections; no real notes or DSH'};fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report,null,2));process.exitCode=failure?1:0;
})();
