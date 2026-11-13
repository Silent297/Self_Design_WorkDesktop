const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createDesktopNotes}=require('../../src/main/files/desktop-notes.cjs');
const {digest}=require('../../src/main/files/notes.cjs');
function fixture(fault){
 const base=path.resolve('_work/p4/unit',randomUUID()),root=path.join(base,'synthetic-vault'),privateDirectory=path.join(base,'private');fs.mkdirSync(root,{recursive:true});
 let selection={canceled:false,filePaths:[root]};
 const service=createDesktopNotes({privateDirectory,dialog:{showOpenDialog:async()=>selection},fault});
 const write=(name,body)=>{fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});fs.writeFileSync(path.join(root,name),body);};
 const invoke=(method,input={})=>service.call(method,input);
 const ok=async(method,input={})=>{const result=await invoke(method,input);assert.equal(result.ok,true,JSON.stringify(result));return result.data;};
 return {base,root,privateDirectory,service,write,invoke,ok,select:value=>{selection=value;},async connect(){return (await ok('pick')).token;}};
}
const saveInput=(token,note,body,requestId=randomUUID())=>({token,path:note.path,baseHash:note.sha256,body,requestId});
test('unconnected service rejects arbitrary roots, unknown calls and stale capabilities',async()=>{
 const f=fixture();assert.deepEqual(await f.ok('status'),{connected:false});
 for(const [method,input]of [['read',{token:randomUUID(),path:'a.md'}],['pick',{root:f.root}],['__proto__',{}],['status',{extra:true}],['save',null]])assert.equal((await f.invoke(method,input)).ok,false);
 const token=await f.connect();await f.ok('release',{token});assert.equal((await f.invoke('list',{token})).ok,false);f.service.dispose();assert.equal((await f.invoke('pick')).ok,false);
});
test('picker cancellation and dirty checks retain the existing authorization',async()=>{
 const f=fixture(),token=await f.connect();f.select({canceled:true,filePaths:[]});assert.deepEqual(await f.ok('pick'),{canceled:true});assert.equal((await f.ok('status')).token,token);
 await f.ok('draft',{token,dirty:true});assert.equal(f.service.dirty,true);
 for(const method of ['pick','release'])assert.equal((await f.invoke(method,method==='pick'?{}:{token})).ok,false);
 await f.ok('draft',{token,dirty:false});f.select({canceled:false,filePaths:[f.root]});const next=await f.connect();assert.notEqual(next,token);assert.equal((await f.invoke('read',{token,path:'a.md'})).ok,false);
});
test('tree is lazy, only exposes authorized Markdown and excludes secrets and links',async()=>{
 const f=fixture();f.write('中文/课程.MD','# 学习');f.write('正常.md','正文');f.write('image.png','not markdown');f.write('.obsidian/private.md','hidden');f.write('secrets/key.md','hidden');f.write('.env.local.md','hidden');
 const outside=path.join(f.base,'outside');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'private.md'),'outside');fs.symlinkSync(outside,path.join(f.root,'linked'),'junction');fs.linkSync(path.join(f.root,'正常.md'),path.join(f.root,'hardlink.md'));
 const token=await f.connect(),rows=await f.ok('list',{token});assert.deepEqual(rows.map(r=>r.path),['中文']);assert.deepEqual((await f.ok('list',{token,path:'中文'})).map(r=>r.path),['中文/课程.MD']);
 for(const name of ['../outside/private.md','linked/private.md','hardlink.md','secrets/key.md','.obsidian/private.md','C:/test.md','正常.md:stream','NUL.md','image.png'])assert.equal((await f.invoke('read',{token,path:name})).ok,false,name);
});
test('folder selection rejects aliased or overlapping roots without revoking the prior connection',async()=>{
 const f=fixture(),token=await f.connect(),alias=path.join(f.base,'alias');fs.symlinkSync(f.root,alias,'junction');
 f.select({canceled:false,filePaths:[alias]});assert.equal((await f.invoke('pick')).ok,false);assert.equal((await f.ok('status')).token,token);
 f.select({canceled:false,filePaths:[f.base]});assert.equal((await f.invoke('pick')).ok,false);assert.equal((await f.ok('status')).token,token);
});
test('explicit save preserves BOM and CRLF, retains exact before bytes and replays only the same intent',async()=>{
 const f=fixture(),before=Buffer.from('\ufeff# 原文\r\n第二行\r\n');f.write('笔记.md',before);const token=await f.connect(),note=await f.ok('read',{token,path:'笔记.md'}),input=saveInput(token,note,'# 新文\n第三行\n');
 const result=await f.ok('save',input);assert.equal(result.encoding,'utf8-bom');assert.equal(result.newline,'crlf');assert.deepEqual(fs.readFileSync(path.join(f.root,'笔记.md')),Buffer.from('\ufeff# 新文\r\n第三行\r\n'));
 const privateRoot=path.join(f.privateDirectory,'notes-snapshots',fs.readdirSync(path.join(f.privateDirectory,'notes-snapshots'))[0]),entry=JSON.parse(fs.readFileSync(path.join(privateRoot,`save-${input.requestId}.json`)));
 assert.equal(entry.status,'done');assert.ok(fs.readdirSync(privateRoot,{recursive:true}).filter(n=>n.endsWith('.blob')).some(n=>fs.readFileSync(path.join(privateRoot,n)).equals(before)));
 assert.equal((await f.ok('save',input)).replayed,true);assert.equal((await f.invoke('save',{...input,body:'changed intent'})).ok,false);
 f.write('笔记.md','external after save');assert.equal((await f.invoke('save',input)).error.code,'EXTERNAL_CHANGE');assert.equal(fs.readFileSync(path.join(f.root,'笔记.md'),'utf8'),'external after save');
});
test('UTF16 LE and BE survive manual editing with their original newline formats',async()=>{
 for(const big of [false,true]){const f=fixture();let bytes=Buffer.from('# 中文\r下一行','utf16le');if(big)bytes.swap16();f.write('a.md',Buffer.concat([Buffer.from(big?[0xfe,0xff]:[0xff,0xfe]),bytes]));const token=await f.connect(),note=await f.ok('read',{token,path:'a.md'}),result=await f.ok('save',saveInput(token,note,'# 修改\n结尾'));assert.equal(result.encoding,big?'utf16be':'utf16le');assert.equal(result.newline,'cr');assert.equal(result.body,'# 修改\r结尾');}
});
test('normalized no-op creates no save snapshots or on-disk changes',async()=>{
 const f=fixture();f.write('a.md','# 原文\r\n');const token=await f.connect(),note=await f.ok('read',{token,path:'a.md'});await f.ok('save',saveInput(token,note,'# 原文\n'));assert.equal(digest(fs.readFileSync(path.join(f.root,'a.md'))),note.sha256);
 const privateRoot=path.join(f.privateDirectory,'notes-snapshots',fs.readdirSync(path.join(f.privateDirectory,'notes-snapshots'))[0]);assert.deepEqual(fs.readdirSync(privateRoot),[]);
});
test('stale baseline and mixed newline edits fail without overwriting the source',async()=>{
 const f=fixture();f.write('a.md','original');f.write('mixed.md','a\r\nb\n');const token=await f.connect(),note=await f.ok('read',{token,path:'a.md'});f.write('a.md','external');assert.equal((await f.invoke('save',saveInput(token,note,'draft'))).error.code,'EXTERNAL_CHANGE');
 const mixed=await f.ok('read',{token,path:'mixed.md'});assert.equal((await f.invoke('save',saveInput(token,mixed,'new\n'))).ok,false);assert.equal(fs.readFileSync(path.join(f.root,'mixed.md'),'utf8'),'a\r\nb\n');assert.equal(fs.readFileSync(path.join(f.root,'a.md'),'utf8'),'external');
});
test('failed temp write can retry the same intent and safely clean its own residue',async()=>{
 let once=true;const f=fixture(stage=>{if(stage==='after-temp'&&once){once=false;throw Error('synthetic failure');}});f.write('a.md','before');const token=await f.connect(),note=await f.ok('read',{token,path:'a.md'}),input=saveInput(token,note,'after');assert.equal((await f.invoke('save',input)).ok,false);assert.equal(fs.readFileSync(path.join(f.root,'a.md'),'utf8'),'before');assert.equal((await f.ok('save',input)).body,'after');assert.deepEqual(fs.readdirSync(f.root),['a.md']);
});
test('lost success receipt replays once without another replacement',async()=>{
 let count=0;const f=fixture(stage=>{if(stage==='after-replace'){count++;throw Error('receipt lost');}});f.write('a.md','before');const token=await f.connect(),note=await f.ok('read',{token,path:'a.md'}),input=saveInput(token,note,'after');assert.equal((await f.invoke('save',input)).ok,false);assert.equal((await f.ok('save',input)).replayed,true);assert.equal(count,1);
});
test('external edit immediately before rename is preserved with the draft rejected',async()=>{
 let f;f=fixture(stage=>{if(stage==='before-replace')f.write('a.md','external race');});f.write('a.md','before');const token=await f.connect(),note=await f.ok('read',{token,path:'a.md'}),input=saveInput(token,note,'draft');assert.equal((await f.invoke('save',input)).error.code,'EXTERNAL_CHANGE');assert.equal((await f.invoke('save',input)).error.code,'EXTERNAL_CHANGE');assert.equal(fs.readFileSync(path.join(f.root,'a.md'),'utf8'),'external race');
});
test('invalid text, encoding, size, path and missing files never write',async()=>{
 const f=fixture();f.write('a.md','before');f.write('binary.md',Buffer.from([0,1]));f.write('invalid.md',Buffer.from([0xff,0xff]));f.write('large.md',Buffer.alloc(4*1024*1024+1,97));const token=await f.connect(),note=await f.ok('read',{token,path:'a.md'});
 for(const name of ['binary.md','invalid.md','large.md','absent.md'])assert.equal((await f.invoke('read',{token,path:name})).ok,false,name);
 for(const body of ['\0','\ud800','a'.repeat(4*1024*1024+1)])assert.equal((await f.invoke('save',saveInput(token,note,body))).ok,false);
 assert.equal((await f.invoke('save',{...saveInput(token,note,'body'),path:'../escaped.md'})).ok,false);assert.equal(fs.readFileSync(path.join(f.root,'a.md'),'utf8'),'before');
});
test('search matches filenames and body lines while excluding secrets and reporting unreadable files',async()=>{
 const f=fixture();f.write('中文/计划.md','标题\n复习概率论');f.write('Probability.md','filename only');f.write('unreadable.md',Buffer.from([0xff]));f.write('.obsidian/Probability.md','概率论');const token=await f.connect();
 assert.deepEqual((await f.ok('search',{token,query:'概率论'})).matches.map(r=>[r.path,r.line]),[['中文/计划.md',2]]);const r=await f.ok('search',{token,query:'PROBABILITY'});assert.equal(r.matches[0].path,'Probability.md');assert.equal(r.skipped,1);
 for(const query of ['', ' '.repeat(2),'a'.repeat(201)])assert.equal((await f.invoke('search',{token,query})).ok,false);
});
test('search is bounded and concurrent operations cannot replace its root',async()=>{
 const f=fixture();for(let i=0;i<130;i++)f.write(`${String(i).padStart(3,'0')}.md`,'target');const token=await f.connect(),pending=f.ok('search',{token,query:'target'});assert.equal((await f.invoke('pick')).error.code,'CONFLICT');const result=await pending;assert.equal(result.matches.length,100);assert.equal(result.truncated,true);assert.equal(f.service.busy,false);
});
test('authorized directory identity changes revoke access even when the pathname is reused',async()=>{
 const f=fixture();f.write('a.md','old');const token=await f.connect();fs.renameSync(f.root,`${f.root}-moved`);fs.mkdirSync(f.root);f.write('a.md','replacement');assert.equal((await f.invoke('read',{token,path:'a.md'})).error.code,'PATH_OUTSIDE_ROOT');
});
