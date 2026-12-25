import {EditorView,basicSetup} from 'codemirror';
import {Compartment} from '@codemirror/state';
import {markdown,markdownLanguage} from '@codemirror/lang-markdown';
import {HighlightStyle,syntaxHighlighting} from '@codemirror/language';
import {tags} from '@lezer/highlight';
import {noteMarkdown} from './note-markdown.js';
import {inlineMarkdown,noteWikiSyntax} from './note-inline-markdown.js';

const viewModeKey='workbench.notes.viewMode';
const usesSeparatePreview=mode=>mode==='split'||mode==='preview';
// Syntax colours reference tokens, so the editor follows the light/dark theme without reconfiguring it.
const highlight=HighlightStyle.define([
 {tag:tags.meta,color:'var(--cm-meta)'},
 {tag:tags.link,textDecoration:'underline'},
 {tag:tags.heading,fontWeight:'700'},
 {tag:tags.heading1,fontSize:'1.5em',fontWeight:'700'},
 {tag:tags.heading2,fontSize:'1.3em',fontWeight:'700'},
 {tag:tags.heading3,fontSize:'1.15em',fontWeight:'700'},
 {tag:[tags.heading4,tags.heading5,tags.heading6],fontWeight:'700'},
 {tag:tags.emphasis,fontStyle:'italic'},
 {tag:tags.strong,fontWeight:'700'},
 {tag:tags.strikethrough,textDecoration:'line-through'},
 {tag:tags.monospace,fontFamily:'var(--font-mono)'},
 {tag:tags.url,color:'var(--cm-url)'},
 {tag:tags.keyword,color:'var(--cm-keyword)'},
 {tag:[tags.string,tags.number,tags.literal],color:'var(--cm-string)'},
 {tag:tags.comment,color:'var(--cm-comment)'},
 {tag:tags.variableName,color:'var(--cm-variable)'},
 {tag:tags.typeName,color:'var(--cm-type)'},
]);

