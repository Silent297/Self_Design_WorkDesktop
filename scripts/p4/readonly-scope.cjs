// Acceptance-only guard. Install before selecting the original vault; never patch production files.
const path=require('node:path');
const {relative}=require('../../src/main/files/notes.cjs'),{parseLink}=require('../../src/main/files/note-links.cjs');
function readonlyScope(handler,paths){
 const allowed=new Set(paths.map(x=>relative(x).toLowerCase())),trace={allowed:{},denied:{}};
 const has=value=>allowed.has(relative(value).toLowerCase()),ancestor=value=>value===''||paths.some(x=>x.toLowerCase().startsWith(relative(value).toLowerCase()+'/'));
 const deny=method=>{trace.denied[method]=(trace.denied[method]||0)+1;return {ok:false,error:{code:'PERMISSION_DENIED',message:'只读抽样验收：此操作或文件不在范围内'}};};
 return {trace,async call(event,method,input){
  try{
   if(!input||typeof input!=='object'||Array.isArray(input))return deny(method);
   let permitted=['status','pick','release','checkpoints'].includes(method);
   if(method==='draft')permitted=input.dirty===false;
   if(['read','inspect'].includes(method))permitted=has(input.path);
   if(method==='list')permitted=ancestor(input.path??'');
   if(method==='resolve'){
    const parsed=parseLink(input.from,input.target,input.kind);permitted=has(input.from)&&parsed.type==='note'&&(parsed.bare?[...allowed].some(x=>path.posix.basename(x)===parsed.filename.toLowerCase()):has(parsed.path));
   }
   if(!permitted)return deny(method);trace.allowed[method]=(trace.allowed[method]||0)+1;
   const result=await handler(event,method,input);
   if(result.ok&&method==='list')result.data=result.data.filter(x=>x.directory?ancestor(x.path):has(x.path));
   if(result.ok&&method==='resolve'){
    const kept=result.data.candidates.filter(has);if(kept.length!==result.data.candidates.length)result.data={...result.data,status:'incomplete',path:null,truncated:true,candidates:kept};
   }
   return result;
  }catch{return deny(method);}
 }};
}
module.exports={readonlyScope};
