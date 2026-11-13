const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {parseLink,imageInfo}=require('../../src/main/files/note-links.cjs'),{createDesktopNotes}=require('../../src/main/files/desktop-notes.cjs'),{png}=require('./link-fixture.cjs');
async function fixture(){
 const base=path.resolve('_work/p4/links-unit',randomUUID()),root=path.join(base,'synthetic-vault');fs.mkdirSync(root,{recursive:true});
 const write=(name,bytes)=>{fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});fs.writeFileSync(path.join(root,name),bytes);};
 write('来源.md','# 来源');write('课程/当前.md','# 当前');write('图片/示例.png',png());
 const service=createDesktopNotes({privateDirectory:path.join(base,'private'),dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[root]})}}),r=await service.call('pick',{});assert.equal(r.ok,true);const token=r.data.token;
 const call=(method,input={})=>service.call(method,{token,...input}),ok=async(method,input)=>{const r=await call(method,input);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
 return {base,root,write,service,token,call,ok,resolve:(target,kind='markdown',from='来源.md')=>ok('resolve',{from,target,kind})};
}
test('Markdown links resolve relative siblings, in-vault parents, encoded Chinese and heading fragments',()=>{
 assert.equal(parseLink('课程/当前.md','../来源.md#标题').path,'来源.md');assert.equal(parseLink('课程/当前.md','%E6%A6%82%E7%8E%87%E8%AE%BA.md').path,'课程/概率论.md');assert.equal(parseLink('课程/当前.md','#%E6%A0%87%E9%A2%98').fragment,'标题');assert.equal(parseLink('课程/当前.md','#标题').path,'课程/当前.md');assert.equal(parseLink('课程/当前.md','同名').path,'课程/同名.md');assert.equal(parseLink('来源.md','%23文件.md').path,'#文件.md');
 assert.equal(parseLink('课程\\当前.md','同名.md').path,'课程/同名.md');
});
test('Wiki bare names search the vault while qualified paths are explicit',()=>{
 assert.equal(parseLink('课程/当前.md','同名','wiki').bare,true);assert.equal(parseLink('课程/当前.md','笔记/目标','wiki').path,'笔记/目标.md');assert.equal(parseLink('课程/当前.md','./目标','wiki').path,'课程/目标.md');assert.equal(parseLink('课程/当前.md','../目标','wiki').path,'目标.md');
});
test('external schemes, drive paths, UNC, encoded traversal and excluded components never become local targets',()=>{
 for(const target of ['https://example.com','javascript:alert(1)','data:image/png;base64,a','file:///C:/a.md','C:\\a.md','//host/a.md','/root.md','..%2f..%2foutside.md','%2e%2e/outside.md','%5c%5chost/a.md','.obsidian/../来源.md','secrets/key.md','a.md:stream','NUL.md','a.md?x=1','a%00.md','%zz','x.pdf','x.svg','x.gif'])assert.throws(()=>parseLink('来源.md',target),undefined,target);
 assert.throws(()=>parseLink('../private.md','a.md'));assert.throws(()=>parseLink('来源.md','a.md#%00'));assert.throws(()=>parseLink('来源.md','a.md','other'));
});
test('normal links return found and missing without creating or changing files',async()=>{
 const f=await fixture();assert.equal((await f.resolve('../来源.md','markdown','课程/当前.md')).status,'found');const missing=await f.resolve('缺失.md');assert.equal(missing.status,'missing');assert.equal(fs.existsSync(path.join(f.root,'缺失.md')),false);assert.equal(fs.readFileSync(path.join(f.root,'来源.md'),'utf8'),'# 来源');
});
test('Wiki names are case insensitive and duplicates are returned instead of choosing the first',async()=>{
 const f=await fixture();f.write('甲/同名.md','# 甲');f.write('乙/同名.MD','# 乙');f.write('Unique.MD','# unique');
 const r=await f.resolve('同名','wiki');assert.equal(r.status,'ambiguous');assert.equal(r.path,null);assert.deepEqual(r.candidates,['甲/同名.md','乙/同名.MD']);assert.equal((await f.resolve('甲/同名','wiki')).path,'甲/同名.md');assert.equal((await f.resolve('unique','wiki')).path,'Unique.MD');
});
test('Wiki image basename resolves existing attachments while tree and note reader remain Markdown-only',async()=>{
 const f=await fixture(),r=await f.resolve('示例.png','wiki');assert.equal(r.status,'found');assert.equal(r.path,'图片/示例.png');assert.equal(r.type,'image');assert.deepEqual(await f.ok('list',{path:'图片'}),[]);assert.equal((await f.call('read',{path:r.path})).ok,false);assert.equal((await f.call('save',{path:r.path,baseHash:'bad',body:'data',requestId:randomUUID()})).ok,false);
});
test('resource sends validated raster bytes with dimensions, MIME and a content hash',async()=>{
 const f=await fixture(),r=await f.ok('resource',{from:'来源.md',target:'图片/示例.png'});assert.equal(r.mime,'image/png');assert.equal(r.width,2);assert.equal(r.height,2);assert.match(r.sha256,/^sha256:[a-f0-9]{64}$/);assert.deepEqual(Buffer.from(r.dataUrl.split(',')[1],'base64'),png());assert.equal(r.bytes,png().length);
});
test('JPEG metadata is bounded and malformed or huge images are rejected',()=>{
 const jpeg=Buffer.from([255,216,255,192,0,8,8,0,2,0,3,1,255,217]);assert.deepEqual(imageInfo(jpeg,'a.jpeg'),{width:3,height:2,mime:'image/jpeg'});
 for(const bytes of [Buffer.from('SVG <script>'),Buffer.from([255,216,255,224,255,255])])assert.throws(()=>imageInfo(bytes,'a.jpg'));
 const huge=png();huge.writeUInt32BE(9000,16);assert.throws(()=>imageInfo(huge,'a.png'));const area=png();area.writeUInt32BE(8192,16);area.writeUInt32BE(8192,20);assert.throws(()=>imageInfo(area,'a.png'));
});
test('wrong content, oversized raster, unsupported formats, absent and ambiguous images fail closed',async()=>{
 const f=await fixture();f.write('假.png','<svg onload="alert(1)">');f.write('超大.png',Buffer.alloc(4*1024*1024+1));f.write('另一/示例.png',png());
 for(const target of ['假.png','超大.png','不存在.png','file:///x.png','x.svg','x.pdf'])assert.equal((await f.call('resource',{from:'来源.md',target})).ok,false,target);
 assert.equal((await f.call('resource',{from:'来源.md',target:'示例.png',kind:'wiki'})).ok,false);assert.equal((await f.resolve('示例.png','wiki')).status,'ambiguous');
});
test('resource paths reject linked files and junctions plus stale directory identities',async()=>{
 const f=await fixture();f.write('outside/image.png',png());fs.symlinkSync(path.join(f.root,'outside'),path.join(f.root,'alias'),'junction');fs.linkSync(path.join(f.root,'图片/示例.png'),path.join(f.root,'hard.png'));
 for(const target of ['alias/image.png','hard.png','../outside.png'])assert.equal((await f.call('resource',{from:'来源.md',target})).ok,false,target);
 fs.renameSync(f.root,`${f.root}-moved`);fs.mkdirSync(f.root);f.write('image.png',png());assert.equal((await f.call('resource',{from:'来源.md',target:'image.png'})).ok,false);
});
test('link enumeration excludes secret files and returns incomplete when budget prevents proving uniqueness',async()=>{
 const f=await fixture();f.write('.obsidian/秘密.md','hidden');assert.equal((await f.resolve('秘密','wiki')).status,'missing');for(let i=0;i<101;i++)f.write(`目录${String(i).padStart(3,'0')}/同名.md`,'# 重名');const r=await f.resolve('同名','wiki');assert.equal(r.status,'incomplete');assert.equal(r.truncated,true);assert.equal(r.candidates.length,100);
});
test('all new IPC operations require current capability and reject unknown input',async()=>{
 const f=await fixture();for(const method of ['resolve','resource']){assert.equal((await f.call(method,{from:'来源.md',target:'来源.md',root:f.root})).ok,false);assert.equal((await f.call(method,{token:randomUUID(),from:'来源.md',target:'来源.md'})).ok,false);}await f.ok('release',{});assert.equal((await f.call('resolve',{from:'来源.md',target:'来源.md'})).ok,false);
});
