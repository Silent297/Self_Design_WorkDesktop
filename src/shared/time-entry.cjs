// Form-to-contract conversion. The period table always comes from the time service.
function minute(value) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(value)) throw Error('请输入有效时间（HH:mm）');
  return Number(value.slice(0,2))*60+Number(value.slice(3));
}
function coveringPeriods(startTime,endTime,periods) {
  const start=minute(startTime),end=minute(endTime);
  if(start>=end)throw Error('结束时间须晚于开始时间');
  const ranges=periods.map(([a,b])=>[minute(a),minute(b)]);
  const hits=ranges.flatMap(([a,b],i)=>start<b&&a<end?[i+1]:[]);
  if(hits.length)return [hits[0],hits.at(-1)];
  // A gap (e.g. lunchtime) uses the closest period for compatibility only.
  // The complete custom time pair remains authoritative and is never snapped.
  const distances=ranges.map(([a,b])=>Math.max(a-end,start-b,0));
  const closest=distances.indexOf(Math.min(...distances))+1;
  return [closest,closest];
}
function toTimePatch(fields,periods) {
  if(fields.timeMode==='period') {
    const startPeriod=Number(fields.startPeriod),endPeriod=Number(fields.endPeriod);
    if(!Number.isInteger(startPeriod)||!Number.isInteger(endPeriod)||startPeriod<1||endPeriod<startPeriod||endPeriod>periods.length)throw Error('请选择递增的有效节次');
    return {startPeriod,endPeriod,startTime:null,endTime:null};
  }
  const [startPeriod,endPeriod]=coveringPeriods(fields.startTime,fields.endTime,periods);
  return {startPeriod,endPeriod,startTime:fields.startTime,endTime:fields.endTime};
}
module.exports={coveringPeriods,toTimePatch};
