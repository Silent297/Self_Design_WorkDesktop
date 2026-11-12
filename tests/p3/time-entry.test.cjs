const {test}=require('node:test');
const assert=require('node:assert/strict');
const {coveringPeriods,toTimePatch}=require('../../src/shared/time-entry.cjs');
const {PERIODS,timeRange}=require('../../src/main/time/rules.cjs');
test('time entry: period input uses canonical table and clears custom pair',()=>{
 const patch=toTimePatch({timeMode:'period',startPeriod:'2',endPeriod:'3',startTime:'00:00',endTime:'24:00'},PERIODS);
 assert.deepEqual(timeRange(patch),[520,630]);assert.equal(patch.startTime,null);assert.equal(patch.endTime,null);
});
test('time entry: minute input keeps exact times and maps covering periods',()=>{
 const patch=toTimePatch({timeMode:'minute',startTime:'08:55',endTime:'09:50'},PERIODS);
 assert.deepEqual([patch.startPeriod,patch.endPeriod],[2,3]);assert.deepEqual(timeRange(patch),[535,590]);
});
test('time entry: gaps, midnight and 24:00 do not snap the real time',()=>{
 for(const [startTime,endTime,expected]of [['12:30','13:00',[5,5]],['00:00','00:30',[1,1]],['23:00','24:00',[13,13]]]){
  assert.deepEqual(coveringPeriods(startTime,endTime,PERIODS),expected);
  const patch=toTimePatch({timeMode:'minute',startTime,endTime},PERIODS);assert.equal(patch.startTime,startTime);assert.equal(patch.endTime,endTime);
 }
});
test('time entry: invalid and reversed ranges cannot produce a payload',()=>{
 for(const fields of [{timeMode:'period',startPeriod:'4',endPeriod:'2'},{timeMode:'period',startPeriod:'1',endPeriod:'14'},{timeMode:'minute',startTime:'09:00',endTime:'08:00'},{timeMode:'minute',startTime:'24:30',endTime:'24:00'}])assert.throws(()=>toTimePatch(fields,PERIODS));
});
