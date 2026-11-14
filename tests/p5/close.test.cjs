const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {createCloseGate}=require('../../src/main/agent/close-gate.cjs');
const {workerPath}=require('../../src/main/agent/owned-host.cjs');
test('window completion waits for resources, and repeated close shares the barrier',async()=>{
 let release,calls=0,finished=0;const gate=createCloseGate({close:()=>{calls++;return new Promise(r=>release=r);},finished:()=>finished++,failed:()=>assert.fail()});
 const first=gate.request();await gate.request();assert.equal(gate.pending,true);assert.equal(finished,0);assert.equal(calls,1);release();await first;assert.equal(finished,1);
});
test('failed resource cleanup retains window and permits retry',async()=>{
 let calls=0,finished=0,failed=0;const gate=createCloseGate({close:async()=>{if(!calls++)throw Error();},finished:()=>finished++,failed:()=>failed++});
 await gate.request();assert.equal(finished,0);assert.equal(failed,1);assert.equal(gate.pending,false);await gate.request();assert.equal(finished,1);
});
test('packaged worker uses physical unpacked entry; development path stays intact',()=>{
 assert.equal(workerPath(path.join('C:/app/resources/app.asar/src/main/agent')),path.join('C:/app/resources/app.asar.unpacked/src/main/agent/host-worker.cjs'));
 assert.equal(workerPath(path.join('C:/app/src/main/agent')),path.join('C:/app/src/main/agent/host-worker.cjs'));
});
