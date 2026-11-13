const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {prepare}=require('../../scripts/p3/runtime.cjs');
function fixture(){
 const base=path.resolve('_work/p3/runtime-unit',randomUUID()),runtimeSource=path.join(base,'source'),projectRoot=path.join(base,'project'),storageRoot=path.join(base,'runs');
 fs.mkdirSync(runtimeSource,{recursive:true});fs.writeFileSync(path.join(runtimeSource,'electron.exe'),'synthetic executable, never launched');fs.writeFileSync(path.join(runtimeSource,'version'),'45.2.3');fs.writeFileSync(path.join(runtimeSource,'resource.pak'),'static test bytes');
 for(const name of ['src','dist'])fs.mkdirSync(path.join(projectRoot,name),{recursive:true});fs.writeFileSync(path.join(projectRoot,'src/main.cjs'),'old');fs.writeFileSync(path.join(projectRoot,'dist/index.html'),'synthetic');fs.writeFileSync(path.join(projectRoot,'package.json'),'{}');
 const options={runtimeSource,projectRoot,storageRoot};return {options,run:()=>prepare(options)};
}
test('runtime preparation reuses the executable and keeps app snapshots isolated',()=>{
 const f=fixture(),a=f.run(),before=fs.statSync(a.executablePath);fs.writeFileSync(path.join(f.options.projectRoot,'src/main.cjs'),'new');const b=f.run();assert.equal(a.executablePath,b.executablePath);assert.equal(fs.statSync(b.executablePath).ino,before.ino);assert.notEqual(a.application,b.application);assert.equal(fs.readFileSync(path.join(a.application,'src/main.cjs'),'utf8'),'old');assert.equal(fs.readFileSync(path.join(b.application,'src/main.cjs'),'utf8'),'new');assert.equal(fs.readdirSync(path.join(f.options.storageRoot,'runtimes')).length,1);
});
test('changed installed executable gets a separate cache without mutating the previous runtime',()=>{
 const f=fixture(),a=f.run();fs.writeFileSync(path.join(f.options.runtimeSource,'electron.exe'),'new synthetic executable');const b=f.run();assert.notEqual(a.executablePath,b.executablePath);assert.equal(fs.readFileSync(a.executablePath,'utf8'),'synthetic executable, never launched');
});
test('tampered executable cache fails closed without rewriting source or cached bytes',()=>{
 const f=fixture(),a=f.run();fs.writeFileSync(a.executablePath,'tampered');assert.throws(()=>f.run(),/integrity/);assert.equal(fs.readFileSync(a.executablePath,'utf8'),'tampered');assert.equal(fs.readFileSync(path.join(f.options.runtimeSource,'electron.exe'),'utf8'),'synthetic executable, never launched');
});
test('incomplete runtime cache is preserved and cannot be mistaken for a ready copy',()=>{
 const f=fixture(),a=f.run(),directory=path.dirname(a.executablePath);fs.renameSync(path.join(directory,'complete.json'),path.join(directory,'incomplete.evidence'));assert.throws(()=>f.run(),/Incomplete/);assert.ok(fs.existsSync(path.join(directory,'incomplete.evidence')));
});
test('transient cache publish denial retries the same intact staging tree',()=>{
 const f=fixture(),original=fs.renameSync;let failures=0;
 fs.renameSync=function(from,to){if(String(from).endsWith('.partial')&&failures++<2)throw Object.assign(Error('simulated temporary Windows lock'),{code:'EPERM'});return original(from,to);};
 try{const a=f.run();assert.equal(failures,3);assert.equal(fs.readFileSync(a.executablePath,'utf8'),'synthetic executable, never launched');assert.equal(f.run().executablePath,a.executablePath);}
 finally{fs.renameSync=original;}
});
test('persistent cache publish denial is bounded and preserves evidence without reporting ready',()=>{
 const f=fixture(),original=fs.renameSync;let attempts=0;
 fs.renameSync=function(from,to){if(String(from).endsWith('.partial')){attempts++;throw Object.assign(Error('simulated persistent Windows lock'),{code:'EBUSY'});}return original(from,to);};
 try{assert.throws(()=>f.run(),{code:'EBUSY'});assert.equal(attempts,5);const copies=fs.readdirSync(path.join(f.options.storageRoot,'runtimes'));assert.equal(copies.length,1);assert.ok(copies[0].endsWith('.partial'));assert.ok(fs.existsSync(path.join(f.options.storageRoot,'runtimes',copies[0],'electron.exe')));}
 finally{fs.renameSync=original;}
});
