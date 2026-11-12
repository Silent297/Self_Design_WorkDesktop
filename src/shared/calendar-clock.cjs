const localDate=now=>`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
function currentTime(dates,axisStart,now) {
  if(!Number.isFinite(now?.getTime())||!Array.isArray(dates)||!Number.isFinite(axisStart)||axisStart<0||axisStart>=1440)return null;
  const date=localDate(now),day=dates.indexOf(date),minute=now.getHours()*60+now.getMinutes();
  if(day<0)return null;
  return {date,day,minute,label:`${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`,visible:minute>=axisStart,top:(minute-axisStart)*.9};
}
module.exports={localDate,currentTime};
