const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url'),{createHash,randomUUID}=require('node:crypto');
const {providerConfig}=require('../../src/main/agent/model-config.cjs');
const EXE='D:/DSHDesktop/Official/DeepSeek Harness.exe',archive='D:/DSHDesktop/Official/resources/app.asar';
(async()=>{
 if(process.argv.includes('--child')){
  require('node:net').Socket.prototype.connect=()=>{throw Error('NETWORK_DENIED');};globalThis.fetch=async()=>{throw Error('NETWORK_DENIED');};
  const {Config}=await import(pathToFileURL(path.join(archive,'dsh/node_modules/@deepseek-ai/dsh-llm-pi-ai/lib/index.js')).href);
  const input=providerConfig({baseURL:'https://model.invalid/v1',model:'test-model',apiKey:'fake-validation-only',contextWindow:32768,maxTokens:2048});
  const routes=Config(input).providers.get();
  if(routes['workbench-model'].apiKeyEnv!=='WORKBENCH_MODEL_KEY'||routes['workbench-model'].models[0].id!=='test-model')throw Error('PROFILE_MISMATCH');
  process.stdout.write(JSON.stringify({pass:true,scope:'Installed official Config schema only; no model requests or real credential'}));return;
 }
 const dir=path.resolve('_work/p5/model-profile-'+Date.now()+'-'+randomUUID().slice(0,8));fs.mkdirSync(dir,{recursive:true});
 const hash=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 if(hash(archive)!=='e1b6f25fa937da98086c3e77af77aa14791105963c4d337a1c42179d232c6915')throw Error('INSTALL_UNSUPPORTED');
 const sources=Object.fromEntries(['src/main/agent/model-config.cjs','scripts/p5/verify-model-profile.cjs'].map(f=>[f,hash(f)]));
 const env=require('../../src/main/agent/owned-host.cjs').environment(dir);for(const name of ['tmp','user','appdata','local','home'])fs.mkdirSync(path.join(dir,name));
 const r=require('node:child_process').spawnSync(EXE,[__filename,'--child'],{env,windowsHide:true,encoding:'utf8',timeout:30000});
 let output;try{output=JSON.parse(r.stdout);}catch{}
 const report={pass:r.status===0&&output?.pass===true,sources,status:r.status,scope:output?.scope};
 fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({pass:report.pass,evidence:path.join(dir,'summary.json')}));process.exitCode=report.pass?0:1;
})();
