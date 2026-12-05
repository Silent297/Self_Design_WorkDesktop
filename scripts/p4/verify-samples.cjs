const {_electron}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash,randomUUID}=require('node:crypto');
const {prepare,root}=require('../p3/runtime.cjs'),{rawNote}=require('./select-samples.cjs');
const {createNotes,relative,encode}=require('../../src/main/files/notes.cjs'),{noteMarkdown}=require('../../src/renderer/note-markdown.js');
const scopeFile=path.resolve(process.argv[2]||'');
if(!scopeFile.startsWith(path.join(root,'_work/p4')+path.sep)||!fs.existsSync(scopeFile))throw Error('Pass an existing private scope manifest inside _work/p4');
const manifest=JSON.parse(fs.readFileSync(scopeFile)),runDir=path.join(path.dirname(scopeFile),`verification-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir);
assert.ok(manifest.version===1&&manifest.mode==='originals-read-only'&&manifest.records.length>0&&manifest.records.length<=6);
assert.ok(path.resolve(manifest.copy).startsWith(path.dirname(scopeFile)+path.sep)&&path.resolve(manifest.copy)!==path.resolve(manifest.vault));
for(const r of manifest.records)relative(r.path);
const workingCopy=path.join(runDir,'working-copy');fs.cpSync(manifest.copy,workingCopy,{recursive:true,errorOnExist:true});
const privateRoot=path.join(runDir,'original-read-check');fs.mkdirSync(privateRoot);const originals=createNotes({root:manifest.vault,privateRoot}),md=noteMarkdown();
const sourceFiles=['src/main/main.cjs','src/main/files/notes.cjs','src/main/files/desktop-notes.cjs','src/main/files/note-drafts.cjs','src/main/files/note-links.cjs','src/renderer/notes.js','src/renderer/note-markdown.js','src/renderer/styles.css','scripts/p4/select-samples.cjs','scripts/p4/readonly-scope.cjs','scripts/p4/verify-samples.cjs','package.json','dist/renderer.js'];
const hashes=()=>Object.fromEntries(sourceFiles.map(f=>[f,createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex')])),sources=hashes(),results=[],errors=[],metrics=[],originalChecks=[];
let app,page,failure=null,currentCheck,guardTrace=null;
function checkOriginals(stage){for(const record of manifest.records){const now=rawNote(originals,manifest.vault,record.path),same=now.note.sha256===record.sha256&&now.identity===record.identity;originalChecks.push({id:record.id,stage,unchanged:same});assert.ok(same,`${record.id}: original changed`);}}
(async()=>{
 const runtime=prepare(),profile=path.join(runDir,'profile'),env={...process.env,P3_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;
 const command=name=>page.locator(`[data-note="${name}"]`).click(),editor=()=>page.locator('.notes-editor .cm-content'),status=()=>page.locator('.notes-status');
 const ready=()=>page.waitForFunction(()=>!document.querySelector('[data-note="pick"]').disabled),current=name=>page.waitForFunction(name=>document.querySelector('.notes-path').textContent===name,name);
 const mode=value=>page.locator(`[data-note-mode="${value}"]`).click();
 const launch=async()=>{app=await _electron.launch({executablePath:runtime.executablePath,args:[runtime.application],env});page=await app.firstWindow();page.on('pageerror',()=>errors.push('renderer-pageerror'));await page.waitForFunction(()=>!document.querySelector('#app').inert);await page.context().setOffline(true);await app.evaluate(({session,BrowserWindow})=>{global.__sampleNetwork=0;session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_r,reply)=>{global.__sampleNetwork++;reply({cancel:true});});BrowserWindow.getAllWindows()[0].setSize(1440,900);});await page.locator('[data-action="home"]').click();await page.locator('#home [data-action="preset"][data-id="notes"]').click();await page.getByRole('button',{name:'放大笔记',exact:true}).click();};
 const choose=async vault=>{await app.evaluate(({dialog},vault)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[vault]});},vault);await command('pick');await ready();};
 const open=async name=>{
  let parent=page.locator('.notes-tree');for(const part of name.split('/').slice(0,-1)){const escaped=part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),summary=parent.locator(':scope > details > summary').filter({hasText:new RegExp('^'+escaped+'$')}),details=summary.locator('..');if(await details.getAttribute('open')===null)await summary.click();await details.locator(':scope > div > *').first().waitFor({state:'attached'});await ready();parent=details.locator(':scope > div');}
  await page.locator(`.notes-tree [data-path="${name}"]`).click();await current(name);await ready();
 };
 const edit=async text=>{await mode('source');await page.locator('.notes-editor .cm-line').first().click();await page.keyboard.press('Control+A');await page.keyboard.insertText(text);await page.locator('.notes-path').filter({hasText:'未保存'}).waitFor();};
 const checkpoint=()=>page.locator('.notes-recovery').filter({hasText:'本地草稿已暂存'}).waitFor();
 const check=async(name,fn)=>{currentCheck=name;await fn();results.push({name,pass:true});console.log('PASS '+name);};
 const capture=async name=>{const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(runDir,name),Buffer.from(png,'base64'),{flag:'wx'});};
 const redactedCapture=async name=>{
  const selector='.notes-root,.notes-path,.notes-status,.notes-tree,.notes-editor .cm-content,.notes-preview>*';
  const style=await page.addStyleTag({content:selector+'{visibility:hidden!important}.notes-editor,.notes-preview{background:#edf3f5!important}'});
  try{
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.ok(await page.locator(selector).evaluateAll(nodes=>nodes.every(n=>getComputedStyle(n).visibility==='hidden')));
   // Flush a rendered frame first. Electron page zoom can crop Playwright's CSS-sized screenshot,
   // so the evidence uses the complete native surface after that compositor barrier.
   await page.screenshot({animations:'disabled'});await page.waitForTimeout(100);await capture(name);
  }finally{await style.evaluate(n=>n.remove());}
 };
 try{
  await check('selected-originals-and-exact-byte-copies-match-the-private-manifest',async()=>{checkOriginals('before');for(const r of manifest.records)assert.ok(createHash('sha256').update(fs.readFileSync(path.join(manifest.copy,...r.path.split('/')))).digest('hex')===r.sha256.slice(7),r.id+': copy mismatch');});
  await launch();
  await check('original-mode-installs-an-allowlist-and-denies-all-source-writes-search-and-unsampled-reads',async()=>{
   await app.evaluate(({ipcMain},input)=>{global.__sampleOriginal=ipcMain._invokeHandlers.get('notes:call');global.__sampleGuard=process.getBuiltinModule('module').createRequire(input.module)(input.module).readonlyScope(global.__sampleOriginal,input.paths);ipcMain.removeHandler('notes:call');ipcMain.handle('notes:call',(event,method,data)=>global.__sampleGuard.call(event,method,data));},{module:path.join(root,'scripts/p4/readonly-scope.cjs'),paths:manifest.records.map(r=>r.path)});await choose(manifest.vault);
   const denied=await page.evaluate(async target=>{const c=await window.workbench.notes('status',{}),token=c.data.token;const inputs=[['save',{path:target,baseHash:'bad',body:'never write',requestId:crypto.randomUUID()}],['checkpoint',{path:target,body:'never persist'}],['dropDraft',{path:target}],['search',{query:'never scan'}],['resource',{from:target,target:'image.png'}],['read',{path:'outside-sample.md'}]];return Promise.all(inputs.map(async([method,input])=>({method,...await window.workbench.notes(method,{token,...input})})));},manifest.records[0].path);assert.ok(denied.every(x=>!x.ok&&x.error.code==='PERMISSION_DENIED'));checkOriginals('guard-denials');
  });
  await check('all-selected-real-notes-match-main-process-hashes-and-rendered-preview-text',async()=>{
   for(const r of manifest.records){const {note}=rawNote(originals,manifest.vault,r.path);await open(r.path);await mode('split');
    const rendered=await page.evaluate(expectedHTML=>{const actual=document.querySelector('.notes-preview').cloneNode(true),expected=document.createElement('div');expected.innerHTML=expectedHTML;for(const container of [actual,expected])for(const n of container.querySelectorAll('.note-resource'))n.textContent='[resource]';return {same:actual.textContent===expected.textContent,headings:actual.querySelectorAll('h1,h2,h3,h4,h5,h6').length,links:actual.querySelectorAll('.note-link').length,firstLine:document.querySelector('.notes-editor .cm-line')?.textContent};},md.render(note.body));
    assert.ok(rendered.same,r.id+': preview mismatch');assert.ok(rendered.firstLine===note.body.replace(/\r\n|\r/g,'\n').split('\n')[0],r.id+': editor first line mismatch');
    const loaded=await page.evaluate(async name=>{const s=await window.workbench.notes('status',{}),r=await window.workbench.notes('read',{token:s.data.token,path:name});return {ok:r.ok,hash:r.data?.sha256,encoding:r.data?.encoding,newline:r.data?.newline};},r.path);assert.ok(loaded.ok&&loaded.hash===r.sha256&&loaded.encoding===r.encoding&&loaded.newline===r.newline,r.id+': service format mismatch');metrics.push({id:r.id,bytes:r.bytes,encoding:r.encoding,newline:r.newline,headings:rendered.headings,links:rendered.links,previewTextMatches:true});
   }
  });
  await check('real-Wiki-links-navigate-only-between-allowlisted-original-notes',async()=>{
   assert.ok(manifest.edges.length>0,'No sampled real link edges');for(const edge of manifest.edges.slice(0,5)){
    const from=manifest.records.find(r=>r.id===edge.from),to=manifest.records.find(r=>r.id===edge.to);await open(from.path);await mode('preview');const links=await page.locator('.notes-preview .note-link').all();let chosen;for(const link of links)if(await link.getAttribute('data-note-target')===edge.target){chosen=link;break;}assert.ok(chosen,edge.from+': sampled link missing');await chosen.click();if(await page.locator('.notes-link-dialog[open]').isVisible())await page.locator('.notes-link-dialog [data-candidate]').filter({hasText:to.path}).click();await current(to.path);await ready();
   }
  });
  await check('actual-note-stays-visible-with-calendar-and-todos-and-has-a-redacted-layout-capture',async()=>{
   await page.keyboard.press('Escape');const slots=await page.locator('#panels .module-panel').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length).map(n=>n.dataset.module));assert.ok(['calendar','todos','notes'].every(x=>slots.includes(x)));
   const geometry=await page.locator('.notes-preview').boundingBox();assert.ok(geometry.width>90&&geometry.height>50);
   await capture('real-notes-layout.private.png');await redactedCapture('real-notes-layout-redacted.png');
  });
  await check('real-note-at-820-and-125-percent-keeps-editor-preview-and-controls-inside-the-window',async()=>{
   await page.getByRole('button',{name:'放大笔记',exact:true}).click();await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setSize(820,600);w.webContents.setZoomFactor(1.25);});await mode('split');await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);for(const selector of ['.notes-editor','.notes-preview']){const box=await page.locator(selector).boundingBox();assert.ok(box.width>70&&box.height>50);}
   await redactedCapture('real-notes-820-125-redacted.png');await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setSize(1440,900);w.webContents.setZoomFactor(1);});await page.keyboard.press('Escape');
  });
  await check('disconnect-revokes-original-capability-and-originals-still-match',async()=>{
   await command('disconnect');await page.locator('.notes-root').getByText('尚未连接笔记库',{exact:true}).waitFor();guardTrace=await app.evaluate(()=>global.__sampleGuard.trace);assert.ok(!guardTrace.allowed.save&&!guardTrace.allowed.checkpoint&&!guardTrace.allowed.dropDraft&&!guardTrace.allowed.search&&!guardTrace.allowed.resource);assert.equal(await app.evaluate(()=>global.__sampleNetwork),0);checkOriginals('after-real-display');
   await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('notes:call');ipcMain.handle('notes:call',global.__sampleOriginal);});await choose(workingCopy);await page.getByRole('button',{name:'放大笔记',exact:true}).click();
  });
  const selected=manifest.records[0],copyFile=path.join(workingCopy,...selected.path.split('/')),originalNote=rawNote(originals,manifest.vault,selected.path).note;
  const savedText=originalNote.body.replace(/\r\n|\r/g,'\n')+'\n\nP4 隔离副本编辑验收。';
  await check('editing-the-real-byte-copy-preserves-its-format-and-never-writes-the-original',async()=>{
   await open(selected.path);await edit(savedText);await command('save');await status().filter({hasText:'已保存到原 Markdown 文件'}).waitFor();assert.ok(fs.readFileSync(copyFile).equals(encode(savedText,originalNote)),selected.id+': copied format not preserved');checkOriginals('after-copy-save');
  });
  const draftText=savedText+'\n\n待恢复的隔离草稿。',externalText=savedText+'\n\n隔离副本外部修改。';
  await check('external-edit-on-copy-keeps-the-draft-and-rejects-overwrite',async()=>{
   await edit(draftText);await checkpoint();fs.writeFileSync(path.join(runDir,'copy-before-external.private.bin'),fs.readFileSync(copyFile),{flag:'wx'});fs.writeFileSync(copyFile,encode(externalText,originalNote));await command('check');await page.locator('.notes-external').filter({hasText:'外部修改'}).waitFor();await command('save');await status().filter({hasText:'EXTERNAL_CHANGE'}).waitFor();assert.ok(fs.readFileSync(copyFile).equals(encode(externalText,originalNote)));checkOriginals('after-copy-conflict');
  });
  await check('copy-draft-survives-immediate-process-exit-and-retains-the-old-baseline',async()=>{
   await checkpoint();const exited=new Promise(resolve=>app.process().once('exit',resolve));await app.evaluate(()=>process.exit(23)).catch(()=>{});await exited;await app.close().catch(()=>{});app=null;await launch();await choose(workingCopy);await command('recover');await page.locator('.notes-link-dialog [data-candidate]').filter({hasText:selected.path}).click();await page.locator('.notes-recover-dialog [data-recovery="restore"]').click();await page.locator('.notes-recover-dialog').waitFor({state:'detached'});await ready();await command('save');await status().filter({hasText:'EXTERNAL_CHANGE'}).waitFor();assert.ok(fs.readFileSync(copyFile).equals(encode(externalText,originalNote)));checkOriginals('after-copy-recovery');
  });
  await check('moving-the-copy-does-not-recreate-it-and-final-original-hashes-are-identical',async()=>{
   fs.renameSync(copyFile,path.join(runDir,'moved-copy.private.md'));await command('check');await page.locator('.notes-external').filter({hasText:'移动或删除'}).waitFor();await command('save');await status().filter({hasText:'草稿保留'}).waitFor();assert.equal(fs.existsSync(copyFile),false);assert.equal(await app.evaluate(()=>global.__sampleNetwork),0);checkOriginals('final');
  });assert.deepEqual(errors,[]);
 }catch(error){failure='Sample acceptance failed at '+currentCheck;fs.writeFileSync(path.join(runDir,'failure.private.log'),String(error.stack||error),{flag:'wx'});if(page&&!page.isClosed())await page.screenshot({path:path.join(runDir,'failure.private.png')}).catch(()=>{});}
 finally{if(app){await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;}).catch(()=>{});await app.close().catch(()=>{});}try{checkOriginals('after-exit');}catch{failure='Original integrity check failed; inspect private evidence';}}
 const sourceUnchangedDuringRun=JSON.stringify(sources)===JSON.stringify(hashes());if(!sourceUnchangedDuringRun)failure='Sources changed during acceptance';
 const report={pass:!failure,failure,currentCheck,results,errors,metrics,originalChecks,guardTrace,sources,sourceUnchangedDuringRun,privateManifestHash:createHash('sha256').update(fs.readFileSync(scopeFile)).digest('hex'),runDir,scope:'Up to six explicitly authorized real notes read-only; editing/faults on private copies only; no DSH/old business data/model/network'};fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({pass:report.pass,checks:results.length,failure,evidence:path.join(runDir,'summary.json')},null,2));process.exitCode=failure?1:0;
})();
