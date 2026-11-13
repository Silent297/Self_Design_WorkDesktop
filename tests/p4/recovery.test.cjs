const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createDesktopNotes}=require('../../src/main/files/desktop-notes.cjs');
async function fixture(fault=()=>{}){
 const base=path.resolve('_work/p4/recovery-unit',randomUUID()),root=path.join(base,'vault'),privateDirectory=path.join(base,'private');fs.mkdirSync(root,{recursive:true});fs.writeFileSync(path.join(root,'a.md'),'before');
 const create=()=>createDesktopNotes({privateDirectory,dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[root]})},fault});let service=create(),token=(await service.call('pick',{})).data.token;
 const call=(method,input={})=>service.call(method,{token,...input}),ok=async(method,input)=>{const r=await call(method,input);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
 const note=await ok('read',{path:'a.md'}),draft={path:note.path,baseHash:note.sha256,baseBody:note.body,body:'unsaved'};
 return {base,root,privateDirectory,draft,call,ok,get service(){return service;},async restart(){service.dispose();service=create();assert.deepEqual(await service.call('status',{}),{ok:true,data:{connected:false}});token=(await service.call('pick',{})).data.token;},files:()=>fs.readdirSync(privateDirectory,{recursive:true}).filter(x=>/drafts-[^\\/]+[\\/].*\.json$/.test(x)).map(x=>path.join(privateDirectory,x))};
}
test('inspection reports hash changes and missing paths without overwriting or accepting unsafe targets',async()=>{
 const f=await fixture(),input={path:'a.md',baseHash:f.draft.baseHash};assert.equal((await f.ok('inspect',input)).state,'unchanged');fs.writeFileSync(path.join(f.root,'a.md'),'external');assert.equal((await f.ok('inspect',input)).state,'modified');fs.renameSync(path.join(f.root,'a.md'),path.join(f.root,'moved.md'));assert.equal((await f.ok('inspect',input)).state,'missing');assert.equal(fs.readFileSync(path.join(f.root,'moved.md'),'utf8'),'external');assert.equal((await f.call('inspect',{...input,path:'../x.md'})).ok,false);
});
test('durable checkpoints survive a new service and preserve the original hash and baseline text',async()=>{
 const f=await fixture();await f.ok('checkpoint',f.draft);await f.restart();assert.equal(f.service.dirty,false);assert.deepEqual((await f.ok('checkpoints')).map(x=>x.path),['a.md']);const restored=await f.ok('recover',{path:'a.md'});assert.equal(restored.body,'unsaved');assert.equal(restored.baseHash,f.draft.baseHash);assert.equal(restored.baseBody,'before');assert.equal(fs.readFileSync(path.join(f.root,'a.md'),'utf8'),'before');
});
test('recovery after external edits or deletion retains conflicts and never recreates a missing source',async()=>{
 const f=await fixture();await f.ok('checkpoint',f.draft);fs.writeFileSync(path.join(f.root,'a.md'),'external');await f.restart();const d=await f.ok('recover',{path:'a.md'});assert.equal((await f.call('save',{path:d.path,baseHash:d.baseHash,body:d.body,requestId:randomUUID()})).error.code,'EXTERNAL_CHANGE');fs.unlinkSync(path.join(f.root,'a.md'));assert.equal((await f.ok('recover',{path:'a.md'})).body,'unsaved');assert.equal((await f.call('save',{path:d.path,baseHash:d.baseHash,body:d.body,requestId:randomUUID()})).ok,false);assert.equal(fs.existsSync(path.join(f.root,'a.md')),false);
});
test('checkpoint revision rotation retains the newest two copies and explicit discard prevents recovery',async()=>{
 const f=await fixture();for(let i=0;i<5;i++)await f.ok('checkpoint',{...f.draft,body:'revision '+i});assert.equal(f.files().length,2);assert.equal((await f.ok('recover',{path:'a.md'})).body,'revision 4');await f.ok('dropDraft',{path:'a.md'});await f.restart();assert.deepEqual(await f.ok('checkpoints'),[]);assert.equal(f.files().length,0);
});
test('failure before publishing leaves the previous recoverable checkpoint and no temporary residue',async()=>{
 let reject=false;const f=await fixture(stage=>{if(stage==='draft-before-publish'&&reject)throw Error('interrupted');});await f.ok('checkpoint',f.draft);reject=true;assert.equal((await f.call('checkpoint',{...f.draft,body:'new'})).ok,false);reject=false;await f.restart();assert.equal((await f.ok('recover',{path:'a.md'})).body,'unsaved');assert.equal(fs.readdirSync(f.privateDirectory,{recursive:true}).some(x=>x.endsWith('.tmp')),false);
});
test('failure after publishing still recovers latest bytes and interrupted deletion cannot resurrect an older revision',async()=>{
 let reject=false;const f=await fixture(stage=>{if(stage==='draft-after-publish'&&reject)throw Error('receipt lost');});await f.ok('checkpoint',f.draft);reject=true;assert.equal((await f.call('checkpoint',{...f.draft,body:'latest'})).ok,false);reject=false;assert.equal((await f.ok('recover',{path:'a.md'})).body,'latest');reject=true;assert.equal((await f.call('dropDraft',{path:'a.md'})).ok,false);reject=false;await f.restart();assert.deepEqual(await f.ok('checkpoints'),[]);
});
test('corrupt or hardlinked checkpoints fail closed and preserve their bytes',async()=>{
 for(const linked of [false,true]){const f=await fixture();await f.ok('checkpoint',f.draft);const file=f.files()[0];if(linked)fs.linkSync(file,path.join(f.base,'linked.json'));else fs.appendFileSync(file,'broken');const before=fs.readFileSync(file);assert.equal((await f.call('checkpoints')).ok,false);assert.equal((await f.call('checkpoint',{...f.draft,body:'replacement'})).ok,false);assert.deepEqual(fs.readFileSync(file),before);}
});
test('same pathname with a replaced root does not expose drafts from the former directory identity',async()=>{
 const f=await fixture();await f.ok('checkpoint',f.draft);fs.renameSync(f.root,f.root+'-old');fs.mkdirSync(f.root);fs.writeFileSync(path.join(f.root,'a.md'),'replacement');assert.equal((await f.call('checkpoints')).ok,false);await f.restart();assert.deepEqual(await f.ok('checkpoints'),[]);assert.equal(f.files().length,1);
});
test('checkpoint validation, limits, capability and unknown-field checks do not write unsafe drafts',async()=>{
 const f=await fixture();for(const input of [{path:'../x.md'},{path:'x.png'},{body:'\0'},{body:'\ud800'},{baseHash:'bad'},{body:'x'.repeat(4*1024*1024+1)},{root:f.root},{token:randomUUID()}])assert.equal((await f.call('checkpoint',{...f.draft,...input})).ok,false);assert.deepEqual(await f.ok('checkpoints'),[]);for(let i=0;i<16;i++)await f.ok('checkpoint',{...f.draft,path:`${i}.md`});assert.equal((await f.call('checkpoint',{...f.draft,path:'overflow.md'})).ok,false);assert.equal((await f.ok('checkpoints')).length,16);
});
test('native explicit discard drops the active durable copy while disposal alone preserves it',async()=>{
 const f=await fixture();await f.ok('checkpoint',f.draft);f.service.discard();await f.restart();assert.deepEqual(await f.ok('checkpoints'),[]);await f.ok('checkpoint',f.draft);await f.restart();assert.equal((await f.ok('checkpoints')).length,1);
});
test('a linked or replaced draft subdirectory cannot redirect checkpoint storage',async()=>{
 for(const linked of [false,true]){const f=await fixture();await f.ok('checkpoint',f.draft);const dir=path.dirname(f.files()[0]),moved=dir+'-moved';fs.renameSync(dir,moved);if(linked)fs.symlinkSync(moved,dir,'junction');else fs.mkdirSync(dir);assert.equal((await f.call('checkpoint',{...f.draft,body:'redirected'})).ok,false);assert.equal(fs.readdirSync(moved).length,1);}
});
