const {test}=require('node:test'),assert=require('node:assert/strict');
const {currentTime,localDate}=require('../../src/shared/calendar-clock.cjs');
const dates=['2026-11-09','2026-11-10','2026-11-11','2026-11-12','2026-11-13','2026-11-14','2026-11-15'];
test('calendar clock: uses local calendar date and minute geometry',()=>{
 const now=new Date(2026,10,12,10,15,59);assert.equal(localDate(now),'2026-11-12');
 assert.deepEqual(currentTime(dates,420,now),{date:'2026-11-12',day:3,minute:615,label:'10:15',visible:true,top:175.5});
 assert.equal(currentTime(dates,0,now).top,553.5);
});
test('calendar clock: time range starts inclusively and midnight is the new day',()=>{
 assert.equal(currentTime(dates,420,new Date(2026,10,12,6,59)).visible,false);
 assert.equal(currentTime(dates,420,new Date(2026,10,12,7)).top,0);
 const late=currentTime(dates,420,new Date(2026,10,12,23,59));assert.equal(late.label,'23:59');assert.ok(late.top<918);
 const next=currentTime(dates,0,new Date(2026,10,13,0));assert.equal(next.day,4);assert.equal(next.label,'00:00');assert.equal(next.top,0);
});
test('calendar clock: wrong weeks, missing settings and invalid clock do not invent a line',()=>{
 assert.equal(currentTime([],420,new Date(2026,10,12)),null);assert.equal(currentTime(dates,420,new Date(2026,10,16)),null);
 assert.equal(currentTime(dates,420,new Date(NaN)),null);assert.equal(currentTime(dates,1440,new Date(2026,10,12)),null);
});
