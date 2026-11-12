import clock from '../shared/calendar-clock.cjs';
export function mountCalendarClock(calendar,{snapshot,onDayChange}) {
  let lastDate=clock.localDate(new Date());const located=new Set();
  function value() {
    const axis=calendar.querySelector('.calendar-axis');
    return {axis,time:axis?clock.currentTime(snapshot()?.dates,Number(axis.dataset.start),new Date()):null};
  }
  function draw() {
    const {axis,time}=value();let line=calendar.querySelector('.calendar-now');
    for(const node of calendar.querySelectorAll('.calendar-days [data-day]'))node.classList.toggle('today',node.dataset.day===clock.localDate(new Date()));
    if(!time?.visible){line?.remove();return;}
    if(!line){line=document.createElement('div');line.className='calendar-now';line.setAttribute('role','img');const label=document.createElement('span');line.append(label);axis.append(line);}
    line.style.top=`${time.top}px`;line.setAttribute('aria-label',`现在时间 ${time.date} ${time.label}`);line.querySelector('span').textContent=time.label;
  }
  function locate() {
    const {axis,time}=value(),scroll=calendar.querySelector('.calendar-scroll');
    if(!time||!scroll?.clientHeight||!scroll.getClientRects().length)return false;
    const header=calendar.querySelector('.calendar-days');
    scroll.scrollTop=Math.max(0,time.top-Math.min(120,Math.max(0,(scroll.clientHeight-header.offsetHeight)/3)));
    const lane=calendar.querySelectorAll('.calendar-lane')[time.day].getBoundingClientRect(),view=scroll.getBoundingClientRect();
    if(lane.left<view.left+50)scroll.scrollLeft+=lane.left-view.left-50;
    else if(lane.right>view.right)scroll.scrollLeft+=lane.right-view.right+8;
    return true;
  }
  function firstLocate() {
    const id=snapshot()?.state?.semester.id;if(!id||located.has(id))return;
    if(locate())located.add(id);
  }
  function tick() {
    const date=clock.localDate(new Date());draw();
    if(date!==lastDate){lastDate=date;onDayChange();}
  }
  const timer=setInterval(tick,30000),visible=()=>{if(!document.hidden)tick();};
  const observer=new ResizeObserver(firstLocate);observer.observe(calendar);
  window.addEventListener('focus',tick);document.addEventListener('visibilitychange',visible);
  return {afterPaint(){draw();firstLocate();},locate,dispose(){clearInterval(timer);observer.disconnect();window.removeEventListener('focus',tick);document.removeEventListener('visibilitychange',visible);}};
}
