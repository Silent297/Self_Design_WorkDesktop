const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {defaults,validate}=require('../../src/shared/time-view.cjs');
const {createTimeViewPreferences}=require('../../src/main/time-view-preferences.cjs');
test('time view: enums and strict schema reject file paths and unknown fields',()=>{
  for(const value of [null,[],{}, {...defaults(),version:2},{...defaults(),todoType:'bad'},{...defaults(),sortBy:'bad'},{...defaults(),gridMode:'bad'},{...defaults(),path:'secret'}])assert.throws(()=>validate(value));
  for(const todoType of ['normal','routine','undated'])for(const sortBy of ['priority','urgency','importance'])for(const gridMode of ['halfhour','period'])assert.deepEqual(validate({version:1,todoType,sortBy,gridMode}),{version:1,todoType,sortBy,gridMode});
});
test('time view: round trip and invalid writes do not touch other preferences or business',()=>{
  const directory=path.resolve('_work/p3',`time-view-${randomUUID()}`),prefs=createTimeViewPreferences(directory);
  assert.deepEqual(prefs.read(),{state:defaults(),recovered:false});
  const state={version:1,todoType:'undated',sortBy:'urgency',gridMode:'period'};prefs.write(state);
  fs.writeFileSync(path.join(directory,'layout.json'),'unchanged');
  assert.deepEqual(createTimeViewPreferences(directory).read().state,state);
  assert.throws(()=>prefs.write({...state,filename:'other'}));assert.deepEqual(prefs.read().state,state);
  assert.equal(fs.readFileSync(path.join(directory,'layout.json'),'utf8'),'unchanged');
  prefs.write(defaults());assert.deepEqual(prefs.read().state,defaults());
  assert.deepEqual(fs.readdirSync(directory).sort(),['layout.json','time-view.json']);
});
test('time view: corrupt and unsupported files are preserved before defaults',()=>{
  for(const raw of ['{broken',JSON.stringify({...defaults(),version:2})]){
    const directory=path.resolve('_work/p3',`time-view-corrupt-${randomUUID()}`);fs.mkdirSync(directory,{recursive:true});
    fs.writeFileSync(path.join(directory,'time-view.json'),raw);
    const prefs=createTimeViewPreferences(directory);assert.deepEqual(prefs.read(),{state:defaults(),recovered:true});
    const backup=fs.readdirSync(directory).find(name=>name.startsWith('time-view.json.invalid-'));assert.equal(fs.readFileSync(path.join(directory,backup),'utf8'),raw);
    assert.deepEqual(prefs.read(),{state:defaults(),recovered:false});
  }
});
