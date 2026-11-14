const fs=require('node:fs'),path=require('node:path'),https=require('node:https'),{spawn,spawnSync}=require('node:child_process'),{createHash,randomUUID}=require('node:crypto');
const dir=path.resolve('_work/p5/model-protocol-'+Date.now()+'-'+randomUUID().slice(0,8));fs.mkdirSync(dir,{recursive:true});
const archiveHash=createHash('sha256').update(fs.readFileSync('D:/DSHDesktop/Official/resources/app.asar')).digest('hex');
if(archiveHash!=='e1b6f25fa937da98086c3e77af77aa14791105963c4d337a1c42179d232c6915')throw Error('INSTALL_UNSUPPORTED');
const files=['scripts/p5/verify-model-protocol.cjs','scripts/p5/model-protocol-child.cjs',...fs.readdirSync('src/main/agent').map(f=>'src/main/agent/'+f)];
const hashes=()=>Object.fromEntries(files.map(f=>[f,createHash('sha256').update(fs.readFileSync(f)).digest('hex')])),sources=hashes();
const key=path.join(dir,'tls-key.pem'),cert=path.join(dir,'tls-cert.pem');
const config=path.join(dir,'openssl.cnf');fs.writeFileSync(config,'[req]\ndistinguished_name=dn\n[dn]\n',{flag:'wx'});
const r=spawnSync('C:/Users/35150/miniconda3/Library/bin/openssl.exe',['req','-config',config,'-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],{windowsHide:true,encoding:'utf8'});fs.writeFileSync(path.join(dir,'certificate.log'),r.stderr||'',{flag:'wx'});if(r.status!==0)throw Error('CERT_GENERATION_FAILED');
let requests=0,badAuth=false;const server=https.createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},async(req,res)=>{
 requests++;badAuth ||= req.headers.authorization!=='Bearer fake-protocol-key-only';let body='';for await(const part of req)body+=part;
 const input=JSON.parse(body),last=input.messages.filter(m=>m.role==='user').at(-1)?.content||'';
 if(last.includes('[error]')){res.writeHead(401,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'fake-protocol-key-only'}}));return;}
 if(last.includes('[redirect]')){res.writeHead(307,{location:'https://example.invalid/stolen'});res.end();return;}
 res.writeHead(200,{'content-type':'text/event-stream'});
 const emit=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason}]})+'\n\n');
 if(last.includes('[guard]')&&input.messages.at(-1).role!=='tool'){emit({role:'assistant',tool_calls:[{index:0,id:'tool-probe',type:'function',function:{name:'workbench_guard_probe',arguments:'{}'}}]});emit({},'tool_calls');}
 else{emit({role:'assistant',content:''});for(const text of last.includes('[slow]')?Array(50).fill('slow '):['测试回答 ','📘']){if(res.destroyed)return;emit({content:text});if(last.includes('[slow]'))await new Promise(r=>setTimeout(r,100));}emit({},'stop');}
 res.end('data: [DONE]\n\n');
});
(async()=>{let child,out='',err='';try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const root=path.join(dir,'owned'),env=require('../../src/main/agent/owned-host.cjs').environment(root);require('../../src/main/agent/host-storage.cjs').owner(root,true,'real-chat');for(const n of ['tmp','user','appdata','local','home'])fs.mkdirSync(path.join(root,n));env.NODE_EXTRA_CA_CERTS=cert;
 child=spawn('D:/DSHDesktop/Official/DeepSeek Harness.exe',[path.resolve('scripts/p5/model-protocol-child.cjs'),root,'https://127.0.0.1:'+server.address().port+'/v1'],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',p=>out+=p);child.stderr.on('data',p=>err+=p);
 const timer=setTimeout(()=>child.kill(),45000);const status=await new Promise(resolve=>child.once('close',resolve));clearTimeout(timer);
 let result;try{result=JSON.parse(out);}catch{}const pass=status===0&&result?.pass&&!badAuth&&requests===6&&JSON.stringify(sources)===JSON.stringify(hashes());
 const report={pass:!!pass,result,requests,badAuth,status,sources,scope:'Official controller and PiAiAdapter over loopback TLS Chat Completions SSE with fake key; no external model, original data or original credentials'};fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});fs.writeFileSync(path.join(dir,'child.log'),out+'\n'+err,{flag:'wx'});console.log(JSON.stringify({pass:report.pass,evidence:path.join(dir,'summary.json'),result}));process.exitCode=pass?0:1;
 }finally{server.closeAllConnections();server.close();}})();
