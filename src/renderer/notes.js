import {EditorView,basicSetup} from 'codemirror';
import {markdown} from '@codemirror/lang-markdown';
import {noteMarkdown} from './note-markdown.js';

export function mountNotes(body){
 body.classList.add('notes-body');
 body.innerHTML='<div class="notes-toolbar"><button data-note="pick">选择笔记文件夹</button><button data-note="disconnect" disabled>断开</button><button data-note="refresh" disabled>刷新文件树</button><span class="notes-root">尚未连接笔记库</span></div><p class="notes-status" role="status">请选择目录。手动保存：Ctrl+S；关闭模块会保留当前草稿。</p><div class="notes-work"><aside class="notes-sidebar"><form class="notes-search"><input aria-label="搜索笔记" placeholder="文件名或正文" maxlength="200" disabled><button type="submit" disabled>搜索</button><button type="button" data-note="clear-search" disabled>清除</button></form><div class="notes-tree" aria-label="笔记文件树"></div></aside><section class="notes-document"><div class="notes-document-bar"><span class="notes-path">未打开文件</span><button data-note="save" disabled>保存</button><button data-note="reload" disabled>重新读取</button><select aria-label="笔记显示方式"><option value="source">编辑</option><option value="split">编辑与预览</option><option value="preview">预览</option></select></div><div class="notes-surfaces" data-mode="source"><div class="notes-editor" aria-label="Markdown 源码编辑器"></div><article class="notes-preview" aria-label="Markdown 预览"></article></div></section></div>';
 const node=selector=>body.querySelector(selector),status=node('.notes-status'),tree=node('.notes-tree'),preview=node('.notes-preview');
 let connection=null,current=null,savedText='',busy=false,loading=false,request=null,previewTimer=null,disposed=false;
 const md=noteMarkdown();let generation=0,apiQueue=Promise.resolve();
 const normalized=text=>text.replace(/\r\n|\r/g,'\n');
 const dirty=()=>Boolean(current&&view.state.doc.toString()!==savedText);
 const report=message=>{status.textContent=message;};
 const api=(method,input)=>{const pending=apiQueue.catch(()=>{}).then(async()=>{const r=await window.workbench.notes(method,input);if(!r.ok){const e=Error(`${r.error.message} (${r.error.code})`);e.code=r.error.code;throw e;}return r.data;});apiQueue=pending;return pending;};
 function updateControls(){
  for(const button of body.querySelectorAll('button'))button.disabled=busy||(!connection&&button.dataset.note!=='pick');
  node('[data-note="save"]').disabled=busy||!dirty();node('[data-note="reload"]').disabled=busy||!current;
  node('.notes-search input').disabled=busy||!connection;view.dom.inert=busy||!current;tree.inert=busy;
  node('.notes-path').textContent=current?`${current.path}${dirty()?' · 未保存':''}`:'未打开文件';
 }
 async function markDraft(){if(connection)await api('draft',{token:connection.token,dirty:dirty()});}
 function renderPreview(){clearTimeout(previewTimer);const version=++generation;preview.innerHTML=md.render(view.state.doc.toString());if(current&&node('.notes-surfaces').dataset.mode!=='source')hydrateImages(version,connection.token,current.path);}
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
  if(!fragment)return;const heading=[...preview.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(n=>n.textContent.trim()===fragment||n.textContent.trim().toLowerCase().replace(/\s+/g,'-')===fragment.toLowerCase());
  if(!heading){report('已打开文件，但未找到标题：'+fragment);return;}
  preview.scrollTop+=heading.getBoundingClientRect().top-preview.getBoundingClientRect().top;heading.classList.add('note-heading-target');
 }
 function guardModal(dialog){dialog.addEventListener('keydown',event=>{if(event.key==='Escape')event.stopPropagation();});return dialog;}
 async function chooseLink(result){
  const dialog=guardModal(document.createElement('dialog'));dialog.className='notes-link-dialog';const title=document.createElement('p');title.textContent=result.truncated?'搜索达到上限；请选择明确目标，其他结果可能未列出。':'找到多个同名文件，请选择目标：';dialog.append(title);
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
   if(await open(path)){if(result.fragment){node('[aria-label="笔记显示方式"]').value='preview';node('.notes-surfaces').dataset.mode='preview';renderPreview();locateHeading(result.fragment);}}
  }catch(e){report(e.message);}
 }
 preview.addEventListener('click',event=>{const link=event.target.closest('.note-link[data-note-target]');if(link){event.preventDefault();followLink(link);}});
 preview.addEventListener('keydown',event=>{const link=event.target.closest('.note-link[data-note-target]');if(link&&(event.key==='Enter'||event.key===' ')){event.preventDefault();followLink(link);}});
 const extensions=[basicSetup,markdown(),EditorView.updateListener.of(update=>{
  if(!update.docChanged||loading)return;generation++;request=null;updateControls();report(dirty()?'有未保存的修改；Ctrl+S 保存。':'内容未变化。');
  clearTimeout(previewTimer);previewTimer=setTimeout(renderPreview,150);markDraft().catch(e=>report(e.message));
 })];
 const view=new EditorView({doc:'',extensions,parent:node('.notes-editor')});
 function install(note){loading=true;current=note;savedText=normalized(note.body);request=null;view.setState(view.state.constructor.create({doc:savedText,extensions}));loading=false;renderPreview();updateControls();}
 async function run(fn){if(busy)return;busy=true;updateControls();try{return await fn();}finally{busy=false;updateControls();}}
 async function save(){
  if(!current||busy)return false;if(!dirty())return true;
  const bodyText=view.state.doc.toString(),signature=JSON.stringify([current.path,current.sha256,bodyText]);
  if(request?.signature!==signature)request={id:crypto.randomUUID(),signature};
  try{await run(async()=>{report('正在保存…');const note=await api('save',{token:connection.token,path:current.path,baseHash:current.sha256,body:bodyText,requestId:request.id});current=note;savedText=normalized(note.body);await markDraft();report('已保存到原 Markdown 文件。');});return true;}
  catch(e){report(`${e.message}；草稿保留，可复制后重新读取。`);return false;}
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
    else{install({...current,body:savedText});try{await markDraft();}catch(e){report(e.message);dialog.close();return;}}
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
   if(action==='reload'){await open(current.path,true);return;}
   if(action==='pick'){
    if(!await mayLeave())return;await run(async()=>{const c=await api('pick',{});if(c.canceled)return;connection=c;current=null;savedText='';loading=true;view.dispatch({changes:{from:0,to:view.state.doc.length,insert:''}});loading=false;renderPreview();node('.notes-root').textContent=c.name;node('.notes-root').title=c.root;node('.notes-search input').value='';await list();report('目录已连接。支持库内链接和本地 PNG/JPEG；Ctrl+S 保存。');document.querySelector('.module-entry[data-id="notes"] small').textContent=c.name;});
   }else if(action==='disconnect'){
    if(!await mayLeave())return;await run(async()=>{await api('release',{token:connection.token});connection=null;current=null;savedText='';loading=true;view.dispatch({changes:{from:0,to:view.state.doc.length,insert:''}});loading=false;renderPreview();tree.replaceChildren();node('.notes-root').textContent='尚未连接笔记库';document.querySelector('.module-entry[data-id="notes"] small').textContent='尚未连接笔记库';report('笔记库已断开，原文件未删除。');});
   }else if(action==='refresh'||action==='clear-search'){await run(async()=>{node('.notes-search input').value='';await list();report('文件树已刷新；当前草稿未被重新读取。');});}
  }catch(e){report(e.message);}
 });
 node('.notes-search').onsubmit=async event=>{event.preventDefault();if(busy||!connection)return;try{await run(async()=>{
  const result=await api('search',{token:connection.token,query:node('.notes-search input').value});tree.replaceChildren();
  for(const item of result.matches){const button=document.createElement('button');button.type='button';button.dataset.path=item.path;button.textContent=`${item.path}${item.line?' : '+item.line:''} — ${item.excerpt}`;button.onclick=()=>open(item.path);tree.append(button);}
  report(`${result.matches.length} 条结果${result.truncated?'；达到搜索上限，结果未完整':''}${result.skipped?'；跳过 '+result.skipped+' 个不可读文件':''}。`);
 });}catch(e){report(e.message);}};
 node('[aria-label="笔记显示方式"]').onchange=event=>{node('.notes-surfaces').dataset.mode=event.target.value;renderPreview();view.requestMeasure();};
 const keyboard=event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'&&body.getClientRects().length){event.preventDefault();save();}};
 document.addEventListener('keydown',keyboard);
 const resize=new ResizeObserver(()=>view.requestMeasure());resize.observe(body);
 window.addEventListener('beforeunload',event=>{
  if(dirty()||busy){report('请先保存或放弃草稿，并等待笔记操作结束后刷新。');event.preventDefault();event.returnValue=false;return;}
  disposed=true;clearTimeout(previewTimer);resize.disconnect();document.removeEventListener('keydown',keyboard);view.destroy();
 });
 updateControls();return {get dirty(){return dirty();},get disposed(){return disposed;}};
}
