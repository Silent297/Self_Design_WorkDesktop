const {AsyncLocalStorage}=require('node:async_hooks');
const fail=()=>{throw Object.assign(Error('HOST_NETWORK_DENIED'),{code:'HOST_NETWORK_DENIED'});};
function installModelNetwork(baseURL,fetchImpl=globalThis.fetch) {
 const net=require('node:net'),scope=new AsyncLocalStorage(),connect=net.Socket.prototype.connect;
 const stats={requests:0};
 const endpoint=baseURL?new URL(baseURL.replace(/\/$/,'')+'/chat/completions'):null;
 const endpointPort=endpoint?.port||(endpoint?.protocol==='http:'?'80':'443');
 net.Server.prototype.listen=fail;
 net.Socket.prototype.connect=function(...args){
  const options=Array.isArray(args[0])?args[0][0]:args[0];
  if(!scope.getStore()||!endpoint||typeof options!=='object'||String(options.port)!==endpointPort||options.host!==endpoint.hostname)fail();
  return connect.apply(this,args);
 };
 globalThis.fetch=async(input,init)=>{
  let req;try{req=new Request(input,init);}catch{fail();}
  if(!endpoint||req.url!==endpoint.href||req.method!=='POST')fail();
  stats.requests++;
  let response;try{response=await scope.run(true,()=>fetchImpl(new Request(req,{redirect:'manual'})));}catch{if(req.signal.aborted)throw new DOMException('Aborted','AbortError');fail();}
  if(response.status>=300&&response.status<400){await response.body?.cancel();fail();}
  if(response.status>=400){const status=response.status;await response.body?.cancel();return new Response(JSON.stringify({error:{message:'Model request failed',type:'workbench_model_error'}}),{status,headers:{'content-type':'application/json'}});}
  return response;
 };
 return stats;
}
module.exports={installModelNetwork};
