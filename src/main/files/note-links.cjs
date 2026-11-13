const path=require('node:path');
const {relative}=require('./notes.cjs'),{check,fail}=require('../time/rules.cjs');
function parseLink(from,target,kind='markdown'){
 from=relative(from);check(/\.md$/i.test(from),'链接来源必须是 Markdown');
 check(['markdown','wiki'].includes(kind),'不支持的链接类型');
 check(typeof target==='string'&&target.length<=2048,'链接过长或无效');
 const hashAt=target.indexOf('#'),rawPath=hashAt<0?target:target.slice(0,hashAt);let fragment,name;
 try{name=decodeURIComponent(rawPath);fragment=decodeURIComponent(hashAt<0?'':target.slice(hashAt+1));}catch{fail('VALIDATION_ERROR','链接编码无效');}
 check(fragment.length<=512&&!/[\x00-\x1f\x7f]/.test(fragment),'标题定位无效');
 if(/^[a-z][a-z0-9+.-]*:/i.test(name)||/^[\\/]/.test(name)||name.includes('\\'))fail('PERMISSION_DENIED','仅支持笔记库内的相对链接');
 const bare=kind==='wiki'&&name!==''&&!name.includes('/');
 const parts=(kind==='markdown'||/^\.\.?\//.test(name)?from.split('/').slice(0,-1):[]);
 for(const part of name.split('/')){
  if(part==='.'||part==='')continue;
  if(part==='..'){if(!parts.length)fail('PATH_OUTSIDE_ROOT','链接超出笔记库');parts.pop();continue;}
  relative(part);parts.push(part);
 }
 let result=name===''?from:relative(parts.join('/'));
 if(!path.posix.extname(result))result+='.md';
 const type=/\.md$/i.test(result)?'note':/\.(png|jpe?g)$/i.test(result)?'image':null;
 if(!type)fail('PERMISSION_DENIED','此附件格式暂不支持；支持 Markdown、PNG 和 JPEG');
 return {path:result,fragment,type,bare,filename:path.posix.basename(result)};
}
function imageInfo(bytes,filename){
 let width,height,mime;
 if(/\.png$/i.test(filename)){
  check(bytes.length>=33&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.readUInt32BE(8)===13&&bytes.toString('ascii',12,16)==='IHDR','PNG 文件头无效');
  width=bytes.readUInt32BE(16);height=bytes.readUInt32BE(20);mime='image/png';
 }else{
  check(bytes.length>4&&bytes[0]===0xff&&bytes[1]===0xd8,'JPEG 文件头无效');let offset=2;
  while(offset<bytes.length){
   check(bytes[offset++]===0xff,'JPEG 标记无效');while(bytes[offset]===0xff)offset++;
   const marker=bytes[offset++];if(marker===0xda||marker===0xd9)break;
   if(marker===1||marker>=0xd0&&marker<=0xd7)continue;
   check(offset+2<=bytes.length,'JPEG 长度无效');const length=bytes.readUInt16BE(offset);check(length>=2&&offset+length<=bytes.length,'JPEG 段无效');
   if([0xc0,0xc1,0xc2].includes(marker)){check(length>=8,'JPEG 尺寸无效');height=bytes.readUInt16BE(offset+3);width=bytes.readUInt16BE(offset+5);mime='image/jpeg';break;}
   offset+=length;
  }
 }
 check(width>0&&height>0&&width<=8192&&height<=8192&&width*height<=16*1024*1024,'图片无效或超过尺寸上限（8192 边长 / 16M 像素）');
 return {width,height,mime};
}
async function resolveLink(notes,from,target,kind){
 const parsed=parseLink(from,target,kind);
 if(!parsed.bare){
  try{if(parsed.type==='note')notes.read(parsed.path);else notes.resource(parsed.path);return {...parsed,status:'found',candidates:[parsed.path],truncated:false};}
  catch(e){if(e.code==='NOT_FOUND')return {...parsed,status:'missing',candidates:[],truncated:false};throw e;}
 }
 const queue=[''],candidates=[];let visited=0,truncated=false;
 outer:while(queue.length){for(const item of notes.list(queue.shift(),[''],true)){
  if(visited++>=3000||candidates.length>=100){truncated=true;break outer;}
  if(item.directory)queue.push(item.path);else if(path.posix.basename(item.path).toLowerCase()===parsed.filename.toLowerCase())candidates.push(item.path);
  if(visited%25===0)await new Promise(resolve=>setImmediate(resolve));
 }}
 candidates.sort((a,b)=>a.localeCompare(b,'zh-CN'));
 return {...parsed,path:candidates.length===1?candidates[0]:null,candidates,truncated,status:truncated?'incomplete':candidates.length===0?'missing':candidates.length===1?'found':'ambiguous'};
}
module.exports={parseLink,resolveLink,imageInfo};