export function mountNotes(body){
 body.classList.add('notes-body');
 body.innerHTML=`<div class="notes-toolbar"><button class="ghost" data-note="pick">选择笔记文件夹</button><button class="ghost" data-note="disconnect" disabled>断开</button><button class="ghost" data-note="refresh" disabled>刷新文件树</button><span class="notes-root">尚未连接笔记库</span></div>
 <p class="notes-status" role="status">请选择目录。手动保存：Ctrl+S；关闭模块会保留当前草稿。</p>
 <div class="notes-work">
  <aside class="notes-sidebar"><form class="notes-search"><input aria-label="搜索笔记" placeholder="文件名或正文" maxlength="200" disabled><button type="submit" disabled>搜索</button><button type="button" data-note="clear-search" disabled>清除</button></form><div class="notes-tree" aria-label="笔记文件树"></div></aside>
  <section class="notes-document">
   <div class="notes-document-bar">
    <span class="notes-path">未打开文件</span><button class="ghost" data-note="projects" disabled>关联项目</button><button class="primary" data-note="save" disabled>保存</button><button class="ghost" data-note="reload" disabled>重新读取</button>
    <div class="notes-view-modes" role="group" aria-label="笔记显示方式">
     <button type="button" data-note-mode="source" aria-pressed="true" title="编辑 Markdown 源码">源码</button>
     <button type="button" data-note-mode="inline" aria-pressed="false" title="同栏显示格式，光标移动到该行时可编辑 Markdown 标记">单栏编辑</button>
     <button type="button" data-note-mode="split" aria-pressed="false" title="边编辑边看渲染效果">即时预览</button>
     <button type="button" data-note-mode="preview" aria-pressed="false" title="阅读渲染后的笔记">阅读</button>
    </div>
   </div>
   <div class="notes-surfaces" data-mode="source"><div class="notes-editor" aria-label="Markdown 编辑器"></div><article class="notes-preview" aria-label="Markdown 预览" tabindex="0"></article></div>
  </section>
 </div>`;
 const node=selector=>body.querySelector(selector),status=node('.notes-status'),tree=node('.notes-tree'),preview=node('.notes-preview');
 const surfaces=node('.notes-surfaces'),modeGroup=node('.notes-view-modes'),modeButtons=[...modeGroup.querySelectorAll('button')];
 const notices=document.createElement('div');notices.className='notes-notices';notices.innerHTML='<p class="notes-external" role="status"></p><p class="notes-recovery" role="status"></p><div><button data-note="check">检查外部变更</button><button data-note="recover">恢复草稿…</button></div>';status.after(notices);
 let connection=null,current=null,savedText='',busy=false,loading=false,request=null,previewTimer=null,disposed=false;
 let checkpointTimer=null,checkpointSignature=null,checking=false;
 const md=noteMarkdown();let generation=0,apiQueue=Promise.resolve();
 const normalized=text=>text.replace(/\r\n|\r/g,'\n');
 const dirty=()=>Boolean(current&&view.state.doc.toString()!==savedText);
 const report=message=>{status.textContent=message;};
 const api=(method,input)=>{const pending=apiQueue.catch(()=>{}).then(async()=>{const r=await window.workbench.notes(method,input);if(!r.ok){const e=Error(`${r.error.message} (${r.error.code})`);e.code=r.error.code;throw e;}return r.data;});apiQueue=pending;return pending;};
 function updateControls(){
  for(const button of body.querySelectorAll('button'))button.disabled=busy||(!connection&&button.dataset.note!=='pick');
  for(const button of modeButtons)button.disabled=busy||!current;
  node('[data-note="projects"]').disabled=busy||!current;
  node('[data-note="save"]').disabled=busy||!dirty();node('[data-note="reload"]').disabled=busy||!current;
  node('[data-note="pick"]').classList.toggle('primary',!connection);
  node('.notes-search input').disabled=busy||!connection;view.dom.inert=busy||!current;tree.inert=busy;
  node('.notes-path').textContent=current?`${current.path}${dirty()?' · 未保存':''}`:'未打开文件';
  for(const button of tree.querySelectorAll('button[data-path]'))button.setAttribute('aria-current',String(Boolean(current)&&button.dataset.path===current.path));
 }
 async function markDraft(){if(connection)await api('draft',{token:connection.token,dirty:dirty()});}
 async function refreshRecoveries(){if(!connection)return[];const rows=await api('checkpoints',{token:connection.token});const recoveryCount=rows.length;node('.notes-recovery').textContent=recoveryCount?`有 ${recoveryCount} 份本地草稿可恢复；原笔记不会自动覆盖。`:'';return rows;}
 async function checkpoint(){
  clearTimeout(checkpointTimer);if(!connection||!current||!dirty())return;
  const input={token:connection.token,path:current.path,baseHash:current.sha256,baseBody:savedText,body:view.state.doc.toString()},signature=JSON.stringify(input);
  if(signature===checkpointSignature)return;
  try{await api('checkpoint',input);if(connection?.token===input.token&&current?.path===input.path&&current.sha256===input.baseHash&&view.state.doc.toString()===input.body){checkpointSignature=signature;node('.notes-recovery').textContent='本地草稿已暂存；原笔记尚未保存。';}}
  catch(e){if(connection?.token===input.token&&current?.path===input.path)node('.notes-recovery').textContent='草稿暂存失败，请保留编辑内容：'+e.message;}
 }
 async function dropCheckpoint(){clearTimeout(checkpointTimer);if(connection&&current)await api('dropDraft',{token:connection.token,path:current.path});checkpointSignature=null;}
 async function inspectExternal(){
  if(disposed||checking||busy||!connection||!current||document.querySelector('dialog[open]'))return;
  checking=true;const token=connection.token,path=current.path,baseHash=current.sha256;
  try{const result=await api('inspect',{token,path,baseHash});if(connection?.token!==token||current?.path!==path||current.sha256!==baseHash)return;
   const messages={unchanged:'',modified:'原文件已被外部修改。编辑内容保留；可点“重新读取”查看最新内容，保存会检查冲突。',missing:'原文件已移动或删除。编辑内容保留；不会自动重建，请刷新文件树并选择新路径。'};
   node('.notes-external').textContent=messages[result.state];
  }catch(e){if(connection?.token===token&&current?.path===path){node('.notes-external').textContent='无法检查原文件；编辑内容保留：'+e.message;}}finally{checking=false;}
 }
 async function recoverDrafts(){
  if(!connection||busy||!await mayLeave())return;
  try{const rows=await run(()=>api('checkpoints',{token:connection.token}));if(!rows.length){await refreshRecoveries();report('没有可恢复的本地草稿。');return;}
   const selected=await chooseLink({candidates:rows.map(x=>x.path),truncated:false,message:'选择需要恢复或删除的本地草稿：'});if(!selected)return;
   const draft=await run(()=>api('recover',{token:connection.token,path:selected}));
   const dialog=guardModal(document.createElement('dialog'));dialog.className='notes-recover-dialog';const label=document.createElement('p');label.textContent=`${draft.path} · ${draft.updatedAt}。恢复仅填入编辑器，保存仍检查原基线。`;dialog.append(label);
   const choice=await new Promise(resolve=>{dialog.onclose=()=>{dialog.remove();resolve('cancel');};for(const [id,text]of [['cancel','取消'],['restore','恢复到编辑器'],['drop','删除这份恢复草稿']]){const b=document.createElement('button');b.dataset.recovery=id;b.textContent=text;b.onclick=()=>{resolve(id);dialog.close();};dialog.append(b);}document.body.append(dialog);dialog.showModal();});
   if(choice==='drop'){await run(()=>api('dropDraft',{token:connection.token,path:selected}));await refreshRecoveries();return;}
   if(choice!=='restore')return;
   await run(async()=>{let note;try{note=await api('read',{token:connection.token,path:draft.path});}catch(e){if(e.code!=='NOT_FOUND')throw e;note={path:draft.path,encoding:'恢复副本',newline:'未知'};}
    if(surfaces.dataset.mode==='preview')setViewMode('source');
    install({...note,sha256:draft.baseHash,body:draft.baseBody});loading=true;view.dispatch({changes:{from:0,to:view.state.doc.length,insert:draft.body}});loading=false;renderPreview();updateControls();await markDraft();report('已恢复到编辑器；原文件未写入。');});await checkpoint();await inspectExternal();
  }catch(e){node('.notes-recovery').textContent='恢复失败，副本保留：'+e.message;}
 }
 function renderPreview(){
  clearTimeout(previewTimer);
  previewTimer=null;
  const version=++generation;
  if(!current||!usesSeparatePreview(surfaces.dataset.mode)){preview.replaceChildren();return;}
  const scrollTop=preview.scrollTop;
  preview.innerHTML=md.render(view.state.doc.toString());
  preview.scrollTop=scrollTop;
  void hydrateImages(version,connection.token,current.path);
 }
 function setViewMode(mode){
  const previous=surfaces.dataset.mode;
  if(previous===mode||!modeButtons.some(button=>button.dataset.noteMode===mode))return;
  surfaces.dataset.mode=mode;
  for(const button of modeButtons)button.setAttribute('aria-pressed',String(button.dataset.noteMode===mode));
  if(previous==='inline'||mode==='inline')view.dispatch({effects:inlineMode.reconfigure(mode==='inline'?inlineExtensions:[])});
  if(usesSeparatePreview(previous)!==usesSeparatePreview(mode)||previewTimer!==null)renderPreview();
  if(mode!=='preview')view.requestMeasure();
 }
 async function hydrateImages(version,token,from){
  let count=0,total=0;
  const valid=()=>version===generation&&connection?.token===token&&current?.path===from;
  for(const element of preview.querySelectorAll('.note-resource[data-note-target]')){
   if(!valid())return;
   if(++count>20||total>=16*1024*1024){element.textContent='图片超过本次预览上限（20 张 / 16 MiB）';continue;}
   try{
    const result=await api('resource',{token,from,target:element.dataset.noteTarget,kind:element.dataset.noteKind});if(!valid())return;
    if(total+result.bytes>16*1024*1024){element.textContent='图片超过本次预览总大小上限';continue;}
    total+=result.bytes;const img=document.createElement('img');img.alt=result.path;img.title=result.path;img.loading='lazy';
    if(!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(result.dataUrl))throw Error('图片格式无效');
    img.onerror=()=>{element.textContent='图片解码失败：'+result.path;};img.src=result.dataUrl;element.replaceChildren(img);
   }catch(e){if(valid())element.textContent='图片未加载：'+e.message;}
  }
 }
 function locateHeading(fragment){
  if(!fragment)return;
  const matches=value=>value.trim()===fragment||value.trim().toLowerCase().replace(/\s+/g,'-')===fragment.toLowerCase();
  if(surfaces.dataset.mode==='inline'){
   const {doc}=view.state,tokens=md.parse(doc.toString(),{});
   const heading=tokens.find((token,index)=>token.type==='heading_open'&&matches((tokens[index+1].children||[]).map(child=>child.meta?.label??child.content).join('')));
   if(!heading){report('已打开文件，但未找到标题：'+fragment);return;}
   const anchor=doc.line(heading.map[0]+1).from;
   view.dispatch({selection:{anchor},effects:EditorView.scrollIntoView(anchor,{y:'start'})});view.focus();return;
  }
  const heading=[...preview.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(n=>matches(n.textContent));
  if(!heading){report('已打开文件，但未找到标题：'+fragment);return;}
  preview.querySelector('.note-heading-target')?.classList.remove('note-heading-target');
  preview.scrollTop+=heading.getBoundingClientRect().top-preview.getBoundingClientRect().top;heading.classList.add('note-heading-target');
 }
 function guardModal(dialog){dialog.addEventListener('keydown',event=>{if(event.key==='Escape')event.stopPropagation();});return dialog;}
 async function chooseLink(result){
  const dialog=guardModal(document.createElement('dialog'));dialog.className='notes-link-dialog';const title=document.createElement('p');title.textContent=result.message||(result.truncated?'搜索达到上限；请选择明确目标，其他结果可能未列出。':'找到多个同名文件，请选择目标：');dialog.append(title);
  return new Promise(resolve=>{dialog.addEventListener('close',()=>{dialog.remove();resolve(null);},{once:true});for(const path of result.candidates){const b=document.createElement('button');b.textContent=path;b.dataset.candidate=path;b.onclick=()=>{resolve(path);dialog.close();};dialog.append(b);}const cancel=document.createElement('button');cancel.textContent='取消';cancel.onclick=()=>dialog.close();dialog.append(cancel);document.body.append(dialog);dialog.showModal();});
 }
 async function followLink(element){
  if(busy||!current)return;const from=current.path,token=connection.token;
  try{
   const result=await run(()=>api('resolve',{token,from,target:element.dataset.noteTarget,kind:element.dataset.noteKind}));
   if(result.status==='missing'){report('链接目标不存在：'+element.dataset.noteTarget);return;}
   let path=result.path;if(result.status!=='found')path=await chooseLink(result);if(!path)return;
   if(result.type==='image'){
    const target=from.split('/').slice(0,-1).map(()=>'..').concat(path).join('/'),image=await run(()=>api('resource',{token,from,target,kind:'markdown'})),dialog=guardModal(document.createElement('dialog'));dialog.className='notes-image-dialog';const title=document.createElement('p');title.textContent=image.path;const img=document.createElement('img');img.alt=image.path;img.src=image.dataUrl;const close=document.createElement('button');close.textContent='关闭';close.onclick=()=>dialog.close();dialog.append(title,img,close);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();return;
   }
   if(await open(path))locateHeading(result.fragment);
  }catch(e){report(e.message);}
 }
 preview.addEventListener('click',event=>{const link=event.target.closest('.note-link[data-note-target]');if(link){event.preventDefault();followLink(link);}});
 preview.addEventListener('keydown',event=>{const link=event.target.closest('.note-link[data-note-target]');if(link&&(event.key==='Enter'||event.key===' ')){event.preventDefault();followLink(link);}});
 const inlineMode=new Compartment(),inlineExtensions=inlineMarkdown(followLink);
 const extensions=[basicSetup,markdown({base:markdownLanguage,extensions:noteWikiSyntax}),syntaxHighlighting(highlight),EditorView.updateListener.of(update=>{
  if(!update.docChanged||loading)return;generation++;request=null;updateControls();report(dirty()?'有未保存的修改；Ctrl+S 保存。':'内容未变化。');
  if(usesSeparatePreview(surfaces.dataset.mode)){clearTimeout(previewTimer);previewTimer=setTimeout(renderPreview,150);}
  markDraft().catch(e=>report(e.message));
  clearTimeout(checkpointTimer);if(dirty()){node('.notes-recovery').textContent='正在等待本地草稿暂存…';checkpointTimer=setTimeout(checkpoint,500);}else dropCheckpoint().catch(e=>{node('.notes-recovery').textContent='草稿清理失败：'+e.message;});
 })];
 const editorExtensions=()=>[extensions,inlineMode.of(surfaces.dataset.mode==='inline'?inlineExtensions:[])];
 const view=new EditorView({doc:'',extensions:editorExtensions(),parent:node('.notes-editor')});
 function install(note){clearTimeout(checkpointTimer);checkpointSignature=null;node('.notes-external').textContent='';node('.notes-recovery').textContent='';loading=true;current=note;savedText=normalized(note.body);request=null;view.setState(view.state.constructor.create({doc:savedText,extensions:editorExtensions()}));loading=false;preview.scrollTop=0;renderPreview();updateControls();}
 async function run(fn){if(busy)return;busy=true;updateControls();try{return await fn();}finally{busy=false;updateControls();}}
 async function save(){
  if(!current||busy)return false;if(!dirty())return true;
  const bodyText=view.state.doc.toString(),signature=JSON.stringify([current.path,current.sha256,bodyText]);
  if(request?.signature!==signature)request={id:crypto.randomUUID(),signature};
  clearTimeout(checkpointTimer);
  try{await run(async()=>{report('正在保存…');const note=await api('save',{token:connection.token,path:current.path,baseHash:current.sha256,body:bodyText,requestId:request.id});current=note;savedText=normalized(note.body);await markDraft();node('.notes-external').textContent='';try{await dropCheckpoint();await refreshRecoveries();}catch(e){node('.notes-recovery').textContent='原笔记已保存；恢复副本清理失败，副本保留：'+e.message;}report('已保存到原 Markdown 文件。');});return true;}
  catch(e){await checkpoint();report(`${e.message}；草稿保留，可复制后重新读取。`);return false;}
 }
 async function mayLeave(){
  if(!dirty())return true;
  const dialog=guardModal(document.createElement('dialog'));dialog.className='notes-leave-dialog';
  dialog.innerHTML='<p>笔记有未保存的修改。</p><div><button data-choice="cancel">取消</button><button data-choice="discard">放弃草稿</button><button data-choice="save">保存并继续</button></div>';document.body.append(dialog);dialog.showModal();
  return new Promise(resolve=>{
   dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
   dialog.addEventListener('close',()=>{dialog.remove();resolve(false);},{once:true});
   dialog.onclick=async event=>{const choice=event.target.closest('[data-choice]')?.dataset.choice;if(!choice)return;
    if(choice==='cancel'){dialog.close();return;}
    if(choice==='save'){for(const b of dialog.querySelectorAll('button'))b.disabled=true;if(!await save()){dialog.close();return;}}
    else{try{await dropCheckpoint();install({...current,body:savedText});await markDraft();await refreshRecoveries();}catch(e){report(e.message);dialog.close();return;}}
    resolve(true);dialog.close();
   };
  });
 }
 async function list(path='',parent=tree){
  const rows=await api('list',{token:connection.token,path});parent.replaceChildren();
  for(const entry of rows){
   if(entry.directory){const details=document.createElement('details'),summary=document.createElement('summary'),children=document.createElement('div');summary.textContent=entry.path.split('/').at(-1);details.append(summary,children);let loaded=false;
    details.ontoggle=()=>{if(details.open&&!loaded&&!busy){loaded=true;run(()=>list(entry.path,children)).catch(e=>{loaded=false;children.textContent=e.message;});}};parent.append(details);
   }else{const button=document.createElement('button');button.type='button';button.dataset.path=entry.path;button.textContent=entry.path.split('/').at(-1);button.title=entry.path;button.onclick=()=>open(entry.path);parent.append(button);}
  }
  if(!rows.length)parent.textContent='没有可用的 Markdown 文件';
 }
 async function open(path,force=false){
  if(busy)return false;if(!force&&current?.path===path)return true;if(!await mayLeave())return false;
  try{await run(async()=>{const note=await api('read',{token:connection.token,path});install(note);await markDraft();report(`${note.path} · ${note.encoding}/${note.newline} · 手动保存`);});return true;}
  catch(e){report(e.message);return false;}
 }
 body.addEventListener('click',async event=>{
  const action=event.target.closest('[data-note]')?.dataset.note;if(!action||busy)return;
  try{
   if(action==='save'){await save();return;}
   if(action==='check'){await inspectExternal();return;}
   if(action==='recover'){await recoverDrafts();return;}
   if(action==='reload'){await open(current.path,true);return;}
   if(action==='pick'){
    if(!await mayLeave())return;await run(async()=>{const c=await api('pick',{});if(c.canceled)return;connection=c;current=null;savedText='';loading=true;view.dispatch({changes:{from:0,to:view.state.doc.length,insert:''}});loading=false;renderPreview();node('.notes-external').textContent='';node('.notes-root').textContent=c.name;node('.notes-root').title=c.root;node('.notes-search input').value='';await list();await refreshRecoveries();report('目录已连接。支持库内链接和本地 PNG/JPEG；Ctrl+S 保存。');document.querySelector('.module-entry[data-id="notes"] small').textContent=c.name;});
   }else if(action==='disconnect'){
    if(!await mayLeave())return;await run(async()=>{await api('release',{token:connection.token});connection=null;current=null;savedText='';clearTimeout(checkpointTimer);loading=true;view.dispatch({changes:{from:0,to:view.state.doc.length,insert:''}});loading=false;renderPreview();tree.replaceChildren();node('.notes-external').textContent='';node('.notes-recovery').textContent='';node('.notes-root').textContent='尚未连接笔记库';document.querySelector('.module-entry[data-id="notes"] small').textContent='尚未连接笔记库';report('笔记库已断开，原文件未删除。');});
   }else if(action==='refresh'||action==='clear-search'){await run(async()=>{node('.notes-search input').value='';await list();report('文件树已刷新；当前草稿未被重新读取。');});}
  }catch(e){report(e.message);}
 });
 node('.notes-search').onsubmit=async event=>{event.preventDefault();if(busy||!connection)return;try{await run(async()=>{
  const result=await api('search',{token:connection.token,query:node('.notes-search input').value});tree.replaceChildren();
  for(const item of result.matches){const button=document.createElement('button');button.type='button';button.dataset.path=item.path;button.textContent=`${item.path}${item.line?' : '+item.line:''} — ${item.excerpt}`;button.onclick=()=>open(item.path);tree.append(button);}
  report(`${result.matches.length} 条结果${result.truncated?'；达到搜索上限，结果未完整':''}${result.skipped?'；跳过 '+result.skipped+' 个不可读文件':''}。`);
 });}catch(e){report(e.message);}};
 modeGroup.addEventListener('click',event=>{
  const button=event.target.closest('[data-note-mode]');
  if(!button||button.disabled)return;
  setViewMode(button.dataset.noteMode);
  try{localStorage.setItem(viewModeKey,button.dataset.noteMode);}catch{/* The mode still works in the current window. */}
 });
async function refreshFromApprovedOperation(){
 if(disposed||busy||!connection||document.querySelector('dialog[open]'))return;
 const token=connection.token,path=current?.path??null;
 try{await run(async()=>{
  await list();
  if(connection?.token!==token||(path&&current?.path!==path))return;
  let checkpoints=[],checkpointUnknown=false;try{checkpoints=await api('checkpoints',{token});}catch{checkpointUnknown=true;}
  if(checkpointUnknown){await inspectExternal();node('.notes-external').textContent='无法确认草稿状态，未自动重载；编辑内容保留，请手动检查/恢复。';return;}
  const hasDraft=!!path&&checkpoints.some(item=>item.path===path);
  if(!current||dirty()||hasDraft){
   await inspectExternal();const rows=await refreshRecoveries();
   // The approved operation may create its safety draft while this refresh runs; the notice must match the recovery list.
   if(hasDraft||rows.some(item=>item.path===path))node('.notes-external').textContent='批准操作后仍有本地草稿/未保存内容；编辑内容保留，先恢复或放弃草稿再重新读取。';
   return;
  }
  try{const note=await api('read',{token,path:current.path});if(connection?.token!==token||current?.path!==path)return;install(note);await refreshRecoveries();report('笔记文件已由批准操作更新，已重新读取。');}
  catch(e){node('.notes-external').textContent='批准操作后无法重新读取当前文件；编辑内容保留：'+e.message;}
 });}catch(e){node('.notes-external').textContent='批准操作后刷新失败；当前内容保留：'+e.message;}
}
const notesChanged=()=>{void refreshFromApprovedOperation();};
const offNotesChanged=window.workbench?.onNotesChanged?.(notesChanged);
 const keyboard=event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'&&body.getClientRects().length){event.preventDefault();save();}};
 document.addEventListener('keydown',keyboard);
 const resize=new ResizeObserver(()=>view.requestMeasure());resize.observe(body);
 const poll=setInterval(inspectExternal,2000),focus=()=>inspectExternal();window.addEventListener('focus',focus);
 window.addEventListener('beforeunload',event=>{
  if(dirty()||busy){report('请先保存或放弃草稿，并等待笔记操作结束后刷新。');event.preventDefault();event.returnValue=false;return;}
  disposed=true;clearInterval(poll);clearTimeout(checkpointTimer);clearTimeout(previewTimer);window.removeEventListener('focus',focus);offNotesChanged?.();resize.disconnect();document.removeEventListener('keydown',keyboard);view.destroy();
 });
 try{setViewMode(localStorage.getItem(viewModeKey));}catch{/* Use the initial source view when storage is unavailable. */}
 updateControls();
 return {
  get dirty(){return dirty();},get disposed(){return disposed;},
  currentLink(){
   return current&&connection ? {kind:'note',libraryId:connection.libraryId,path:current.path} : null;
  },
  async projectAction(method,input={}){
   if (!connection) throw Error('请先在笔记面板选择笔记文件夹。');
   if (busy) throw Error('请等待当前笔记操作完成。');
   const c=connection;
   if (method==='open') {
    if (input.libraryId!==c.libraryId) throw Error('请先连接此笔记原来所在的库。');
    return open(input.path);
   }
   if (method==='checklist') {
    if (!current||dirty()) throw Error('请先打开并保存要转换的笔记。');
    const note=await api('read',{token:c.token,path:current.path});
    if (dirty()||c!==connection||note.path!==current?.path||note.sha256!==current.sha256) throw Error('笔记已变化，请先重新读取。');
    return note.body;
   }
   const result=await api(method,{token:c.token,...input});
   if (method==='createReport' && c===connection) {
    try { await list(); } catch { report('已新建报告，请刷新文件树。'); }
   }
   return result;
  }
 };
}
