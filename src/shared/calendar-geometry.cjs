// Geometry only. Business conflict/holiday rules remain in the main service.
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
function hit(rect,x,y,axisStart=420) {
  if(![rect.left,rect.top,rect.width,rect.height,x,y,axisStart].every(Number.isFinite)
    ||rect.width<=0||rect.height<=0||axisStart<0||axisStart>=1440
    ||x<rect.left||x>=rect.left+rect.width||y<rect.top||y>=rect.top+rect.height)return null;
  return {day:Math.floor((x-rect.left)/rect.width*7),minute:axisStart+(y-rect.top)/rect.height*(1440-axisStart)};
}
function selection(a,b) {
  if(!a||!b||a.day!==b.day)return null;
  return {day:a.day,start:Math.floor(Math.min(a.minute,b.minute)/30)*30,end:Math.min(1440,(Math.floor(Math.max(a.minute,b.minute)/30)+1)*30)};
}
function move(range,point,axisStart=420) {
  if(!point)return null;const duration=range[1]-range[0];
  if(duration<=0||duration>1440-axisStart)return null;
  const start=clamp(Math.floor(point.minute/30)*30,axisStart,1440-duration);
  return {day:point.day,start,end:start+duration};
}
function resize(range,point,day,edge,axisStart=420) {
  if(!point||point.day!==day||!['start','end'].includes(edge))return null;
  const minute=Math.round(point.minute/30)*30;
  return {day,start:edge==='start'?clamp(minute,axisStart,range[1]-1):range[0],end:edge==='end'?clamp(minute,range[0]+1,1440):range[1]};
}
module.exports={hit,selection,move,resize};
