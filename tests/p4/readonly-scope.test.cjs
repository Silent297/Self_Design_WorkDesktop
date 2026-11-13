const {test}=require('node:test'),assert=require('node:assert/strict');
const {readonlyScope}=require('../../scripts/p4/readonly-scope.cjs');
test('original acceptance guard never invokes writes, full-body search, attachments or out-of-sample reads',async()=>{
 let calls=0;const guard=readonlyScope(async()=>{calls++;return {ok:true,data:{}};},['课程/样本.md']);
 for(const method of ['save','checkpoint','dropDraft','search','resource'])assert.equal((await guard.call({},method,{path:'课程/样本.md',dirty:false})).ok,false);
 for(const p of ['其他.md','../课程/样本.md','课程/../样本.md','C:/课程/样本.md'])for(const method of ['read','inspect'])assert.equal((await guard.call({},method,{path:p})).ok,false);
 assert.equal((await guard.call({},'draft',{dirty:true})).ok,false);assert.equal(calls,0);
});
test('guard permits only sample ancestors and filters unrelated metadata before sending it to the renderer',async()=>{
 const guard=readonlyScope(async()=>({ok:true,data:[{path:'课程',directory:true},{path:'个人',directory:true},{path:'根笔记.md',directory:false}]}),['课程/样本.md']);
 assert.deepEqual((await guard.call({},'list',{path:''})).data,[{path:'课程',directory:true}]);assert.equal((await guard.call({},'list',{path:'个人'})).ok,false);assert.equal((await guard.call({},'read',{path:'课程\\样本.md'})).ok,true);
});
test('Wiki candidates outside the sample never become an apparently unique selected file',async()=>{
 const guard=readonlyScope(async()=>({ok:true,data:{status:'ambiguous',path:null,candidates:['课程/样本.md','个人/样本.md'],truncated:false}}),['课程/来源.md','课程/样本.md']);
 const r=await guard.call({},'resolve',{from:'课程/来源.md',target:'样本',kind:'wiki'});assert.equal(r.data.status,'incomplete');assert.equal(r.data.path,null);assert.deepEqual(r.data.candidates,['课程/样本.md']);
 for(const target of ['https://example.com','../其他.md','个人/其他.md','图.png'])assert.equal((await guard.call({},'resolve',{from:'课程/来源.md',target,kind:'wiki'})).ok,false);
});
