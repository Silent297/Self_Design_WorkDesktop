const fs=require('node:fs'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const {createNotes}=require('./notes.cjs');
const {resolveLink,imageInfo}=require('./note-links.cjs');
const {createDrafts}=require('./note-drafts.cjs');
const {object,check,fail,uuid,canonical}=require('../time/rules.cjs');
const hash=value=>createHash('sha256').update(value).digest('hex');
function createDesktopNotes({dialog,parent,privateDirectory,fault=()=>{}}){
 let connection=null,busy=false,dirty=false,disposed=false,draftPath=null;
 function connected(input){check(connection&&input.token===connection.token,'笔记目录授权已失效，请重新选择');return connection;}
 function record(filename,value){const temp=`${filename}.${randomUUID()}.tmp`;try{const fd=fs.openSync(temp,'wx');try{fs.writeFileSync(fd,JSON.stringify(value));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(temp,filename);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}}
 const methods={
  status(input){object(input,[]);return connection?{connected:true,token:connection.token,name:connection.name,root:connection.root,libraryId:connection.libraryId}:{connected:false};},
  async pick(input){
   object(input,[]);check(!dirty,'请先保存或放弃当前草稿');
   const selected=await dialog.showOpenDialog(parent,{title:'选择笔记文件夹',properties:['openDirectory']});
   if(selected.canceled||!selected.filePaths?.length)return {canceled:true};
   check(!disposed,'窗口已关闭');const root=path.resolve(selected.filePaths[0]),privateRoot=path.join(privateDirectory,'notes-snapshots',hash(root.toLowerCase()));
   fs.mkdirSync(privateRoot,{recursive:true});const notes=createNotes({root,privateRoot});
   const drafts=createDrafts({root,privateRoot,fault});
   connection={libraryId:hash(canonical(notes.roots.root)),token:randomUUID(),generation:randomUUID(),name:path.basename(root),root,privateRoot,notes,drafts};dirty=false;draftPath=null;
   return {canceled:false,...methods.status({})};
  },
  async projectPick(input){
   object(input,['token','folder']);
   const c=connected(input);
   const result=await dialog.showOpenDialog(parent,{title:'关联笔记库内的资料或代码子目录',defaultPath:c.root,
    properties:[input.folder?'openDirectory':'openFile']});
   if(result.canceled||!result.filePaths?.length)return null;
   check(!disposed&&connected(input)===c,'笔记库已变化');
   const rel=path.relative(c.root,result.filePaths[0]).split(path.sep).join('/');
   const kind=input.folder?'folder':/\.md$/i.test(rel)?'note':'file';
   c.notes.projectPath(rel,kind);
   return {kind,path:rel,libraryId:c.libraryId};
  },
  projectReveal(input){
   object(input,['token','link']);
   const c=connected(input),link=input.link;
   check(link.libraryId===c.libraryId,'请先连接关联资料所在的笔记库');
   const target=c.notes.projectPath(link.path,link.kind);
   require('electron').shell.showItemInFolder(target);
   return true;
  },
  createReport(input){
   object(input,['token','path','body']);
   const c=connected(input);
   check(typeof input.body==='string'&&input.body.trim()&&Buffer.byteLength(input.body)<=4*1024*1024,'报告不能为空或超过 4 MiB');
   const change=c.notes.prepare({entityType:'file',op:'create',path:input.path,baseHash:null,after:input.body});
   c.notes.preflight([change]);
   c.notes.replace(change,false,false,fault);
   return {path:change.path};
  },
  draft(input){object(input,['token','dirty']);connected(input);check(typeof input.dirty==='boolean','Invalid draft state');dirty=input.dirty;return {dirty};},
  release(input){object(input,['token']);connected(input);check(!dirty,'请先保存或放弃当前草稿');connection=null;return {released:true};},
  list(input){object(input,['token','path']);const {notes}=connected(input);return notes.list(input.path??'').sort((a,b)=>Number(b.directory)-Number(a.directory)||a.path.localeCompare(b.path,'zh-CN'));},
  read(input){object(input,['token','path']);return connected(input).notes.read(input.path);},
  inspect(input){
   object(input,['token','path','baseHash']);const {notes}=connected(input);check(/^sha256:[a-f0-9]{64}$/.test(input.baseHash),'基线哈希无效');
   try{const note=notes.read(input.path);return {state:note.sha256===input.baseHash?'unchanged':'modified',sha256:note.sha256};}
   catch(error){if(error.code==='NOT_FOUND')return {state:'missing'};throw error;}
  },
  checkpoints(input){object(input,['token']);return connected(input).drafts.list();},
  checkpoint(input){object(input,['token','path','baseHash','baseBody','body']);const {drafts}=connected(input);const result=drafts.write(input);draftPath=result.path;dirty=true;return {path:result.path,updatedAt:result.updatedAt};},
  recover(input){object(input,['token','path']);return connected(input).drafts.read(input.path);},
  dropDraft(input){object(input,['token','path']);const result=connected(input).drafts.drop(input.path);if(draftPath?.toLowerCase()===input.path.toLowerCase())draftPath=null;return result;},
  resolve(input){object(input,['token','from','target','kind']);return resolveLink(connected(input).notes,input.from,input.target,input.kind);},
  async resource(input){
   object(input,['token','from','target','kind']);const {notes}=connected(input),link=await resolveLink(notes,input.from,input.target,input.kind);
   check(link.type==='image'&&link.status==='found','图片不存在、重名或搜索不完整，请使用明确相对路径');
   const note=notes.resource(link.path),info=imageInfo(note.bytes,link.path);
   return {path:note.path,sha256:note.sha256,bytes:note.bytes.length,...info,dataUrl:`data:${info.mime};base64,${note.bytes.toString('base64')}`};
  },
  save(input){
   object(input,['token','path','baseHash','body','requestId']);const c=connected(input);uuid(input.requestId);
   check(typeof input.body==='string'&&Buffer.byteLength(input.body)<=4*1024*1024,'笔记不能超过 4 MiB');
   const requestHash=hash(canonical({path:input.path,baseHash:input.baseHash,body:input.body})),filename=path.join(c.privateRoot,`save-${input.requestId}.json`);
   let entry;
   if(fs.existsSync(filename)){
    entry=JSON.parse(fs.readFileSync(filename,'utf8'));check(entry.requestHash===requestHash,'保存意图已变化，请重新保存');
    const inspected=c.notes.inspect([entry.change])[0];
    if(inspected.state==='after')return {...c.notes.read(input.path),replayed:true};
    if(entry.status==='done'||inspected.state!=='before')fail('EXTERNAL_CHANGE','文件已发生后续修改，旧保存不能重放');
    c.notes.preflight([entry.change],true);
   }else{
    const current=c.notes.read(input.path);
    if(current.sha256!==input.baseHash)fail('EXTERNAL_CHANGE','文件已被外部修改，请保留草稿并重新读取');
    // CodeMirror normalizes line separators; preserve the original on-disk format.
    if(current.body.replace(/\r\n|\r/g,'\n')===input.body.replace(/\r\n|\r/g,'\n'))return current;
    entry={requestHash,status:'prepared',change:c.notes.prepare({entityType:'file',path:input.path,op:'update',baseHash:input.baseHash,after:input.body})};
    record(filename,entry);c.notes.preflight([entry.change]);
   }
   c.notes.replace(entry.change,false,false,fault);entry.status='done';record(filename,entry);
   return c.notes.read(input.path);
  },
  async search(input){
   object(input,['token','query']);const {notes}=connected(input);check(typeof input.query==='string'&&input.query.trim().length>0&&input.query.length<=200,'搜索词需为 1–200 个字符');
   const query=input.query.toLocaleLowerCase(),queue=[''],matches=[];let visited=0,bytes=0,skipped=0,truncated=false;
   while(queue.length){const directory=queue.shift();for(const entry of notes.list(directory)){
    if(++visited>3000||bytes>=32*1024*1024||matches.length>=100){truncated=true;break;}
    if(entry.directory){queue.push(entry.path);continue;}
    try{const note=notes.read(entry.path);const size=Buffer.byteLength(note.body);if(bytes+size>32*1024*1024){truncated=true;break;}bytes+=size;const index=note.body.toLocaleLowerCase().indexOf(query);
     if(index>=0||entry.path.toLocaleLowerCase().includes(query)){const before=index>=0?note.body.slice(0,index):'';matches.push({path:entry.path,line:index>=0?before.split(/\r\n|\r|\n/).length:null,excerpt:index>=0?note.body.slice(Math.max(0,index-30),index+100):'文件名匹配'});}
    }catch{skipped++;}
    if(visited%25===0)await new Promise(resolve=>setImmediate(resolve));
   }if(truncated)break;}
   return {matches,truncated,skipped,visited};
  },
 };
 const adapter=Object.freeze({
  get roots(){connected({token:connection?.token});return connection.notes.roots;},
  get token(){connected({token:connection?.token});return connection.token;},
  get generation(){connected({token:connection?.token});return connection.generation;},
  validateRoots(){connected({token:connection?.token});return connection.notes.validateRoots();},
  byteLength(input){connected({token:connection?.token});return connection.notes.byteLength(input);},
  read(input){connected({token:connection?.token});return connection.notes.read(input);},
  scope(input,grants){connected({token:connection?.token});return connection.notes.scope(input,grants);},
  prepare(input){connected({token:connection?.token});return connection.notes.prepare(input);},
  preview(change){connected({token:connection?.token});return connection.notes.preview(change);},
  preflight(changes,recovery,undo){connected({token:connection?.token});return connection.notes.preflight(changes,recovery,undo);},
  replace(change,targetBefore,recovery,fault){connected({token:connection?.token});return connection.notes.replace(change,targetBefore,recovery,fault);},
  inspect(changes){connected({token:connection?.token});return connection.notes.inspect(changes);},
  assertBase(change,undo){connected({token:connection?.token});return connection.notes.assertBase(change,undo);},
  list(input,grants){connected({token:connection?.token});return connection.notes.list(input,grants);},
});
return {adapter,get dirty(){return dirty;},get busy(){return busy;},discard(){if(connection&&draftPath)connection.drafts.drop(draftPath);dirty=false;},dispose(){disposed=true;connection=null;},async call(method,input){
  try{check(!disposed,'笔记服务已关闭');check(typeof method==='string'&&Object.hasOwn(methods,method),'Unsupported notes method');
   check(Buffer.byteLength(JSON.stringify(input)??'')<=16*1024*1024,'Notes payload too large');
   if(busy)fail('CONFLICT','笔记操作尚未结束，请稍后重试');busy=true;
   try{return {ok:true,data:await methods[method](input)};}finally{busy=false;}
  }catch(error){return {ok:false,error:{code:error.code||'NOTES_ERROR',message:['VALIDATION_ERROR','EXTERNAL_CHANGE','PATH_OUTSIDE_ROOT','PERMISSION_DENIED','NOT_FOUND','CONFLICT'].includes(error.code)?error.message:'笔记操作失败，请检查文件、目录授权或权限；草稿仍保留。'}};}
 }};
}
module.exports={createDesktopNotes};
