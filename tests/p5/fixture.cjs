const http=require('node:http'),{createHash}=require('node:crypto');
const event=(seq,role,body)=>({type:'event',event:{seq,type:role+'/message',data:{message:{content:[{type:'text',text:body}]}}}});
async function fixture(){
 const requests=[],sockets=new Set(),peers=new Set();let mode='normal';
 const records=[event(0,'user','更早的合成问题'),event(1,'assistant','更早的合成回答'),event(2,'user','合成问题 <img src=x onerror="window.injected=1">'),event(3,'assistant','合成回答：等待下一阶段启用受控续聊。')];
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname==='/connect'){if(url.searchParams.get('token')!=='fixture-token'){res.writeHead(401);res.end();return;}res.writeHead(302,{'set-cookie':'fixture=lease; HttpOnly; SameSite=Strict','location':'/'});res.end();return;}
  if(req.headers.cookie!=='fixture=lease'||!peers.size){res.writeHead(401);res.end();return;}
  let body='';for await(const part of req)body+=part;let rpc;try{rpc=JSON.parse(body);}catch{res.writeHead(400);res.end();return;}
  requests.push({method:rpc.method,args:rpc.payload.args});
  if(mode==='unauthorized'){res.writeHead(401);res.end();return;}
  if(mode==='oversize'){res.end('x'.repeat(2*1024*1024+1));return;}
  const q=rpc.payload.args.request;let value;
  if(rpc.method==='session/list')value={items:[{sessionId:'session-one',cwd:'C:/synthetic',running:false,projections:{values:{title:'合成会话一'}}},{sessionId:'session-two',cwd:'C:/synthetic',running:true,projections:{values:{title:'<script>合成会话二</script>'}}}]};
  else if(rpc.method==='session/projections')value={kind:'sequenced',asOfSeq:3,values:{}};
  else if(rpc.method==='session/page')value={records:q.beforeSeq===undefined?records.slice(2):records.slice(0,2),hasMore:q.beforeSeq===undefined};
  else{res.end(JSON.stringify({result:{ok:false,error:{code:'arbitrary-error',message:'credential=do-not-export'}}}));return;}
  if(mode==='malformed')value={arbitrary:'bad'};
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({result:{ok:true,value}}));
 });
 server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
 server.on('upgrade',(req,socket)=>{
  if(req.url!=='/api/remote.mux'||req.headers.cookie!=='fixture=lease'){socket.destroy();return;}
  const accept=mode==='bad-upgrade'?'incorrect':createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');peers.add(socket);socket.on('error',()=>{});socket.on('close',()=>peers.delete(socket));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {url:`http://127.0.0.1:${server.address().port}/?token=fixture-token`,requests,peers,setMode:value=>{mode=value;},close:async()=>{for(const s of sockets)s.destroy();await new Promise(resolve=>server.close(resolve));}};
}
module.exports={fixture,event};
