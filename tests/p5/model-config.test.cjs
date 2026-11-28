const {test}=require('node:test'),assert=require('node:assert/strict');
const {createModelConfig,providerConfig,validate}=require('../../src/main/agent/model-config.cjs');
const { createModelConfigStorage } = require('../../src/main/agent/model-config-storage.cjs');
const fs = require('node:fs');
const path = require('node:path');
function testSettingsFile(t) {
 const root = path.join(__dirname, '../../_work/p5/model-config-tests');
 fs.mkdirSync(root, { recursive: true });
 const dir = fs.mkdtempSync(path.join(root, 'config-'));
 const file = path.join(dir, 'settings.sqlite');
 t.after(() => { fs.rmSync(file, { force: true }); fs.rmdirSync(dir); });
 return file;
}
const fixture=()=>({baseURL:'https://model.invalid/v1/',model:'sample-model',apiKey:'fake-private-key',contextWindow:32768,maxTokens:2048});
test('model configuration snapshots never return the API key and clearing removes handoff',()=>{
 const c=createModelConfig();assert.equal(c.snapshot().configured,false);assert.equal(c.call('configure',fixture()).ok,true);assert.ok(!JSON.stringify(c.snapshot()).includes('fake-private-key'));assert.equal(c.forWorker().apiKey,'fake-private-key');const copy=c.forWorker();copy.apiKey='changed';assert.equal(c.forWorker().apiKey,'fake-private-key');c.call('clear');assert.equal(c.forWorker(),null);
});
test('invalid endpoint, secret-bearing URL and excess fields preserve prior configuration',()=>{
 const c=createModelConfig();c.call('configure',fixture());for(const patch of [{baseURL:'http://model.invalid'},{baseURL:'https://user:password@model.invalid'},{baseURL:'https://model.invalid/?token=secret'},{baseURL:'https://model.invalid/#key'},{extra:true},{apiKey:'bad\nheader'},{maxTokens:40000}]){const r=c.call('configure',{...fixture(),...patch});assert.equal(r.ok,false);assert.equal(r.data.model,'sample-model');assert.ok(!JSON.stringify(r).includes('secret'));}
});
test('plain HTTP model profiles are limited to the IPv4 loopback endpoint',()=>{
 const baseURL='http://127.0.0.1:3425/v1';
 const profile=providerConfig({...fixture(),baseURL:baseURL+'/'});
 assert.equal(profile.providers['workbench-model'].baseURL,baseURL);
 for(const address of ['http://192.168.1.20:3425/v1','http://0.0.0.0:3425/v1',
  'http://localhost:3425/v1','http://127.0.0.1.example.invalid:3425/v1',
  'http://127.0.0.1:3425/v1?token=secret','http://user@127.0.0.1:3425/v1']){
  assert.throws(()=>validate({...fixture(),baseURL:address}),{code:'INVALID_MODEL_CONFIG'},address);
 }
});
test('provider profile declares exact model, credential reference and no inline secret',()=>{
 const p=providerConfig(fixture()).providers['workbench-model'];assert.equal(p.api,'openai-completions');assert.equal(p.baseURL,'https://model.invalid/v1');assert.equal(p.apiKeyEnv,'WORKBENCH_MODEL_KEY');assert.equal(p.models[0].id,'sample-model');assert.ok(!JSON.stringify(p).includes('fake-private-key'));assert.equal(validate({...fixture(),apiKey:' fake-private-key '}).apiKey,'fake-private-key');
});
test('model config IPC cannot expose internal handoff or accept malformed status inputs',()=>{
 const c=createModelConfig();c.call('configure',fixture());for(const [m,i]of [['forWorker',{}],['status',{reveal:true}],['clear',[]],['configure',null]]){assert.equal(c.call(m,i).ok,false);assert.equal(c.snapshot().configured,true);}
});
test('encrypted model list and selection survive restart; stale updates do not clobber saved profiles',t=>{
 const file = testSettingsFile(t);
 // The Electron acceptance test exercises system encryption. This double tests storage calls and transactions.
 const safeStorage={
  isEncryptionAvailable:()=>true,
  getSelectedStorageBackend:()=>'gnome_libsecret',
  encryptString:text=>Buffer.from(text,'utf8').reverse(),
  decryptString:buffer=>Buffer.from(buffer).reverse().toString('utf8'),
 };
 const open=()=>createModelConfig({store:createModelConfigStorage(file,safeStorage)});
 const first=open(),stale=open();
 assert.equal(first.call('save',{name:'First',...fixture()}).ok,true);
 assert.equal(stale.call('save',{name:'Stale',...fixture()}).error.code,'MODEL_CONFIG_CHANGED');
 assert.deepEqual(stale.snapshot().profiles.map(profile=>profile.name),['First']);
 const localURL='http://127.0.0.1:3425/v1';
 assert.equal(first.call('save',{name:'Second',...fixture(),baseURL:localURL,model:'another-model',apiKey:'another-fake-secret'}).ok,true);
 const second=first.snapshot().profiles[1].id;
 assert.equal(first.call('select',{id:second}).ok,true);
 first.dispose();
 const reopened=open();
 assert.equal(reopened.snapshot().activeId,second);
 assert.equal(reopened.forWorker().baseURL,localURL);
 assert.equal(reopened.forWorker().apiKey,'another-fake-secret');
 assert.deepEqual(reopened.snapshot().profiles.map(profile=>profile.name),['First','Second']);
 assert.ok(!fs.readFileSync(file).includes(Buffer.from('another-fake-secret')));
 assert.equal(reopened.call('save',{id:second,name:'Renamed',...fixture(),baseURL:localURL,model:'another-model',apiKey:''}).ok,true);
 assert.equal(reopened.forWorker().apiKey,'another-fake-secret');
 assert.equal(reopened.call('save',{id:second,name:'Other host',...fixture(),baseURL:'https://different.invalid',apiKey:''}).ok,false);
 assert.equal(reopened.forWorker().baseURL,localURL);
 assert.equal(reopened.call('remove',{id:second}).ok,true);
 assert.deepEqual(open().snapshot().profiles.map(profile=>profile.name),['First']);
});
test('model configuration does not write when system encryption is unavailable',t=>{
 const file = testSettingsFile(t);
 const config=createModelConfig({store:createModelConfigStorage(file,{isEncryptionAvailable:()=>false})});
 assert.equal(config.call('save',{name:'Test',...fixture()}).error.code,'MODEL_STORAGE_UNAVAILABLE');
 assert.equal(fs.existsSync(file),false);
 assert.equal(config.snapshot().configured,false);
});
