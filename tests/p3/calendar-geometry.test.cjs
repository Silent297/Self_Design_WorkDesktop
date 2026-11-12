const {test}=require('node:test'),assert=require('node:assert/strict');
const {hit,selection,move,resize}=require('../../src/shared/calendar-geometry.cjs');
test('calendar geometry: visual coordinates support scroll and zoom',()=>{
  const normal={left:150,top:-250,width:700,height:918};
  const a=hit(normal,400,-250+120*.9);assert.equal(a.day,2);assert.equal(Math.round(a.minute),540);
  const b=hit({left:300,top:-500,width:1400,height:1836},800,-500+240*.9);assert.equal(b.day,a.day);assert.equal(Math.round(b.minute),540);
  for(const [x,y]of [[149,0],[850,0],[300,-251],[300,668]])assert.equal(hit(normal,x,y),null);
  assert.equal(hit({...normal,width:0},400,0),null);assert.equal(hit(normal,NaN,0),null);
});
test('calendar geometry: forward/reverse same-day selection includes end cell',()=>{
  const a={day:2,minute:541},b={day:2,minute:599};
  assert.deepEqual(selection(a,b),{day:2,start:540,end:600});assert.deepEqual(selection(b,a),selection(a,b));
  assert.deepEqual(selection({day:0,minute:1435},{day:0,minute:1439}),{day:0,start:1410,end:1440});
  assert.equal(selection(a,{day:3,minute:599}),null);assert.equal(selection(a,null),null);
});
test('calendar geometry: moving preserves arbitrary duration and clamps midnight',()=>{
  assert.deepEqual(move([550,617],{day:5,minute:679}),{day:5,start:660,end:727});
  assert.deepEqual(move([550,617],{day:6,minute:1438}),{day:6,start:1373,end:1440});
  assert.deepEqual(move([1,61],{day:1,minute:2},0),{day:1,start:0,end:60});
  assert.equal(move([0,1440],{day:0,minute:500},420),null);
});
test('calendar geometry: resize keeps opposite edge and day, never inverts',()=>{
  assert.deepEqual(resize([550,617],{day:2,minute:660},2,'end'),{day:2,start:550,end:660});
  assert.deepEqual(resize([550,617],{day:2,minute:200},2,'start'),{day:2,start:420,end:617});
  assert.deepEqual(resize([550,617],{day:2,minute:800},2,'start'),{day:2,start:616,end:617});
  assert.deepEqual(resize([550,617],{day:2,minute:1439},2,'end'),{day:2,start:550,end:1440});
  assert.equal(resize([550,617],{day:3,minute:600},2,'end'),null);
});
