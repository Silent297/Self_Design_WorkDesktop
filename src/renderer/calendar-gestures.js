import geometry from '../shared/calendar-geometry.cjs';
import timeEntry from '../shared/time-entry.cjs';
import actions from '../shared/calendar-actions.cjs';
const clock=n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
export function mountCalendarGestures(calendar,{context,api,commit,createTodo,createCourse,editSchedule,notice}) {
  let active=null,mode=null,overlay=null,previewTimer=null,previewTicket=0,suppress=false,disposed=false;
  const bar=document.createElement('div');bar.className='calendar-mode';bar.hidden=true;calendar.before(bar);
  function clearActive() {
    const previous=active;active=null;previewTicket++;clearTimeout(previewTimer);overlay?.remove();overlay=null;calendar.classList.remove('gesturing');
    if(previous&&calendar.hasPointerCapture(previous.pointerId))calendar.releasePointerCapture(previous.pointerId);
  }
  function cancel(message='',exit=false) {clearActive();if(exit){mode=null;bar.hidden=true;bar.replaceChildren();}if(message)notice(message);}
  function renderMode() {
    if(!mode)return;
    const text=document.createElement('span');text.textContent=mode.kind==='copy'?`复制「${mode.title}」· ${mode.source.range[1]-mode.source.range[0]} 分钟：点击目标位置放置副本`:`为「${mode.title}」框选排程：点击或拖选同一天的时段`;
    const exit=document.createElement('button');exit.type='button';exit.textContent=mode.kind==='copy'?'退出复制':'退出框选';exit.onclick=()=>cancel('',true);
    bar.replaceChildren(text,exit);bar.hidden=false;
  }
  function metrics() {
    const axis=calendar.querySelector('.calendar-axis'),lanes=calendar.querySelectorAll('.calendar-lane'),scroll=calendar.querySelector('.calendar-scroll');
    if(!axis||lanes.length!==7||!scroll||!scroll.getClientRects().length)return null;
    const a=lanes[0].getBoundingClientRect(),b=lanes[6].getBoundingClientRect(),view=scroll.getBoundingClientRect(),header=calendar.querySelector('.calendar-days').getBoundingClientRect();
    return {axis,rect:{left:a.left,top:a.top,width:b.right-a.left,height:a.height},view,header,axisStart:Number(axis.dataset.start)};
  }
  function point(event,m=metrics()) {
    if(!m||event.clientX<m.view.left||event.clientX>=m.view.right||event.clientY<Math.max(m.view.top,m.header.bottom)||event.clientY>=m.view.bottom)return null;
    return geometry.hit(m.rect,event.clientX,event.clientY,m.axisStart);
  }
  function rangeFor(g,p) {
    let range=g.kind==='move'||g.kind==='copy'?geometry.move((g.item||g.source).range,p,g.axisStart):g.kind==='resize'?geometry.resize(g.item.range,p,g.origin.day,g.edge,g.axisStart):geometry.selection(g.origin,p);
    if(range&&g.kind==='course'){
      const [startPeriod,endPeriod]=timeEntry.coveringPeriods(clock(range.start),clock(range.end),g.data.periods);
      range={...range,startPeriod,endPeriod,start:toMinute(g.data.periods[startPeriod-1][0]),end:toMinute(g.data.periods[endPeriod-1][1])};
    }return range;
  }
  function toMinute(value){return Number(value.slice(0,2))*60+Number(value.slice(3));}
  function timePatch(range,periods){return timeEntry.toTimePatch({timeMode:'minute',startTime:clock(range.start),endTime:clock(range.end)},periods);}
  function candidate(g,range) {
    if(g.kind==='todo')return null; // Parent does not exist until the form is saved.
    if(g.kind==='copy')return actions.copyScheduleChange(g.source,range,g.data.dates[range.day],g.data.periods,g.entityId);
    if(g.kind==='course')return {entityType:'course',entityId:g.entityId,op:'create',after:{name:'框选课程预览',day:range.day,startPeriod:range.startPeriod,endPeriod:range.endPeriod,startTime:null,endTime:null,startWeek:1,endWeek:g.data.state.semester.totalWeeks}};
    return {entityType:'schedule',entityId:g.item?.id||g.entityId,op:g.item?'update':'create',...(g.item?{baseVersion:g.item.version}:{}),after:{...(g.item?{}:{todoId:g.todo.id}),date:g.data.dates[range.day],...timePatch(range,g.data.periods)}};
  }
  function show(g,range,m) {
    if(!overlay){overlay=document.createElement('div');overlay.className='calendar-selection';overlay.setAttribute('role','status');m.axis.append(overlay);}
    overlay.style.gridColumn=`${range.day+2}/${range.day+3}`;overlay.style.top=`${(range.start-g.axisStart)*.9}px`;overlay.style.height=`${Math.max(12,(range.end-range.start)*.9)}px`;
    overlay.textContent=`${clock(range.start)}–${clock(range.end)}`;overlay.classList.remove('conflict');
    const ticket=++previewTicket;clearTimeout(previewTimer);
    const change=candidate(g,range);if(!change)return;
    previewTimer=setTimeout(async()=>{
      try {await api('conflicts',{semesterId:g.data.state.semester.id,candidate:change});}
      catch(error){if(ticket===previewTicket&&active===g&&overlay){overlay.classList.add('conflict');overlay.textContent=`${clock(range.start)}–${clock(range.end)} · ${error.message}`;}}
    },90);
  }
  function start(event) {
    if(event.button!==0||event.isPrimary===false||context().pending||document.querySelector('dialog[open]'))return;
    const m=metrics(),origin=point(event,m),data=context().snapshot;if(!origin||!data?.state)return;
    const block=event.target.closest('.calendar-block');if(block&&!mode&&block.dataset.time!=='schedule-edit')return;
    const item=block&&!mode?data.blocks.find(b=>b.entityType==='schedule'&&b.id===block.dataset.id):null;
    const edge=event.target.closest('[data-resize]')?.dataset.resize;
    const todo=mode?data.state.todos.find(t=>t.id===mode.id):null;
    if(mode&&!todo){cancel('待办已变化，请重新选择。',true);return;}
    active={kind:item?(edge?'resize':'move'):mode?.kind==='copy'?'copy':mode?'schedule':context().gridMode==='period'?'course':'todo',item,todo,source:mode?.source,edge,origin,data,
      entityId:crypto.randomUUID(),key:crypto.randomUUID(),axisStart:m.axisStart,pointerId:event.pointerId,x:event.clientX,y:event.clientY,last:event,moved:false,range:null,width:m.rect.width};
    calendar.setPointerCapture(event.pointerId);calendar.classList.add('gesturing');event.preventDefault();
    if(!item){active.range=rangeFor(active,origin);show(active,active.range,m);}
  }
  function update(event) {
    const g=active;if(!g||g.pointerId!==event.pointerId)return;g.last=event;
    if(Math.hypot(event.clientX-g.x,event.clientY-g.y)>=4)g.moved=true;
    const m=metrics();if(!m||Math.abs(m.rect.width-g.width)>1){cancel('布局已变化，本次操作已取消。');return;}
    const p=point(event,m),range=rangeFor(g,p);g.range=range;
    if(!range){overlay?.remove();overlay=null;previewTicket++;return;}
    if(!g.item||g.moved)show(g,range,m);
  }
  async function finish(event) {
    const g=active;if(!g||g.pointerId!==event.pointerId)return;
    update(event);if(active!==g)return;
    const range=g.range,click=g.item&&!g.moved;clearActive();suppress=true;setTimeout(()=>{suppress=false;},0);
    if(click){setTimeout(()=>editSchedule(g.item),0);return;}
    if(!range)return;
    const binding=g.data.state,date=g.data.dates[range.day];
    if(g.kind==='todo'){setTimeout(()=>{if(!disposed)createTodo({binding,date,range});},0);return;}
    if(g.kind==='course'){setTimeout(()=>{if(!disposed)createCourse({binding,date,range});},0);return;}
    if(g.item&&date===g.item.date&&range.start===g.item.range[0]&&range.end===g.item.range[1])return;
    try {
      await commit({semesterId:binding.semester.id,expectedRevision:binding.revision,idempotencyKey:g.key,changes:[candidate(g,range)]});
      if(g.kind==='schedule'||g.kind==='copy')cancel('',true);
      if(g.kind==='copy')notice('日程副本已创建。');
    }catch(error){notice(g.kind==='copy'?`${error.message}；复制未收到成功回执，请核对日历后重新选择。`:`${error.message}；日程未改动，请重新选择。`);}
  }
  calendar.addEventListener('pointerdown',start);calendar.addEventListener('pointermove',update);calendar.addEventListener('pointerup',finish);
  calendar.addEventListener('pointercancel',()=>cancel());calendar.addEventListener('lostpointercapture',()=>{if(active)cancel();});
  calendar.addEventListener('click',event=>{if(suppress){event.preventDefault();event.stopImmediatePropagation();}},{capture:true});
  const escape=event=>{if(event.key==='Escape'&&(active||mode)){event.preventDefault();cancel('',true);}};
  const layout=event=>{if(event.target.closest('[data-action]'))cancel('',true);};
  const blur=()=>cancel();const resize=()=>cancel();
  document.addEventListener('keydown',escape);document.addEventListener('click',layout,{capture:true});window.addEventListener('blur',blur);window.addEventListener('resize',resize);
  calendar.addEventListener('scroll',()=>{if(active)update(active.last);},{capture:true});
  return {
    enter(todo){
      if(!context().snapshot?.dates?.length){notice('请先在学期设置中填写首周周一，再框选排程。');return;}
      if(mode?.kind!=='copy'&&mode?.id===todo.id){cancel('',true);return;}cancel('',true);mode={id:todo.id,title:todo.title,semesterId:context().snapshot.state.semester.id};renderMode();
    },
    copy(source,binding){
      cancel('',true);const todo=binding.todos.find(t=>t.id===source.todoId);if(!todo)return;
      mode={kind:'copy',id:todo.id,title:todo.title,source,semesterId:binding.semester.id,revision:binding.revision};renderMode();
    },
    beforePaint(data){
      if(active)cancel('数据或视图已变化，本次操作已取消。');
      if(mode&&(data.state?.semester.id!==mode.semesterId||!data.state.todos.some(t=>t.id===mode.id)))cancel('目标待办或学期已变化，已退出框选。',true);
      if(mode?.kind==='copy'&&(data.state.revision!==mode.revision||!data.state.schedules.some(s=>s.id===mode.source.id&&s.version===mode.source.version)))cancel(context().pending?'':'数据已变化，已退出复制，请重新选择来源。',true);
      if(mode&&mode.kind!=='copy'&&Object.values(data.todos).flat().some(t=>t.id===mode.id&&t.todoType!=='routine'&&t.effectiveDone))cancel('目标待办已完成，已退出框选。',true);
    },
    exit:()=>cancel('',true),
    dispose(){disposed=true;cancel('',true);document.removeEventListener('keydown',escape);document.removeEventListener('click',layout,{capture:true});window.removeEventListener('blur',blur);window.removeEventListener('resize',resize);},
  };
}
