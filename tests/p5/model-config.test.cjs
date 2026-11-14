const {test}=require('node:test'),assert=require('node:assert/strict');
const {createModelConfig,providerConfig,validate}=require('../../src/main/agent/model-config.cjs');
const fixture=()=>({baseURL:'https://model.invalid/v1/',model:'sample-model',apiKey:'fake-private-key',contextWindow:32768,maxTokens:2048});
test('model configuration snapshots never return the API key and clearing removes handoff',()=>{
 const c=createModelConfig();assert.equal(c.snapshot().configured,false);assert.equal(c.call('configure',fixture()).ok,true);assert.ok(!JSON.stringify(c.snapshot()).includes('fake-private-key'));assert.equal(c.forWorker().apiKey,'fake-private-key');const copy=c.forWorker();copy.apiKey='changed';assert.equal(c.forWorker().apiKey,'fake-private-key');c.call('clear');assert.equal(c.forWorker(),null);
});
test('invalid endpoint, secret-bearing URL and excess fields preserve prior configuration',()=>{
 const c=createModelConfig();c.call('configure',fixture());for(const patch of [{baseURL:'http://model.invalid'},{baseURL:'https://user:password@model.invalid'},{baseURL:'https://model.invalid/?token=secret'},{baseURL:'https://model.invalid/#key'},{extra:true},{apiKey:'bad\nheader'},{maxTokens:40000}]){const r=c.call('configure',{...fixture(),...patch});assert.equal(r.ok,false);assert.equal(r.data.model,'sample-model');assert.ok(!JSON.stringify(r).includes('secret'));}
});
test('provider profile declares exact model, credential reference and no inline secret',()=>{
 const p=providerConfig(fixture()).providers['workbench-model'];assert.equal(p.api,'openai-completions');assert.equal(p.baseURL,'https://model.invalid/v1');assert.equal(p.apiKeyEnv,'WORKBENCH_MODEL_KEY');assert.equal(p.models[0].id,'sample-model');assert.ok(!JSON.stringify(p).includes('fake-private-key'));assert.equal(validate({...fixture(),apiKey:' fake-private-key '}).apiKey,'fake-private-key');
});
test('model config IPC cannot expose internal handoff or accept malformed status inputs',()=>{
 const c=createModelConfig();c.call('configure',fixture());for(const [m,i]of [['forWorker',{}],['status',{reveal:true}],['clear',[]],['configure',null]]){assert.equal(c.call(m,i).ok,false);assert.equal(c.snapshot().configured,true);}
});
