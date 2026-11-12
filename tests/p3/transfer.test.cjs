const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {testDirectory}=require('../p2/test-directory.cjs'),{sample}=require('../p2/migration-fixture.cjs');
const {createDesktopTime}=require('../../src/main/time/desktop.cjs'),{createTransfer}=require('../../src/main/transfer.cjs');
const good=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
function setup(t){
 const root=testDirectory('transfer-'),profile=path.join(root,'profile');fs.mkdirSync(profile);const db=path.join(profile,'time.sqlite'),time=createDesktopTime(db);t.after(()=>time.close());
 const paths={open:null,save:null},dialog={showOpenDialog:async()=>paths.open?{canceled:false,filePaths:[paths.open]}:{canceled:true},showSaveDialog:async()=>paths.save?{canceled:false,filePath:paths.save}:{canceled:true}};
 const adapter=createTransfer({getTime:()=>time,dialog,parent:{},privateDirectory:profile});t.after(()=>adapter.dispose());
 const input=sample();input.ai={apiKey:'SYNTHETIC_EXCLUDED_MARKER'};const source=path.join(root,'synthetic.json');fs.writeFileSync(source,JSON.stringify(input));
 return {root,profile,db,time,adapter,paths,dialog,source,input};
}
const snapshot=time=>good(time.call('snapshot',{today:'2026-11-12',sortBy:'priority'}));
const bound=b=>({id:b.id,revision:b.revision,contentHash:b.contentHash,idempotencyKey:randomUUID()});
async function preview(s,mode='overwrite',extra={}){s.paths.open=s.source;const picked=good(await s.adapter.call('pick',{}));return good(await s.adapter.call('preview',{token:picked.token,mode,...extra}));}
test('transfer: cancellation, unknown methods and arbitrary paths never affect business data',async t=>{
 const s=setup(t),before=snapshot(s.time);assert.deepEqual(good(await s.adapter.call('pick',{})),{canceled:true});
 for(const [method,input]of [['pick',{path:s.source}],['preview',{sourceText:'{}'}],['backup',{path:s.db}],['export',{path:s.source}],['__proto__',{}]])assert.equal((await s.adapter.call(method,input)).ok,false);
 assert.deepEqual(snapshot(s.time),before);assert.equal(fs.existsSync(path.join(s.profile,'migration-backups')),false);
});
test('transfer: captures bounded selected source once; release and new pick revoke old tokens',async t=>{
 const s=setup(t);s.paths.open=s.source;const picked=good(await s.adapter.call('pick',{}));assert.equal(JSON.stringify(picked).includes('SYNTHETIC_EXCLUDED_MARKER'),false);assert.equal(picked.report.semesters.length,2);
 fs.writeFileSync(s.source,'{}');const b=good(await s.adapter.call('preview',{token:picked.token,mode:'overwrite'}));assert.equal(b.status,'pending');assert.equal(snapshot(s.time).state,null);
 good(await s.adapter.call('release',{token:picked.token}));assert.equal((await s.adapter.call('preview',{token:picked.token,mode:'overwrite'})).error.code,'NOT_FOUND');
 fs.writeFileSync(s.source,JSON.stringify(s.input));const a=good(await s.adapter.call('pick',{}));good(await s.adapter.call('pick',{}));assert.equal((await s.adapter.call('preview',{token:a.token,mode:'overwrite'})).ok,false);
});
test('transfer: bad JSON, oversized files and unknown fields cannot import',async t=>{
 const s=setup(t);s.paths.open=s.source;fs.writeFileSync(s.source,'{');assert.equal((await s.adapter.call('pick',{})).ok,false);
 fs.writeFileSync(s.source,' '.repeat(8*1024*1024+1));assert.equal((await s.adapter.call('pick',{})).ok,false);
 fs.writeFileSync(s.source,JSON.stringify({...s.input,unexpected:'DO_NOT_PERSIST'}));const p=good(await s.adapter.call('pick',{})),b=good(await s.adapter.call('preview',{token:p.token,mode:'overwrite'}));assert.equal(b.status,'blocked');assert.equal((await s.adapter.call('apply',bound(b))).ok,false);assert.equal(snapshot(s.time).state,null);
 assert.equal(fs.readFileSync(s.db).includes(Buffer.from('DO_NOT_PERSIST')),false);
});
test('transfer: multi-semester target is explicit; independent backup precedes atomic import and survives reopen',async t=>{
 const s=setup(t);good(s.time.call('semesters.create',{name:'原有学期'}));const before=snapshot(s.time);
 const p=await preview(s);const request=bound(p);assert.equal((await s.adapter.call('apply',{...request,contentHash:'wrong'})).error.code,'STALE_VERSION');assert.equal(fs.existsSync(path.join(s.profile,'migration-backups')),false);
 const result=good(await s.adapter.call('apply',request));assert.equal(result.status,'applied');assert.ok(fs.existsSync(result.backup.path));
 const copy=createDesktopTime(result.backup.path);try{assert.deepEqual(snapshot(copy).state,before.state);}finally{copy.close();}
 assert.equal(snapshot(s.time).semesters.length,2);assert.equal(JSON.stringify(good(await s.adapter.call('get',{id:p.id}))).includes('SYNTHETIC_EXCLUDED_MARKER'),false);
 assert.deepEqual(good(await s.adapter.call('apply',request)).result,result.result);assert.equal(snapshot(s.time).semesters.length,2);
 const again=createTransfer({getTime:()=>s.time,dialog:s.dialog,parent:{},privateDirectory:s.profile});try{assert.equal(good(await again.call('get',{id:p.id})).backup.path,result.backup.path);}finally{again.dispose();}
 good(await s.adapter.call('undo',{id:p.id}));assert.equal(snapshot(s.time).state.semester.name,'原有学期');assert.equal(good(await s.adapter.call('apply',request)).status,'undone');assert.equal(snapshot(s.time).semesters.length,1);
});
test('transfer: stale approval, failed backup and edits after import do not overwrite data',async t=>{
 const s=setup(t);good(s.time.call('semesters.create',{name:'保留'}));const p=await preview(s),old=snapshot(s.time).state;
 good(s.time.call('mutate',{semesterId:old.semester.id,expectedRevision:old.revision,idempotencyKey:randomUUID(),changes:[{entityType:'todo',op:'create',after:{title:'预检后新增'}}]}));assert.equal((await s.adapter.call('apply',bound(p))).error.code,'STALE_VERSION');
 const fresh=await preview(s),backup=s.time.backupTo;s.time.backupTo=async()=>({ok:false,error:{code:'INTERNAL',message:'模拟备份失败'}});assert.equal((await s.adapter.call('apply',bound(fresh))).ok,false);assert.equal(snapshot(s.time).semesters.length,1);s.time.backupTo=backup;
 good(await s.adapter.call('apply',bound(fresh)));const current=snapshot(s.time).state;good(s.time.call('mutate',{semesterId:current.semester.id,expectedRevision:current.revision,idempotencyKey:randomUUID(),changes:[{entityType:'todo',op:'create',after:{title:'导入后新增'}}]}));const unchanged=snapshot(s.time);assert.equal((await s.adapter.call('undo',{id:fresh.id})).error.code,'CONFLICT');assert.deepEqual(snapshot(s.time),unchanged);
});
test('transfer: duplicate imports require new preview and explicit override; as-new retains destination',async t=>{
 const s=setup(t);good(s.time.call('semesters.create',{name:'保留'}));s.paths.open=s.source;const picked=good(await s.adapter.call('pick',{}));assert.equal((await s.adapter.call('preview',{token:picked.token,mode:'as-new'})).ok,false);
 const p=good(await s.adapter.call('preview',{token:picked.token,mode:'as-new',sourceSemesterId:Object.keys(s.input.semesters)[0]}));good(await s.adapter.call('apply',bound(p)));assert.equal(snapshot(s.time).semesters.length,2);
 const blocked=await preview(s);assert.equal(blocked.status,'blocked');const allowed=await preview(s,'as-new',{sourceSemesterId:Object.keys(s.input.semesters)[1],allowDuplicate:true});good(await s.adapter.call('apply',bound(allowed)));assert.equal(snapshot(s.time).semesters.length,3);
});
test('transfer: export cancel is zero-write; selected/all exports preserve v3 and back up overwritten target',async t=>{
 const s=setup(t);good(await s.adapter.call('apply',bound(await preview(s))));const before=snapshot(s.time);assert.deepEqual(good(await s.adapter.call('export',{})),{canceled:true});
 const out=path.join(s.root,'export.json');s.paths.save=out;const current=good(await s.adapter.call('export',{semesterIds:[before.state.semester.id]}));assert.equal(current.semesterCount,1);const data=JSON.parse(fs.readFileSync(out,'utf8'));assert.equal(data.formatVersion,3);assert.equal(JSON.stringify(data).includes('SYNTHETIC_EXCLUDED_MARKER'),false);assert.equal(Object.keys(data.semesters).length,1);
 const previous=fs.readFileSync(out);const all=good(await s.adapter.call('export',{}));assert.equal(all.semesterCount,2);assert.deepEqual(fs.readFileSync(all.backupPath),previous);assert.deepEqual(snapshot(s.time),before);assert.equal(fs.readdirSync(s.root).some(n=>n.endsWith('.tmp')),false);
});
test('transfer: export refuses internal files, import source and bad extensions; failed paths preserve originals',async t=>{
 const s=setup(t);good(await s.adapter.call('apply',bound(await preview(s))));const original=fs.readFileSync(s.source);
 for(const target of [s.source,path.join(s.profile,'layout.json'),path.join(s.root,'target.sqlite'),path.join(s.root,'missing','out.json')]){s.paths.save=target;assert.equal((await s.adapter.call('export',{})).ok,false);}
 assert.deepEqual(fs.readFileSync(s.source),original);assert.equal(fs.existsSync(path.join(s.profile,'layout.json')),false);
});
test('transfer: a pending native selector rejects concurrent operations',async t=>{
 const s=setup(t);let finish;s.dialog.showOpenDialog=()=>new Promise(resolve=>finish=resolve);const pending=s.adapter.call('pick',{});assert.equal((await s.adapter.call('list',{})).error.code,'CONFLICT');finish({canceled:true});good(await pending);good(await s.adapter.call('list',{}));
});
test('transfer: a changed independent backup blocks retry rather than silently replacing it',async t=>{
 const s=setup(t),p=await preview(s),real=s.time.migration,request=bound(p);
 s.time.migration={...real,execute:()=>({ok:false,error:{code:'INTERNAL',message:'模拟备份后提交失败'}})};
 assert.equal((await s.adapter.call('apply',request)).ok,false);
 const batch=good(await s.adapter.call('get',{id:p.id}));assert.ok(fs.existsSync(batch.backup.path));fs.appendFileSync(batch.backup.path,'synthetic tamper');s.time.migration=real;
 assert.equal((await s.adapter.call('apply',request)).error.code,'VALIDATION_ERROR');assert.equal(snapshot(s.time).state,null);assert.equal(fs.readdirSync(path.dirname(batch.backup.path)).filter(n=>n.endsWith('.sqlite')).length,1);
});
