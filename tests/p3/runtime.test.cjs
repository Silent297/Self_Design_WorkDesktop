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
