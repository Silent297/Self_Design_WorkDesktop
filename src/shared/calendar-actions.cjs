const {toTimePatch}=require('./time-entry.cjs');
const clock=n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
function scheduleStatusPatch(item,field) {
  if(!['done','failed'].includes(field))throw Error('Unsupported schedule status');
  const value=!item[field];
  return {[field]:value,...(value?{[field==='done'?'failed':'done']:false}:{})};
}
function copyScheduleChange(source,range,date,periods,id) {
  return {entityType:'schedule',entityId:id,op:'create',after:{todoId:source.todoId,date,
    ...toTimePatch({timeMode:'minute',startTime:clock(range.start),endTime:clock(range.end)},periods),
    done:Boolean(source.done),important:Boolean(source.important),failed:false}};
}
module.exports={scheduleStatusPatch,copyScheduleChange};
