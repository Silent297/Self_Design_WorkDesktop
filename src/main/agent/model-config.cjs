const fail = () => { throw Object.assign(Error('INVALID_MODEL_CONFIG'),{code:'INVALID_MODEL_CONFIG'}); };
function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).sort().join(',') !== 'apiKey,baseURL,contextWindow,maxTokens,model') fail();
  if (typeof input.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(input.model)) fail();
  if (typeof input.apiKey !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(input.apiKey.trim())) fail();
  if (typeof input.baseURL !== 'string' || input.baseURL.length > 1024) fail();
  let url; try { url = new URL(input.baseURL); } catch { fail(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.hostname || /[\s\\]/.test(input.baseURL)) fail();
  if (!Number.isSafeInteger(input.contextWindow) || input.contextWindow < 1024 || input.contextWindow > 2000000
    || !Number.isSafeInteger(input.maxTokens) || input.maxTokens < 1 || input.maxTokens > input.contextWindow) fail();
  return Object.freeze({model:input.model,baseURL:url.href.replace(/\/$/,''),contextWindow:input.contextWindow,maxTokens:input.maxTokens,apiKey:input.apiKey.trim()});
}
// Only explicit OpenAI-compatible chat-completions routes for this first batch.
function providerConfig(value) {
  const c=validate(value);
  return {providers:{'workbench-model':{api:'openai-completions',baseURL:c.baseURL,apiKeyEnv:'WORKBENCH_MODEL_KEY',models:[{id:c.model,input:['text'],contextWindow:c.contextWindow,maxTokens:c.maxTokens}],transport:'sse',timeoutMs:60000,streamIdleTimeoutMs:60000,retryPolicy:{mode:'normal',maxRetries:0}}}};
}
function createModelConfig() {
  let value;
  const snapshot=()=>value?{configured:true,model:value.model,baseURL:value.baseURL,contextWindow:value.contextWindow,maxTokens:value.maxTokens,hasKey:true}:{configured:false,hasKey:false};
  return {snapshot,
    // Main-process internal handoff only; never expose through IPC.
    forWorker:()=>value?structuredClone(value):null,
    call(method,input={}) {
      try {
        if(method==='configure')value=validate(input);
        else if(['status','clear'].includes(method)){if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length)fail();if(method==='clear')value=undefined;}
        else fail();
        return {ok:true,data:snapshot()};
      }catch{return {ok:false,error:{code:'INVALID_MODEL_CONFIG'},data:snapshot()};}
    },
  };
}
module.exports={validate,providerConfig,createModelConfig};
