// Explicitly invoked, bounded real-note sampling. Private paths/copies stay under ignored _work.
const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const {createNotes,relative,digest}=require('../../src/main/files/notes.cjs');
const {resolveLink}=require('../../src/main/files/note-links.cjs');
const root=path.resolve(__dirname,'../..');
function rawNote(notes,vault,name){
 const note=notes.read(name),file=path.join(vault,...note.path.split('/')),stat=fs.lstatSync(file);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>64*1024)throw Error('Sample must be a plain file no larger than 64 KiB');
 const fd=fs.openSync(file,'r');let bytes;
 try{const opened=fs.fstatSync(fd);if(opened.dev!==stat.dev||opened.ino!==stat.ino||opened.nlink!==1||opened.size!==stat.size)throw Error('Sample identity changed');bytes=Buffer.alloc(stat.size);let off=0;while(off<bytes.length){const n=fs.readSync(fd,bytes,off,bytes.length-off,null);if(!n)throw Error('Incomplete sample read');off+=n;}if(fs.readSync(fd,Buffer.alloc(1),0,1,null)!==0)throw Error('Sample grew during read');const after=fs.fstatSync(fd);if(after.mtimeMs!==opened.mtimeMs||after.ctimeMs!==opened.ctimeMs)throw Error('Sample changed during read');}finally{fs.closeSync(fd);}
 if(digest(bytes)!==note.sha256||notes.read(name).sha256!==note.sha256)throw Error('Sample changed before copying');
 return {note,bytes,identity:`${stat.dev}:${stat.ino}`};
}
async function select(vault,requested){
 if(!path.isAbsolute(vault)||requested.length<1||requested.length>4)throw Error('Pass an absolute authorized root and 1–4 explicit relative Markdown paths');
 vault=path.resolve(vault);const runDir=path.join(root,'_work/p4',`p4-04-${Date.now()}-${randomUUID().slice(0,8)}`),copy=path.join(runDir,'private-copy');fs.mkdirSync(copy,{recursive:true});
 const privateRoot=path.join(runDir,'sampling-private');fs.mkdirSync(privateRoot);const notes=createNotes({root:vault,privateRoot}),records=[],bodies=new Map();
 function add(name,origin){
  name=relative(name);if(records.some(x=>x.path.toLowerCase()===name.toLowerCase()))return false;
  const {note,bytes,identity}=rawNote(notes,vault,name),id=`N${String(records.length+1).padStart(2,'0')}`,target=path.join(copy,...name.split('/'));fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes,{flag:'wx'});bodies.set(name,note.body);
  records.push({id,path:name,sha256:note.sha256,identity,bytes:bytes.length,encoding:note.encoding,newline:note.newline,origin});return true;
 }
 for(const name of requested)add(name,'explicit-default-sample');
 let attempted=0;for(const record of [...records]){
  if(records.length>=6)break;for(const match of bodies.get(record.path).matchAll(/(?<!!)\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)){
   if(records.length>=6||attempted++>=12)break;
   try{const result=await resolveLink(notes,record.path,match[1],'wiki');if(result.status==='found'&&result.type==='note')add(result.path,'explicit-link-target');}catch{/* Unsupported/missing/excluded targets are not followed. */}
  }
 }
 const allowed=new Set(records.map(x=>x.path.toLowerCase())),edges=[];
 for(const record of records)for(const match of bodies.get(record.path).matchAll(/(?<!!)\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)){
  try{const result=await resolveLink({...notes,read(name){if(!allowed.has(relative(name).toLowerCase()))throw Error('Not sampled');return notes.read(name);},list(input='',grants=[''],resources=false){return notes.list(input,grants,resources).filter(x=>x.directory||allowed.has(x.path.toLowerCase()));}},record.path,match[1],'wiki');
   if(result.status==='found'&&allowed.has(result.path.toLowerCase())&&result.path.toLowerCase()!==record.path.toLowerCase())edges.push({from:record.id,to:records.find(x=>x.path.toLowerCase()===result.path.toLowerCase()).id,target:match[1]});
  }catch{}
 }
 // Recheck all originals after sampling; no source file is written or moved.
 for(const record of records){const now=rawNote(notes,vault,record.path);if(now.note.sha256!==record.sha256||now.identity!==record.identity)throw Error('Original changed during sampling');}
 const manifest={version:1,mode:'originals-read-only',vault,copy,runDir,records,edges,referenceAttempts:attempted,observedAt:new Date().toISOString()};
 const file=path.join(runDir,'scope.private.json');fs.writeFileSync(file,JSON.stringify(manifest,null,2),{flag:'wx'});
 const publicRecord={sourceRootLabel:'user-selected-note-root',mode:manifest.mode,samples:records.map(({path,identity,...rest})=>rest),linkedPairs:edges.map(({target,...edge})=>edge),referenceAttempts:attempted,privateManifestHash:createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
 fs.writeFileSync(path.join(runDir,'selection.json'),JSON.stringify(publicRecord,null,2),{flag:'wx'});console.log(JSON.stringify({manifest:file,...publicRecord},null,2));
}
if(require.main===module)select(process.argv[2],process.argv.slice(3)).catch(()=>{console.error('Sampling failed. No original was written; inspect the newest private run directory.');process.exitCode=1;});
module.exports={rawNote};
