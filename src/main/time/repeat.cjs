const {object,date,integer,check,addDays,weekday,minute,normalize,PERIODS}=require('./rules.cjs');
const {toTimePatch}=require('../../shared/time-entry.cjs');
const clock=n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
function repeatPlan(input) {
  object(input,['title','category','important','startDate','startTime','durationMinutes','weeks','mode','weekdays'],'repeat plan');
  date(input.startDate);integer(input.weeks,1,30,'weeks');integer(input.durationMinutes,1,1440,'durationMinutes');
  check(['daily','weekly'].includes(input.mode),'Invalid repeat mode');
  check(Array.isArray(input.weekdays)&&input.weekdays.length<=7,'Invalid weekdays');
  for(const day of input.weekdays)integer(day,0,6,'weekday');
  check(new Set(input.weekdays).size===input.weekdays.length,'Duplicate weekdays');
  check(input.mode!=='weekly'||input.weekdays.length>0,'请选择至少一个星期');
  const start=minute(input.startTime),end=start+input.durationMinutes;
  check(start<1440&&end<=1440,'结束时间不能超过 24:00');
  const parent=normalize('todo',{title:input.title,category:input.category,important:input.important,
    importance:input.important?5:3,todoType:'routine',dueDate:null});
  const endDate=addDays(input.startDate,input.weeks*7-1);
  date(endDate);
  const dates=Array.from({length:input.weeks*7},(_,i)=>addDays(input.startDate,i))
    .filter(day=>input.mode==='daily'||input.weekdays.includes(weekday(day)));
  return {parent,from:input.startDate,to:endDate,dates,time:toTimePatch({timeMode:'minute',startTime:input.startTime,endTime:clock(end)},PERIODS)};
}
module.exports={repeatPlan};
