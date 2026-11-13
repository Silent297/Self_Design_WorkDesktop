// Local recovery copies only. This service never writes into the selected vault.
const fs=process.versions.electron?require('original-fs'):require('node:fs');
const path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const {relative}=require('./notes.cjs'),{check,fail}=require('../time/rules.cjs');
const hash=value=>createHash('sha256').update(value).digest('hex');
function directory(value){
 let cursor=path.parse(value).root;for(const part of value.slice(cursor.length).split(path.sep).filter(Boolean)){cursor=path.join(cursor,part);const s=fs.lstatSync(cursor);check(s.isDirectory()&&!s.isSymbolicLink(),'草稿目录不能是链接');}
 check(fs.realpathSync.native(value).toLowerCase()===value.toLowerCase(),'草稿目录路径无效');const s=fs.statSync(value);return `${s.dev}:${s.ino}`;
}
function createDrafts({root,privateRoot,fault=()=>{}}){
 const rootId=directory(root),privateId=directory(privateRoot),store=path.join(privateRoot,`drafts-${hash(rootId)}`);
 let storeId=null;
 function valid(){check(directory(root)===rootId&&directory(privateRoot)===privateId,'笔记库或草稿目录身份已改变');}
 function validStore(){const id=directory(store);check(storeId===null||storeId===id,'草稿子目录身份已改变');storeId=id;}
 function entries(){
  valid();if(!fs.existsSync(store)){check(storeId===null,'草稿子目录已被移走');return [];}validStore();const names=fs.readdirSync(store);check(names.length<=128,'草稿目录条目超过上限，请保留数据并检查');
  let scannedBytes=0;return names.filter(name=>/^[a-f0-9]{64}\.[0-9a-f-]{36}\.json$/.test(name)).map(name=>{
   const file=path.join(store,name),s=fs.lstatSync(file);check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size<=10*1024*1024,'草稿副本无效或过大');
   scannedBytes+=s.size;check(scannedBytes<=80*1024*1024,'草稿读取总量超过上限，副本已保留');
   const fd=fs.openSync(file,'r');let raw;try{const before=fs.fstatSync(fd);check(before.dev===s.dev&&before.ino===s.ino&&before.nlink===1&&before.size===s.size,'草稿读取身份已改变');raw=Buffer.alloc(s.size);let offset=0;while(offset<raw.length){const n=fs.readSync(fd,raw,offset,raw.length-offset,null);check(n>0,'草稿读取不完整');offset+=n;}const after=fs.fstatSync(fd);check(fs.readSync(fd,Buffer.alloc(1),0,1,null)===0&&after.size===before.size&&after.mtimeMs===before.mtimeMs&&after.ctimeMs===before.ctimeMs,'草稿读取期间发生变化');}finally{fs.closeSync(fd);}valid();validStore();
   const envelope=JSON.parse(raw),data=envelope.data;check(envelope.sha256===hash(JSON.stringify(data)),'草稿校验失败，原副本已保留');
   check(data?.rootId===rootId&&Number.isSafeInteger(data.seq)&&data.seq>0,'草稿身份或序号无效');const rel=relative(data.path);check(/\.md$/i.test(rel)&&name.startsWith(hash(rel.toLowerCase())+'.'),'草稿路径无效');
   if(!data.deleted)validate(data);return {file,size:raw.length,data};
  });
 }
 function validate(input){
  check(/\.md$/i.test(relative(input.path)),'草稿只支持 Markdown');check(/^sha256:[a-f0-9]{64}$/.test(input.baseHash),'草稿基线无效');
  for(const value of [input.body,input.baseBody])check(typeof value==='string'&&value.isWellFormed()&&!value.includes('\0')&&Buffer.byteLength(value)<=4*1024*1024,'草稿文字无效或超过 4 MiB');
 }
 function latest(all){const map=new Map();for(const item of all){const key=item.data.path.toLowerCase(),old=map.get(key);if(!old||old.data.seq<item.data.seq)map.set(key,item);else check(old.data.seq!==item.data.seq,'草稿序号冲突，副本已保留');}return [...map.values()];}
 function append(input,deleted=false){
  const rel=relative(input.path);if(!deleted)validate(input);const all=entries(),key=rel.toLowerCase(),old=all.filter(x=>x.data.path.toLowerCase()===key).sort((a,b)=>b.data.seq-a.data.seq);
  const data={...(deleted?{path:rel,deleted:true}:input),rootId,seq:(old[0]?.data.seq||0)+1,updatedAt:new Date().toISOString()};
  const bytes=Buffer.from(JSON.stringify({data,sha256:hash(JSON.stringify(data))}));check(bytes.length<=10*1024*1024,'草稿序列化超过上限');
  check(deleted||latest(all).filter(x=>!x.data.deleted&&x.data.path.toLowerCase()!==key).length<16,'最多保留 16 份笔记草稿');
  check(deleted||all.reduce((n,x)=>n+x.size,0)+bytes.length<=64*1024*1024,'草稿空间达到 64 MiB 上限；原副本已保留');
  if(!fs.existsSync(store))fs.mkdirSync(store);validStore();const file=path.join(store,`${hash(key)}.${randomUUID()}.json`),temp=file+'.tmp';
  try{const fd=fs.openSync(temp,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}valid();validStore();fault('draft-before-publish');fs.renameSync(temp,file);fault('draft-after-publish');}finally{if(fs.existsSync(temp)){valid();validStore();fs.unlinkSync(temp);}}
  // Publish deletion first, remove old copies, then remove the tombstone last.
  // An interrupted cleanup cannot expose an older draft as the latest copy.
  for(const item of deleted?old:old.slice(1)){const s=fs.lstatSync(item.file);check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'草稿清理路径无效');fs.unlinkSync(item.file);}
  if(deleted)fs.unlinkSync(file);
  return data;
 }
 return {
  list(){return latest(entries()).filter(x=>!x.data.deleted).map(({data})=>({path:data.path,updatedAt:data.updatedAt,bytes:Buffer.byteLength(data.body)}));},
  read(input){const rel=relative(input),entry=latest(entries()).find(x=>x.data.path.toLowerCase()===rel.toLowerCase());if(!entry||entry.data.deleted)fail('NOT_FOUND','没有可恢复的草稿');return entry.data;},
  write(input){return append({path:relative(input.path),baseHash:input.baseHash,baseBody:input.baseBody,body:input.body});},
  drop(input){const rel=relative(input);if(latest(entries()).some(x=>x.data.path.toLowerCase()===rel.toLowerCase()&&!x.data.deleted))append({path:rel},true);return {dropped:true};}
 };
}
module.exports={createDrafts};
