const {test}=require('node:test'),assert=require('node:assert/strict');
const {launchAddress,connectGateway}=require('../../src/main/agent/gateway-peer.cjs');
const {createDesktopAgent}=require('../../src/main/agent/desktop-agent.cjs');
const {fixture,event}=require('./fixture.cjs');
test('only an explicit exact loopback launch URL is accepted',()=>{
 assert.equal(launchAddress('http://127.0.0.1:1234/?token=a').port,'1234');
 for(const x of ['http://example.com/?token=a','https://127.0.0.1:1234/?token=a','http://localhost:1234/?token=a','http://127.0.0.1:1234/?token=a&next=x','http://user:p@127.0.0.1:1234/?token=a','http://127.0.0.1:1234/a?token=a','http://127.0.0.1:1234/?token=a#x','http://127.0.0.1:1234/?token=a&token=b','file:///a'])assert.throws(()=>launchAddress(x),{code:'INVALID_ADDRESS'});
});
test('real HTTP auth and lease read only list/projections/page; no arbitrary RPC escapes',async t=>{
 const f=await fixture();t.after(()=>f.close());const p=await connectGateway(f.url);t.after(()=>p.close());
 assert.equal((await p.call('session/list',{_request:{}})).items.length,2);
 for(const method of ['session/prompt','session/cancel','session/follow','session/create','shell/run'])await assert.rejects(p.call(method,{}),{code:'PERMISSION_DENIED'});
 assert.deepEqual(f.requests.map(r=>r.method),['session/list']);
});
test('authentication failures are fixed codes, not token/remote-message errors',async t=>{
 const f=await fixture();t.after(()=>f.close());await assert.rejects(connectGateway(f.url.replace('fixture-token','wrong')),e=>e.code==='AUTH_FAILED'&&!e.message.includes('wrong'));
 const p=await connectGateway(f.url);t.after(()=>p.close());f.setMode('unauthorized');await assert.rejects(p.call('session/list',{}),{code:'AUTH_FAILED'});
});
test('oversized responses are rejected before JSON projection',async t=>{
 const f=await fixture();t.after(()=>f.close());const p=await connectGateway(f.url);t.after(()=>p.close());f.setMode('oversize');await assert.rejects(p.call('session/list',{}),{code:'RESPONSE_LIMIT'});
});
test('selected history keeps a fixed upper cursor while loading older pages',async t=>{
 const f=await fixture();t.after(()=>f.close());const a=createDesktopAgent();t.after(()=>a.dispose());
 assert.equal((await a.call('connect',{url:f.url})).ok,true);assert.equal(a.snapshot().selected,null);
 assert.deepEqual(f.requests.map(r=>r.method),['session/list']);
 assert.equal((await a.call('select',{id:'session-one'})).ok,true);assert.deepEqual(a.snapshot().messages.map(m=>m.seq),[2,3]);assert.equal(a.snapshot().hasMore,true);
 assert.equal((await a.call('older')).ok,true);assert.deepEqual(a.snapshot().messages.map(m=>m.seq),[0,1,2,3]);assert.equal(a.snapshot().hasMore,false);
 assert.equal(f.requests.at(-1).args.request.throughSeq,3);assert.equal(f.requests.at(-1).args.request.beforeSeq,2);
 assert.equal((await a.call('refresh')).ok,true);assert.deepEqual(a.snapshot().messages.map(m=>m.seq),[2,3]);
});
test('unlisted sessions and every write/stream method are refused without dispatch',async t=>{
 const f=await fixture();t.after(()=>f.close());const a=createDesktopAgent();t.after(()=>a.dispose());await a.call('connect',{url:f.url});
 const n=f.requests.length;for(const m of ['prompt','cancel','follow','approve','create'])assert.equal((await a.call(m,{})).error.code,'PERMISSION_DENIED');
 assert.equal((await a.call('select',{id:'unlisted'})).error.code,'INVALID_SESSION');assert.equal(f.requests.length,n);assert.equal(a.snapshot().canPrompt,false);
});
test('malformed projection cannot replace a successfully displayed history',async t=>{
 const f=await fixture();t.after(()=>f.close());const a=createDesktopAgent();t.after(()=>a.dispose());await a.call('connect',{url:f.url});await a.call('select',{id:'session-one'});const before=a.snapshot().messages;
 f.setMode('malformed');assert.equal((await a.call('select',{id:'session-two'})).ok,false);assert.equal(a.snapshot().selected,'session-one');assert.deepEqual(a.snapshot().messages,before);
});
test('disconnect revokes an in-flight selection and clears private display data',async()=>{
 let release,closed=0;
 const a=createDesktopAgent({connect:async()=>({close(){closed++;},async call(method){if(method==='session/list')return {items:[{sessionId:'s'}]};if(method==='session/projections')return {kind:'sequenced',asOfSeq:0};return await new Promise(resolve=>{release=resolve;});}})});
 await a.call('connect',{url:'not-sent-to-real-host'});const pending=a.call('select',{id:'s'});while(!release)await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await a.call('disconnect')).ok,true);release({records:[event(0,'user','stale')],hasMore:false});assert.equal((await pending).ok,false);assert.equal(a.snapshot().selected,null);assert.deepEqual(a.snapshot().rows,[]);assert.equal(closed,1);
});
test('concurrent actions are busy; credentials never enter public snapshots',async()=>{
 let release;const a=createDesktopAgent({connect:()=>new Promise(resolve=>{release=resolve;})});
 const pending=a.call('connect',{url:'credential=private'});assert.equal((await a.call('connect',{url:'second'})).error.code,'BUSY');
 await a.call('disconnect');release({close(){},call(){throw Error('must not call');}});assert.equal((await pending).ok,false);assert.ok(!JSON.stringify(a.snapshot()).includes('credential'));a.dispose();
});
test('peer closure marks cached history offline without pretending it is current',async t=>{
 const f=await fixture();t.after(()=>f.close());const a=createDesktopAgent();t.after(()=>a.dispose());await a.call('connect',{url:f.url});await a.call('select',{id:'session-one'});
 for(const p of f.peers)p.destroy();for(let i=0;i<30&&a.snapshot().status!=='offline';i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(a.snapshot().status,'offline');assert.equal((await a.call('refresh')).error.code,'DISCONNECTED');assert.equal(a.snapshot().messages.length,2);
});
test('WebSocket lease validates the nonce, masks pong and rejects unsolicited data',async t=>{
 const f=await fixture();t.after(()=>f.close());f.setMode('bad-upgrade');await assert.rejects(connectGateway(f.url),{code:'AUTH_FAILED'});f.setMode('normal');
 let offline=false;const p=await connectGateway(f.url,{onClose:()=>{offline=true;}});t.after(()=>p.close());const socket=[...f.peers].at(-1);
 const pong=new Promise(resolve=>socket.once('data',resolve));socket.write(Buffer.from([0x89]));await new Promise(resolve=>setImmediate(resolve));socket.write(Buffer.from([2,65,66]));const b=await pong;
 assert.equal(b[0],0x8a);assert.equal(b[1],0x82);assert.equal(b[6]^b[2],65);assert.equal(b[7]^b[3],66);
 socket.write(Buffer.from([0x81,1,65]));for(let i=0;i<30&&!offline;i++)await new Promise(resolve=>setTimeout(resolve,10));assert.equal(offline,true);await assert.rejects(p.call('session/list',{}),{code:'DISCONNECTED'});
});
test('a late list receipt cannot make a lost authentication lease look connected',async()=>{
 let closePeer,release;
 const a=createDesktopAgent({connect:async(_url,{onClose})=>{closePeer=onClose;return {close(){onClose();},call:()=>new Promise(resolve=>{release=resolve;})};}});
 const pending=a.call('connect',{url:'synthetic'});while(!release)await new Promise(resolve=>setImmediate(resolve));closePeer();release({items:[{sessionId:'stale'}]});
 assert.equal((await pending).ok,false);assert.notEqual(a.snapshot().status,'connected');assert.deepEqual(a.snapshot().rows,[]);a.dispose();
});
