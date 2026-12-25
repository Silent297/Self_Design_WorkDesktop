import { createIcons, ChevronLeft, ChevronRight, Pencil, Trash2, Pin, CalendarPlus, Check, Flag, ArrowUp, ArrowDown, Settings, Download, Upload, History, RotateCcw, Archive } from 'lucide';
import { assignment, bindAssignment, mountProjects } from './projects.js';
import { preferencesFields, preferences, planningFields, bindPlanning, planningPatch, planningRow } from './time-planning.js';
import { duration, progressRow, showReschedule } from './time-execution.js';
import { attachTimeWheel } from './time-wheel.js';
import categoryModel from '../shared/todo-category.cjs';
import timeEntry from '../shared/time-entry.cjs';
import todoInput from '../shared/todo-input.cjs';
import timeView from '../shared/time-view.cjs';
import selectionCreate from '../shared/selection-create.cjs';
import { mountCalendarGestures } from './calendar-gestures.js';
import { mountContextMenu } from './context-menu.js';
import calendarActions from '../shared/calendar-actions.cjs';
import { mountCalendarClock } from './calendar-clock.js';
import calendarClock from '../shared/calendar-clock.cjs';
import { mountTransfers } from './transfer-ui.js';
const icons = { ChevronLeft, ChevronRight, Pencil, Trash2, Pin, CalendarPlus, Check, Flag, ArrowUp, ArrowDown, Settings, Download, Upload, History, RotateCcw, Archive };
const escape = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today = () => calendarClock.localDate(new Date());
const clock = n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
const days=['周一','周二','周三','周四','周五','周六','周日'];
const categoryInfo = key => categoryModel.describe(key) || categoryModel.describe('homework');
function categoryBadge(key) {
  const {name, color} = categoryInfo(key);
  return `<span class="category-badge" style="--category-color:${color}">${escape(name)}</span>`;
}
function bindCategory(form) {
  const picker = form.querySelector('.category-picker');
  if (!picker) return;
  const choice = form.elements.category;
  const color = picker.querySelector('[type=color]');
  const name = picker.querySelector('[type=text]');
  function sync() {
    const custom = choice.value === 'new';
    name.hidden = name.disabled = !custom;
    if (!custom) color.value = categoryInfo(choice.value).color;
  }
  choice.addEventListener('change', sync);
  color.oninput = name.oninput = () => choice.dispatchEvent(new Event('input', {bubbles:true}));
  form.addEventListener('formdata', ({formData}) => {
    const selected = categoryInfo(choice.value);
    if (choice.value === 'new' || color.value !== selected.color) {
      formData.set('category', `custom:${color.value}:${choice.value === 'new' ? name.value.trim() : selected.name}`);
    }
  });
  sync();
  return sync;
}
const button=(action,label,id='',glyph='',disabled=false,variant='')=>`<button type="button" data-time="${action}" data-id="${id}" title="${escape(label)}" aria-label="${escape(label)}" ${disabled?'disabled':''} class="${[glyph?'icon-button':'',variant].filter(Boolean).join(' ')}">${glyph?`<i data-lucide="${glyph}" aria-hidden="true"></i>`:escape(label)}</button>`;
const input=(name,label,type,value='',attrs='')=>`<label>${label}<input name="${name}" aria-label="${label}" type="${type}" value="${escape(value)}" ${attrs}></label>`;
const select=(name,label,options,value)=>`<label>${label}<select name="${name}" aria-label="${label}">${Object.entries(options).map(([id,text])=>`<option value="${escape(id)}" ${String(id)===String(value)?'selected':''}>${escape(text)}</option>`).join('')}</select></label>`;
export function mountTime(calendarBody,todoBody,notes,showNotes) {
  calendarBody.classList.add('time-body'); todoBody.classList.add('time-body');
  let snapshot=null, semesterId, week, type='normal', sortBy='priority', generation=0, pending=false, gridMode='halfhour';
  let disposed=false, dialogState=null, dragState=null, parseTimer=null, viewQueue=Promise.resolve();
  const calendar=document.createElement('div'), todos=document.createElement('div');
  calendar.className=todos.className='time-module'; calendarBody.replaceChildren(calendar); todoBody.replaceChildren(todos);
  const notice=document.createElement('p'); notice.className='time-notice'; notice.setAttribute('role','status');
  calendar.before(notice);
  const dialog=document.createElement('dialog'); dialog.className='time-dialog'; document.body.append(dialog);
  const api=async(method,input)=>{
    const result=await window.workbench.time(method,input);
    if(!result.ok) { const error=new Error(`${result.error.message || '操作失败'} (${result.error.code})`); error.code=result.error.code; throw error; }
    return result.data;
  };
  const fail=error=>{ notice.textContent=error.message; };
  const contextMenu=mountContextMenu();
  const transfers=mountTransfers({dialog,form:(title,fields,onSave,extra,submitLabel)=>form(title,fields,onSave,extra,submitLabel,null),isBusy:()=>pending,setBusy:value=>pending=value,refresh:async()=>{semesterId=undefined;week=undefined;await refresh();},notice,currentSemester:()=>semesterId});
  const nowIndicator=mountCalendarClock(calendar,{snapshot:()=>snapshot,onDayChange:()=>refresh()});
  const gestures=mountCalendarGestures(calendar,{
    context:()=>({snapshot,pending,gridMode}),api,commit:async input=>{try{return await write('mutate',input);}catch(error){await refresh();throw error;}},notice:message=>{notice.textContent=message;},
    createTodo:selection=>todoForm(null,selection),
    createCourse:({binding,date,range})=>courseForm(null,date,{day:range.day,startPeriod:range.startPeriod,endPeriod:range.endPeriod,startTime:null,endTime:null},binding),
    editSchedule:item=>scheduleForm(item),
  });
  function persistView() {
    const value={version:1,todoType:type,sortBy,gridMode};
    viewQueue=viewQueue.then(async()=>{
      const result=await window.workbench?.saveTimeView(value);
      if(!result?.ok)throw Error('时间视图偏好保存失败，当前选择仍保留在窗口中。');
    }).catch(fail);
  }
  function applyView(value) { const state=timeView.validate(value);type=state.todoType;sortBy=state.sortBy;gridMode=state.gridMode; }
  // A time:changed notification may start another read while a save awaits its
  // own refresh. Keep the caller waiting for the snapshot that will be painted.
  let latestRefresh;
  function refresh() {
    latestRefresh=readSnapshot(++generation);
    return latestRefresh;
  }
  async function readSnapshot(ticket) {
    if(!window.workbench?.time) { calendar.textContent='请在桌面工作台中打开时间模块'; todos.textContent='时间服务未连接'; return; }
    try {
      const previousSemester=semesterId,previousWeek=week;
      let value=await api('snapshot',{today:today(),sortBy,...(previousWeek?{week:previousWeek}:{})});
      // The shared service owns the active semester, including changes made by another view.
      if(previousSemester&&value.state?.semester.id!==previousSemester&&previousWeek)
        value=await api('snapshot',{today:today(),sortBy});
      if(disposed)return;
      if(ticket!==generation)return latestRefresh;
      snapshot=value; semesterId=value.state?.semester.id; week=value.week;
      paint();
    } catch(error){
      if(disposed)return;
      if(ticket!==generation)return latestRefresh;
      fail(error);
    }
  }
  function tickTimer() {
    const active = snapshot?.state?.schedules.find(s=>s.timerStartedAt);
    if (!active) return;
    const seconds = active.actualSeconds + Math.max(0,Math.floor((Date.now()-active.timerStartedAt)/1000));
    const counter = calendar.querySelector('[data-elapsed]');
    if (!counter) return;
    counter.textContent = duration(seconds);
    const minute = String(Math.floor(seconds/60));
    if (counter.dataset.minute && counter.dataset.minute !== minute && !dialog.open && !pending && !dragState) {
      void refresh();
    }
    counter.dataset.minute = minute;
  }
  const projects=mountProjects({snapshot:()=>snapshot,notes,showNotes,
    async write(method,input) {
      if(pending)throw Error('请等待当前操作完成。');
      try { return await write(method,input); }
      catch(error){
        if(error.code!=='STALE_VERSION')throw error;
        await refresh();
        throw Error('学期或数据已变化，请返回看板重新操作。');
      }
    },
    edit:(item,projectId)=>todoForm(item,null,snapshot.state,projectId)});
  const ticker=setInterval(tickTimer,1000);
  function paint() {
    contextMenu.close();
    gestures.beforePaint(snapshot);
    const scrollTop=calendar.querySelector('.calendar-scroll')?.scrollTop||0;
    const scrollLeft=calendar.querySelector('.calendar-scroll')?.scrollLeft||0;
    const todoScroll=todos.querySelector('.todo-list')?.scrollTop||0;
    const data=snapshot, state=data.state;
    projects.sync();
    for(const id of ['calendar','todos'])document.querySelector(`.module-entry[data-id="${id}"] small`).textContent=state?'本地时间库':'待创建学期';
    const semesterOptions=data.semesters.map(s=>`<option value="${s.id}" ${s.id===semesterId?'selected':''}>${escape(s.name||'未命名学期')}</option>`).join('');
    calendar.innerHTML=`<div class="time-toolbar"><select aria-label="当前学期" data-control="semester" ${state?'':'disabled'}>${semesterOptions||'<option>尚无学期</option>'}</select>${button('new-semester','新建学期','','',false,'ghost')}<span class="toolbar-end">${state?button('settings','学期设置','','settings'):''}${button('import','导入','','download')}${button('export','导出','','upload',!state)}${button('import-history','导入记录','','history')}</span></div>`;
    if(!state){calendar.insertAdjacentHTML('beforeend','<div class="empty-state"><p>尚无学期</p></div>');todos.innerHTML='<div class="empty-state"><p>尚无学期</p></div>';return;}
    calendar.insertAdjacentHTML('beforeend',`<div class="time-toolbar">${button('previous','上一周','','chevron-left')}<strong>第 ${data.week}/${state.semester.totalWeeks} 周</strong>${button('next','下一周','','chevron-right')}${button('this-week','本周','','',false,'ghost')}${button('locate-now','定位现在','','',false,'ghost')}${button('grid-mode',gridMode==='halfhour'?'课表视图':'半小时视图','','',false,'ghost')}${button('auto-plan','自动排程','','',false,'ghost')}${button('reschedule','动态重排','','',false,'ghost')}${button('course-new','新建课程','','',false,'primary')}<span class="toolbar-end">${button('reset-view','恢复时间视图','','rotate-ccw')}</span></div>`);
    const active = state.schedules.find(s=>s.timerStartedAt);
    if (active) {
      const title = state.todos.find(t=>t.id===active.todoId)?.title;
      calendar.insertAdjacentHTML('beforeend',`<div class="time-toolbar timer-bar"><span>计时中 · ${escape(title)}</span>
        <b data-elapsed></b>${button('timer-pause','暂停计时',active.id)}${button('timer-finish','结束并完成日程',active.id)}</div>`);
      tickTimer();
    }
    if(!data.dates.length) calendar.insertAdjacentHTML('beforeend','<div class="empty-state"><p>请在学期设置中选择首周周一</p></div>');
    else {
      const axisStart=Math.floor(Math.min(420,...data.blocks.map(block=>block.range[0]))/60)*60;
      const axisHeight=(1440-axisStart)*.9;
      const blockHTML=data.blocks.map(block=>{
        const isCourse = block.entityType === 'course';
        const todo = isCourse ? null : state.todos.find(item => item.id === block.todoId);
        const title = isCourse ? block.name : todo?.title;
        const category = todo?.category;
        const legacy = Object.hasOwn(categoryModel.original, category);
        const tint = !isCourse && !legacy ? '--category-color:'+categoryInfo(category).color+';' : '';
        const classes = isCourse
          ? ['course', block.category === 'general' ? 'course-general' : 'course-major']
          : ['schedule', legacy ? `cat-${category}` : 'cat-colored'];
        if (block.failed) classes.push('failed');
        else if (block.done || block.effectiveDone) classes.push('done');
        else if (!isCourse && block.important) classes.push('important');
        const column=data.dates.indexOf(block.date)+2;
        const handles=isCourse?'':'<span class="resize-handle start" data-resize="start" title="拖动调整开始时间"></span><span class="resize-handle end" data-resize="end" title="拖动调整结束时间"></span>';
        return `<button class="calendar-block ${classes.join(' ')}" data-time="${block.entityType}-edit" data-id="${block.id}" data-date="${block.date}" title="${escape(title)} ${clock(block.range[0])}–${clock(block.range[1])}${block.actualSeconds?' · 实际 '+duration(block.actualSeconds):''}${block.locked?' · 重排已锁定':''}" style="${tint}grid-column:${column}/${column+1};top:${(block.range[0]-axisStart)*.9}px;height:${Math.max(20,(block.range[1]-block.range[0])*.9)}px"><span class="calendar-block-title">${block.timerStartedAt?'● ':block.locked?'🔒 ':block.retryOf?'↻ ':''}${escape(title)}</span>${handles}</button>`;
      }).join('');
      calendar.insertAdjacentHTML('beforeend',`<div class="calendar-scroll"><div class="calendar-days"><span></span>${data.dates.map((day,i)=>`<span data-day="${day}" class="${day===today()?'today':''}">${days[i]}<small>${day.slice(5)}</small></span>`).join('')}</div><div class="calendar-axis ${gridMode}" data-start="${axisStart}" style="height:${axisHeight+20}px">${Array.from({length:25-axisStart/60},(_,i)=>`<span class="hour-label" style="top:${i*54}px">${i+axisStart/60}:00</span>`).join('')}${data.dates.map((day,i)=>`<div class="calendar-lane ${state.semester.holidays.some(h=>h.start<=day&&day<=h.end)?'holiday':''}" style="grid-column:${i+2};height:${axisHeight}px"></div>`).join('')}${gridMode==='period'?data.periods.map(([start,end],i)=>{const min=Number(start.slice(0,2))*60+Number(start.slice(3));return `<span class="period-line" style="top:${(min-axisStart)*.9}px">${i+1} · ${start}</span>`;}).join(''):''}${blockHTML}</div></div>`);
    }
    const list=data.todos[type];
    todos.innerHTML=`<div class="time-toolbar">${button('todo-new','新建待办','','',false,'primary')}${button('projects','项目看板','','',false,'ghost')}${button('repeat-new','重复计划','','',false,'ghost')}<span class="toolbar-end">${button('todo-trash','回收站','','archive')}</span></div><div class="todo-types" role="tablist" aria-label="待办类型">${[['normal','普通待办'],['routine','日常项目'],['undated','无截止待办']].map(([id,label])=>`<button role="tab" aria-selected="${id===type}" data-time="type" data-id="${id}">${label} ${data.todos[id].length}</button>`).join('')}</div>${type==='routine'?'':`<div class="time-toolbar">${select('sort','排序',{priority:'优先级',urgency:'紧急度',importance:'重要性'},sortBy)}</div>`}<div class="todo-list">${list.map((item,index)=>todoRow(item,index,list)).join('')||'<p class="empty-list">暂无待办</p>'}</div>`;
    createIcons({icons});
    const scroller=calendar.querySelector('.calendar-scroll');if(scroller){scroller.scrollTop=scrollTop;scroller.scrollLeft=scrollLeft;}
    todos.querySelector('.todo-list').scrollTop=todoScroll;
    nowIndicator.afterPaint();
  }
  function todoRow(item,index,list) {
    const routine=type==='routine';
    // Completion belongs to each routine occurrence, not the recurring parent.
    if(routine)item={...item,effectiveDone:false};
    const canMove=offset=>Boolean(list[index+offset]&&list[index+offset].pinned===item.pinned);
    const moves=routine?button('todo-up','上移',item.id,'arrow-up',!canMove(-1))+button('todo-down','下移',item.id,'arrow-down',!canMove(1)):'';
    const selectRange=routine||!item.effectiveDone?button('todo-select','框选排程',item.id):'';
    const label={priority:'优先级',urgency:'紧急度',importance:'重要性'}[sortBy];
    const project=snapshot.state.semester.projects.find(p=>p.id===item.projectId);
    const projectTag=project?button('projects',project.name,item.projectId,'',false,'project-tag'):'';
    const scoreTag=routine?'':`<span class="todo-score" title="当前排序依据">${label} ${Math.round(item.scores[sortBy])}</span>`;
    const weekTag=item.scheduledInWeek&&!item.effectiveDone?'<span class="todo-week" title="依当前选择的周计算">所选周已排程</span>':'';
    return `<article class="todo-row ${item.effectiveDone?'done':''} ${item.important?'important':''}" data-todo="${item.id}" ${routine?'draggable="true"':''}><div class="todo-heading">${routine?'':`<input type="checkbox" data-toggle="${item.id}" aria-label="完成 ${escape(item.title)}" ${item.effectiveDone?'checked':''}>`}<strong>${escape(item.title)}</strong></div><div class="todo-meta">${projectTag}${categoryBadge(item.category)}${item.dueDate?`<span>截止 ${item.dueDate}</span>`:''}<span>重要性 ${item.importance}</span>${item.important?'<span>重要标记</span>':''}${item.estimatedMinutes===null?'<span>耗时未知</span>':`<span>${item.estimatedMinutes} 分钟</span>`}${item.totalSchedules?`<span>${item.completedSchedules}/${item.totalSchedules} 已完成 · ${item.failedSchedules} 失败</span>`:''}${weekTag}${item.pinned?'<span>已置顶</span>':''}${scoreTag}</div>${progressRow(item)}${planningRow(item,escape)}<div class="todo-actions">${moves}${selectRange}${button('todo-pin',item.pinned?'取消置顶':'置顶',item.id,'pin')}${button('todo-schedule','安排日程',item.id,'calendar-plus')}${button('todo-edit','编辑待办',item.id,'pencil')}${button('todo-delete','删除待办',item.id,'trash-2')}</div></article>`;
  }
  async function write(method,input) {
    if(pending)return;
    pending=true;
    try {
      const value=await api(method,input); notice.textContent='';
      if(method==='semesters.delete'){semesterId=value.activeSemesterId;week=undefined;}
      await refresh(); return value;
    }
    finally {pending=false;}
  }
  function mutation(entityType,item,patch,op='update',binding=snapshot.state,key=crypto.randomUUID()) {
    return {semesterId:binding.semester.id,expectedRevision:binding.revision,idempotencyKey:key,changes:[{
      entityType,op,...(item?{entityId:item.id,baseVersion:item.version}:{}),...(op==='delete'?{}:{after:patch}),
    }]};
  }
  function saveEntity(entityType,item,patch,binding,key) {
    // Unchanged forms close normally without creating an empty business transaction.
    if(item && Object.entries(patch).every(([name,value])=>Object.is(item[name],value) || (Array.isArray(value) && JSON.stringify(value)===JSON.stringify(item[name]))))return refresh();
    return write('mutate',mutation(entityType,item,patch,item?'update':'create',binding,key));
  }
  function setTodoDone(item,done,binding=snapshot.state) {
    if(item.progressPercent == null && binding.schedules.some(schedule=>schedule.todoId===item.id)){
      return write('updateSchedulesByTodo',{semesterId:binding.semester.id,todoId:item.id,patch:{done},
        expectedRevision:binding.revision,idempotencyKey:crypto.randomUUID()});
    }
    return write('mutate',mutation('todo',item,{done},'update',binding));
  }
  function categoryFields(current='homework') {
    const choices = Object.keys(categoryModel.presets);
    for (const todo of snapshot.state.todos) {
      if (!choices.includes(todo.category)) choices.push(todo.category);
    }
    const labels = Object.fromEntries(choices.map(key => {
      const {name, color} = categoryInfo(key);
      return [key, key.startsWith('custom:') ? `${name} · ${color}` : name];
    }));
    return `<div class="category-picker">${select('category','分类',{...labels,new:'＋ 自定义分类'},current)}
      <input type="color" aria-label="分类颜色" title="为此待办选色">
      <input type="text" aria-label="自定义分类名称" placeholder="分类名称，最多 20 字" maxlength="20" required pattern=".*\\S.*" hidden disabled></div>`;
  }
  function form(title,fields,onSave,extra='',submitLabel='保存',reviewedState=snapshot?.state) {
    if(dialog.open)return;
    contextMenu.close();gestures.exit();dialogState=reviewedState;
    dialog.innerHTML=`<form><h2>${title}</h2><div class="form-fields">${fields}</div><p class="form-error" role="alert"></p><footer>${extra}<button type="button" data-dismiss>取消</button><button type="submit" class="primary">${escape(submitLabel)}</button></footer></form>`;
    const formNode=dialog.querySelector('form');
    dialog.querySelector('[data-dismiss]').onclick=()=>{if(!pending)dialog.close();};
    formNode.onsubmit=async event=>{
      event.preventDefault(); if(pending)return;
      const submit=formNode.querySelector('[type="submit"]'); submit.disabled=true;
      try {
        if(reviewedState&&reviewedState.semester.id!==semesterId)throw Error('学期已切换，请保留草稿，关闭后重新打开操作。');
        await onSave(Object.fromEntries(new FormData(formNode)));dialog.close();
      }
      catch(error){formNode.querySelector('.form-error').textContent=error.message+(error.code==='STALE_VERSION'?'；数据已变化，请保留草稿，取消后重新打开记录。':'');}
      finally{submit.disabled=submit.dataset.blocked==='true';}
    };
    const syncCategory = bindCategory(formNode);
    dialog.showModal(); createIcons({icons});
    return syncCategory;
  }
  dialog.addEventListener('cancel',event=>{if(pending)event.preventDefault();});
  dialog.addEventListener('close',()=>clearTimeout(parseTimer));
  function openTodoTrash() {
    if(dialog.open)return;
    contextMenu.close();gestures.exit();dialogState=snapshot.state;
    const rows=snapshot.todoTrash.map(item=>`<article class="todo-row"><strong>${escape(item.title)}</strong>
      <div class="todo-meta">${categoryBadge(item.category)}<span>${item.completion.date?`完成于 ${escape(item.completion.date)}`:'完成日期未知'}</span></div>
      <div class="todo-actions">${button('todo-reopen','取消完成',item.id)}</div></article>`).join('');
    dialog.innerHTML=`<form method="dialog" aria-labelledby="todo-trash-title"><h2 id="todo-trash-title">待办回收站</h2>
      <p>完成超过 7 天的待办会自动移到这里。</p>${rows||'<p class="empty-list">回收站为空</p>'}
      <p class="form-error" role="alert"></p><footer><button type="submit" autofocus>关闭</button></footer></form>`;
    dialog.querySelector('form').onsubmit=event=>{if(pending)event.preventDefault();};
    dialog.showModal();
  }
  function repeatForm() {
    const target=semesterId;let review=null,key=null,ticket=0;
    form('重复计划',input('title','计划名称','text','','required maxlength="100"')+categoryFields()+
      input('important','重要标记','checkbox','yes')+input('startDate','开始日期','date',today(),'required')+
      input('startTime','开始时间','time','09:00','required')+input('durationMinutes','每次时长（分钟）','number',60,'min="1" max="1440" required')+
      input('weeks','持续周数','number',4,'min="1" max="30" required')+select('mode','重复方式',{daily:'每天',weekly:'每周指定星期'},'daily')+
      `<fieldset class="repeat-weekdays" hidden><legend>重复星期</legend>${days.map((day,i)=>`<label><input type="checkbox" name="weekday" value="${i}" ${i<5?'checked':''}>${day}</label>`).join('')}</fieldset>`+
      '<p>完整 N 周覆盖 N×7 天。冲突日期将跳过；全部冲突时不创建待办。</p><div class="repeat-preview" role="status" tabindex="0" aria-label="重复计划预览">请填写后预检，核对可排日期再创建。</div>',async()=>{
        if(!review||review.signature!==signature()||!review.data.available)throw Error('请先重新预检并核对可排日期');
        if(semesterId!==target)throw Error('学期已切换，请关闭后重新打开重复计划');
        const approved=review.data,commitKey=key;
        try {
          const result=await write('mutate',{semesterId:target,expectedRevision:approved.revision,idempotencyKey:commitKey,changes:approved.changes});
          if(!result)throw Error('当前操作尚未结束，请稍后重试');
          type='routine';persistView();paint();notice.textContent=`已创建日常项目及 ${approved.available} 条日程，跳过 ${approved.skipped} 天。`;
        }catch(error){
          if(error.code==='STALE_VERSION'){invalidate();error.message+='；草稿已保留，请重新预检并核对日期。';}
          else if(error.code==='INTERNAL'){error.message+='；结果尚未确认，请先核对日历，或使用此预览重试。';}
          throw error;
        }
      },'<button type="button" data-repeat-preview>预检计划</button>','创建可排日程');
    const node=dialog.querySelector('form'),submit=node.querySelector('[type="submit"]'),previewButton=node.querySelector('[data-repeat-preview]'),output=node.querySelector('.repeat-preview');
    function fields(){const f=new FormData(node);return {title:f.get('title'),category:f.get('category'),important:f.get('important')==='yes',
      startDate:f.get('startDate'),startTime:f.get('startTime'),durationMinutes:Number(f.get('durationMinutes')),weeks:Number(f.get('weeks')),mode:f.get('mode'),weekdays:f.getAll('weekday').map(Number)};}
    function signature(){return JSON.stringify(fields());}
    function invalidate(){ticket++;review=null;key=null;submit.dataset.blocked='true';submit.disabled=true;previewButton.disabled=false;output.textContent='内容已变化，请重新预检并核对可排日期。';}
    invalidate();output.textContent='请填写后预检，核对可排日期再创建。';
    node.addEventListener('input',()=>{invalidate();node.querySelector('.repeat-weekdays').hidden=fields().mode!=='weekly';});
    previewButton.onclick=async()=>{
      if(pending||!node.reportValidity())return;
      invalidate();const current=++ticket,signatureBefore=signature();previewButton.disabled=true;output.textContent='正在预检…';node.querySelector('.form-error').textContent='';
      try {
        const data=await api('repeatPreview',{semesterId:target,plan:fields()});
        if(!dialog.open||dialog.querySelector('form')!==node||current!==ticket||signatureBefore!==signature())return;
        review={data,signature:signatureBefore};key=crypto.randomUUID();submit.dataset.blocked=String(data.available===0);submit.disabled=data.available===0;
        const reason=item=>({holiday:'节假日',course:'与课程冲突',schedule:'与已有日程冲突'}[item.conflict?.kind]||item.conflict?.message);
        output.replaceChildren();const summary=document.createElement('p');summary.textContent=`${data.from} 至 ${data.to} · 共 ${data.total} 天，可排 ${data.available} 天，跳过 ${data.skipped} 天。${data.available?'确认后创建日常项目及可排日程。':'全部冲突，不创建待办；请调整后重新预检。'}`;output.append(summary);
        const list=document.createElement('ol');for(const item of data.items.slice(0,20)){const li=document.createElement('li');li.textContent=`${item.date} ${data.startTime}–${data.endTime} · ${item.conflict?`跳过：${reason(item)}`:'可排'}`;list.append(li);}output.append(list);
        if(data.total>20){const rest=document.createElement('details'),label=document.createElement('summary');label.textContent=`其余 ${data.total-20} 天`;rest.append(label);for(const item of data.items.slice(20)){const p=document.createElement('p');p.textContent=`${item.date} · ${item.conflict?`跳过：${reason(item)}`:'可排'}`;rest.append(p);}output.append(rest);}
      }catch(error){if(current===ticket&&dialog.querySelector('form')===node){output.textContent='预检失败，未写入。请调整后重试。';node.querySelector('.form-error').textContent=error.message;}}
      finally{if(current===ticket)previewButton.disabled=false;}
    };
  }
  function semesterForm(create=false) {
    const state=snapshot?.state; const s=create?{name:'',firstWeekMonday:null,totalWeeks:18,holidays:[]}:state.semester;
    form(create?'新建学期':'学期设置',input('name','学期名称','text',s.name,'maxlength="100"')+input('firstWeekMonday','首周周一','date',s.firstWeekMonday)+input('totalWeeks','总周数','number',s.totalWeeks,'min="1" max="30" required')+`<label>节假日（每行：起始日期,结束日期）<textarea name="holidays" aria-label="节假日">${escape(s.holidays.map(h=>`${h.start},${h.end}`).join('\n'))}</textarea></label>`+preferencesFields(s.preferences,input),async fields=>{
      const holidays=fields.holidays.trim()?fields.holidays.trim().split('\n').map(line=>{const parts=line.split(',').map(v=>v.trim());if(parts.length!==2)throw Error('节假日需填写起始和结束日期');return {start:parts[0],end:parts[1]};}):[];
      const patch={name:fields.name,firstWeekMonday:fields.firstWeekMonday||null,totalWeeks:Number(fields.totalWeeks),holidays,preferences:preferences(fields)};
      const value=await write(create?'semesters.create':'semesters.updateSettings',create?patch:{semesterId:s.id,expectedVersion:s.version,patch});
      if(create){semesterId=value.id;week=undefined;await refresh();}
    },create?'':button('semester-delete','删除学期','','',snapshot.semesters.length<2));
    const enabled=dialog.querySelector('[name=usePreferences]');
    enabled.onchange=()=>{ dialog.querySelector('.task-window').disabled=!enabled.checked; };
  }
  function deleteSemester(binding) {
    const s=binding.semester;
    if(snapshot.semesters.length<2)throw Error('至少保留一个学期');
    dialog.close();
    form('删除学期',`<p>删除「${escape(s.name||'未命名学期')}」及其中 ${binding.courses.length} 门课程、${binding.todos.length} 项待办、${binding.schedules.length} 条日程。此操作无法在工作台撤销。</p>`+input('confirmation','输入“删除”确认','text','','required'),fields=>{
      if(fields.confirmation!=='删除')throw Error('请输入“删除”确认');
      return write('semesters.delete',{semesterId:s.id,expectedVersion:s.version,expectedRevision:binding.revision});
    },'','删除学期');
  }
  function todoForm(item=null,selection=null,binding=selection?.binding||snapshot.state,selected='') {
    const key=crypto.randomUUID(),parentId=crypto.randomUUID(),scheduleId=crypto.randomUUID(),scheduleKey=crypto.randomUUID();
    const selectionHint=selection?`<p>所选 ${selection.date} ${clock(selection.range.start)}–${clock(selection.range.end)}。保存时先创建待办，再尝试排程；冲突时仅保留待办，稍后可另选时间。</p>`:'';
    const syncCategory = form(item?'编辑待办':selection?'框选新建待办':'新建待办',selectionHint+`<label class="quick-entry">一句话输入（可选）<input name="quick" aria-label="一句话输入（可选）" maxlength="1000" placeholder="例如：明天提交重要论文"></label><p class="quick-hint" role="status">本地识别日期、分类和重要标记；请核对下方字段后保存，手动修改的字段优先。</p>`+input('title','名称','text',item?.title,'required maxlength="100"')+categoryFields(item?.category)+select('todoType','类型',{normal:'普通待办',routine:'日常项目',undated:'无截止待办'},item?.todoType||(selection?'normal':type))+input('dueDate','截止日期','date',item?.dueDate||selection?.date)+input('importance','重要性','number',item?.importance??3,'min="1" max="5" required')+input('important','重要标记（独立于重要性）','checkbox','yes',item?.important?'checked':'')+input('estimatedMinutes','预计耗时（分钟，可留空）','number',item?.estimatedMinutes??'','min="0"')+select('splittable','可拆分',{unknown:'未知',yes:'是',no:'否'},item?.splittable==null?'unknown':item.splittable?'yes':'no')+
      input('progressPercent','任务进度（%）','number',item ? item.progressPercent??'' : 0,'min="0" max="100" step="1" placeholder="留空按日程联动"')+
      '<p class="progress-help">填写 0–100 可独立管理任务，100 表示整项完成。留空时按日程联动。计时仅扣减预计剩余时间。</p>'+assignment(binding.semester,item,selected)+planningFields(item,binding,input,escape),async fields=>{
      const patch={title:fields.title,category:fields.category,todoType:fields.todoType,dueDate:fields.todoType==='normal'?(fields.dueDate||null):null,importance:Number(fields.importance),important:fields.important==='yes',estimatedMinutes:fields.estimatedMinutes===''?null:Number(fields.estimatedMinutes),splittable:fields.splittable==='unknown'?null:fields.splittable==='yes',...(fields.todoType==='routine'?{done:false}:{})};
      Object.assign(patch,planningPatch(dialog,fields),{projectId:fields.projectId||null,milestoneId:fields.milestoneId||null});
      patch.progressPercent = fields.todoType==='routine' || !fields.progressPercent ? null : Number(fields.progressPercent);
      if (item?.progressPercent != null && patch.progressPercent == null) patch.done = false;
      if(!selection)return saveEntity('todo',item,patch,binding,key);
      pending=true;
      try {
        const result=await selectionCreate.createSelectedTodo({api,read:async()=>(await api('snapshot',{semesterId:binding.semester.id,today:today(),sortBy})).state,
          binding,patch,parentId,scheduleId,parentKey:key,scheduleKey,schedule:{date:selection.date,...timeEntry.toTimePatch({timeMode:'minute',startTime:clock(selection.range.start),endTime:clock(selection.range.end)},snapshot.periods)}});
        await refresh();
        notice.textContent=result.scheduled?'待办及日程已创建。':result.uncertain?'待办已创建，日程结果尚未确认；请刷新核对后再操作。':`待办已创建，日程未创建：${result.error.message}。可在待办卡片重新框选排程。`;
      }finally{pending=false;}
    },'','保存',binding);
    const typeControl=dialog.querySelector('[name="todoType"]'),dueControl=dialog.querySelector('[name="dueDate"]');
    const progress=dialog.querySelector('[name="progressPercent"]');
    const sync=()=>{
      dueControl.disabled=typeControl.value!=='normal';if(dueControl.disabled)dueControl.value='';
      progress.disabled=typeControl.value==='routine';
      progress.closest('label').hidden=progress.disabled;
      dialog.querySelector('.progress-help').hidden=progress.disabled;
    };typeControl.onchange=sync;sync();
    bindAssignment(dialog,binding.semester);
    bindPlanning(dialog,escape);
    bindTodoQuick(sync, syncCategory);
  }
  function bindTodoQuick(syncType, syncCategory) {
    const node=dialog.querySelector('form'),get=name=>node.elements.namedItem(name),touched=new Set();
    const baseline=Object.fromEntries(['title','category','todoType','dueDate','important'].map(name=>[name,name==='important'?get(name).checked:get(name).value]));
    let dirty=false;
    const apply=()=>{
      clearTimeout(parseTimer);if(!dirty||!dialog.open||node!==dialog.querySelector('form'))return;
      dirty=false;
      try {
        const raw=get('quick').value,parsed=todoInput.parseTodoText(raw,today());
        const value=raw.trim()?parsed:{title:baseline.title,category:baseline.category,dueDate:baseline.dueDate,important:baseline.important};
        for(const name of ['title','category','important'])if(!touched.has(name)){
          if(name==='important')get(name).checked=value[name];else get(name).value=value[name];
        }
        if(!touched.has('todoType')&&!touched.has('dueDate'))get('todoType').value=value.dueDate?'normal':baseline.todoType;
        if (!touched.has('category')) syncCategory();
        syncType();
        if(!touched.has('dueDate')&&!get('dueDate').disabled)get('dueDate').value=value.dueDate||'';
        node.querySelector('.quick-hint').textContent=(parsed.warning||parsed.hint)+' 手动修改的字段优先；确认后再保存。'+(get('dueDate').disabled&&parsed.dueDate?'当前类型不保存截止日期。':'');
      }catch(error){node.querySelector('.quick-hint').textContent=error.message;}
    };
    const edited=event=>{
      if(event.target.name==='quick'){
        dirty=true;clearTimeout(parseTimer);parseTimer=setTimeout(apply,300);
      } else if(Object.hasOwn(baseline,event.target.name))touched.add(event.target.name);
    };
    node.addEventListener('input',edited);node.addEventListener('change',edited);
    // Flush before native validation, too: a quick-only draft initially has no title.
    node.querySelector('[type="submit"]').addEventListener('click',apply);
    get('quick').addEventListener('keydown',event=>{if(event.key==='Enter')apply();});
    node.addEventListener('submit',apply,{capture:true});
  }
  function rangeFields(item) {
    const periods=snapshot.periods,custom=item?.startTime!=null&&item?.endTime!=null;
    const start=item?(custom?item.startTime:periods[item.startPeriod-1][0]):'09:00';
    const end=item?(custom?item.endTime:periods[item.endPeriod-1][1]):'10:00';
    const [a,b]=timeEntry.coveringPeriods(start,end,periods);
    const options=Object.fromEntries(periods.map(([s,e],i)=>[i+1,`第 ${i+1} 节 ${s}–${e}`]));
    return select('timeMode','时间输入',{minute:'分钟时间',period:'课表节次'},item&&!custom?'period':'minute')+select('startPeriod','开始节次',options,a)+select('endPeriod','结束节次',options,b)+input('startTime','开始时间','text',start,'required pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]"')+input('endTime','结束时间','text',end,'required pattern="(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00)"');
  }
  function bindRangeControls() {
    const get=name=>dialog.querySelector(`[name="${name}"]`),mode=get('timeMode');
    const wheels=[attachTimeWheel(get('startTime')),attachTimeWheel(get('endTime'),true)];
    const sync=()=>{
      const period=mode.value==='period';
      for(const name of ['startPeriod','endPeriod']){get(name).disabled=!period;get(name).closest('label').hidden=!period;}
      for(const name of ['startTime','endTime']){get(name).disabled=period;get(name).closest('label').hidden=period;}
      wheels.forEach(update=>update());
    };
    mode.onchange=()=>{
      if(mode.value==='period'){
        try {const [a,b]=timeEntry.coveringPeriods(get('startTime').value,get('endTime').value,snapshot.periods);get('startPeriod').value=a;get('endPeriod').value=b;}
        catch { /* Keep the previous valid selection if the minute draft is incomplete. */ }
      } else {
        get('startTime').value=snapshot.periods[Number(get('startPeriod').value)-1][0];
        get('endTime').value=snapshot.periods[Number(get('endPeriod').value)-1][1];
      }
      sync();
    };sync();
  }
  function courseForm(item=null,dateValue=null,initial=null,binding=snapshot.state) {
    const key=crypto.randomUUID(),draft=item||initial;
    form(item?'编辑课程':'新建课程',input('name','课程名称','text',item?.name,'required maxlength="50"')+select('category','课程分类',{major:'专业课',general:'通识课'},item?.category||'major')+select('day','星期',Object.fromEntries(days.map((v,i)=>[i,v])),draft?.day??0)+rangeFields(draft)+input('startWeek','开始周','number',item?.startWeek||1,'required min="1" max="30"')+input('endWeek','结束周','number',item?.endWeek||binding.semester.totalWeeks,'required min="1" max="30"'),fields=>saveEntity('course',item,{name:fields.name,category:fields.category,day:Number(fields.day),...timeEntry.toTimePatch(fields,snapshot.periods),startWeek:Number(fields.startWeek),endWeek:Number(fields.endWeek)},binding,key),item?button('course-delete','删除课程',item.id,'trash-2')+(dateValue?button('course-complete',item.doneDates.includes(dateValue)?'取消本次完成':'完成本次课程',`${item.id}|${dateValue}`,'check'):''):'');
    dialogState=binding;bindRangeControls();
  }
  function scheduleForm(item=null,todoId=null,binding=snapshot.state) {
    const key=crypto.randomUUID();
    if(!binding.todos.length){throw Error('请先新建待办');}
    const parent=binding.todos.find(t=>t.id===(item?.todoId||todoId))||binding.todos[0];
    const running = Boolean(item?.timerStartedAt);
    const timerButtons = !item || item.done || item.failed ? '' : running ?
      button('timer-pause','暂停计时',item.id)+button('timer-finish','结束并完成日程',item.id) :
      button('timer-start',item.actualSeconds?'继续计时':'开始计时',item.id);
    const actual = item ? input('actualMinutes','实际投入（分钟）','number',
      Math.round(item.actualSeconds/60*100)/100,'min="0" step="any" required') : '';
    form(item?'编辑日程':'安排日程',select('todoId','关联待办',Object.fromEntries(binding.todos.map(t=>[t.id,t.title])),item?.todoId||todoId||binding.todos[0].id)+input('date','日期','date',item?.date||today(),'required')+rangeFields(item)+input('important','日程重要标记','checkbox','yes',(item?.important??parent.important)?'checked':'')+
      input('locked','动态重排时锁定','checkbox','yes',item?.locked?'checked':'')+actual+
      (timerButtons ? '<section class="timer-controls">'+timerButtons+'<small>计时在关闭窗口后继续。修改日程请先保存，结束计时只完成本次日程。</small></section>' : ''),
      fields=>saveEntity('schedule',item,{todoId:fields.todoId,date:fields.date,...timeEntry.toTimePatch(fields,snapshot.periods),
        important:fields.important==='yes',locked:fields.locked==='yes',
        ...(item ? {actualSeconds:Math.round(Number(fields.actualMinutes)*60)} : {})},binding,key),item&&!running?button('schedule-delete','取消日程',item.id,'trash-2')+button('schedule-complete',item.done?'取消完成':'标记完成',item.id,'check')+button('schedule-failed',item.failed?'取消失败':'标记失败',item.id,'flag'):'');
    dialogState=binding;bindRangeControls();
    if (running) {
      for (const field of dialog.querySelectorAll('input,select,[type=submit]')) field.disabled=true;
      dialog.querySelector('[type=submit]').hidden=true;
      for(const wheel of dialog.querySelectorAll('.time-wheel')) wheel.hidden=true;
    } else if (item) {
      const markDirty = () => {
        for (const el of dialog.querySelectorAll('[data-time^=timer-],[data-time="schedule-complete"],[data-time="schedule-failed"]'))
          el.disabled=true;
      };
      dialog.querySelector('form').addEventListener('input',markDirty);
    }
  }
  async function confirmDelete(kind,item,binding=snapshot.state) {
    const key=crypto.randomUUID();
    const description=kind==='schedule'?`${binding.todos.find(t=>t.id===item.todoId)?.title||'此日程'} · ${item.date} ${item.startTime??snapshot.periods[item.startPeriod-1][0]}–${item.endTime??snapshot.periods[item.endPeriod-1][1]}`:item.title||item.name;
    if(dialog.open)dialog.close();
    form('确认删除',`<p>${escape(description)}${kind==='todo'?`，以及 ${binding.schedules.filter(s=>s.todoId===item.id).length} 条关联日程`:''}</p>`,()=>write('mutate',mutation(kind,item,null,'delete',binding,key)),'','保存',binding);
  }
  async function handle(event) {
    const target=event.target.closest('[data-time]'); if(!target || pending)return;
    const {time:action,id}=target.dataset;
    const state=target.closest('dialog')?dialogState:snapshot?.state;
    const todo=state?.todos.find(t=>t.id===id);
    const schedule=state?.schedules.find(s=>s.id===id);
    const course=state?.courses.find(c=>c.id===id);
    try {
      if(target.closest('dialog')&&state&&state.semester.id!==semesterId)throw Error('学期已切换，请保留草稿，关闭后重新打开操作。');
      if(action==='new-semester')semesterForm(true);
      else if(action==='import')transfers.openImport();
      else if(action==='export')transfers.openExport();
      else if(action==='import-history')await transfers.openHistory();
      else if(action==='settings')semesterForm();
      else if(action==='semester-delete')deleteSemester(state);
      else if(action==='projects')projects.open(id);
      else if(action==='todo-new')todoForm();
      else if(action==='todo-trash')openTodoTrash();
      else if(action==='todo-reopen'){await setTodoDone(todo,false,state);dialog.close();}
      else if(action==='todo-edit')todoForm(todo);
      else if(action==='todo-delete')await confirmDelete('todo',todo);
      else if(action==='todo-pin')await write('mutate',mutation('todo',todo,{pinned:!todo.pinned}));
      else if(action==='todo-up'||action==='todo-down'){
        const list=snapshot.todos.routine,index=list.findIndex(t=>t.id===id);
        await reorderRoutine(id,list[index+(action==='todo-up'?-1:1)]?.id);
      }
      else if(action==='todo-schedule')scheduleForm(null,id);
      else if(action==='repeat-new')repeatForm();
      else if(action==='reschedule'||action==='auto-plan')showReschedule({auto:action==='auto-plan',dialog,form,data:snapshot,api,write,escape,input});
      else if(action.startsWith('timer-')){
        await write('timer',{semesterId:state.semester.id,scheduleId:id,action:action.slice(6),
          expectedRevision:state.revision,idempotencyKey:crypto.randomUUID()});
        if(dialog.open)dialog.close();
      }
      else if(action==='todo-select')gestures.enter(todo);
      else if(action==='course-new')courseForm();
      else if(action==='course-edit')courseForm(course,target.dataset.date);
      else if(action==='schedule-edit')scheduleForm({...schedule,range:snapshot.blocks.find(b=>b.id===id)?.range});
      else if(action.endsWith('-delete'))await confirmDelete(action.split('-')[0],course||schedule,state);
      else if(action==='course-complete'){
        const [courseId,dateValue]=id.split('|'),c=state.courses.find(c=>c.id===courseId);
        await write('markCourseDone',{semesterId:state.semester.id,courseId,date:dateValue,done:!c.doneDates.includes(dateValue),expectedVersion:c.version,expectedRevision:state.revision,idempotencyKey:crypto.randomUUID()});dialog.close();
      } else if(action==='schedule-complete'||action==='schedule-failed'){
        await write('mutate',mutation('schedule',schedule,calendarActions.scheduleStatusPatch(schedule,action==='schedule-complete'?'done':'failed'),'update',state));dialog.close();
      } else if(action==='type'){type=id;persistView();paint();}
      else if(action==='grid-mode'){gestures.exit();gridMode=gridMode==='halfhour'?'period':'halfhour';persistView();paint();}
      else if(action==='reset-view'){applyView(timeView.defaults());persistView();await refresh();}
      else if(['previous','next','this-week','locate-now'].includes(action)){
        gestures.exit();week=['this-week','locate-now'].includes(action)?undefined:week+(action==='next'?1:-1);await refresh();
        if(['this-week','locate-now'].includes(action)&&!nowIndicator.locate()&&action==='locate-now')notice.textContent='当前学期没有包含今天的日期，请核对学期设置。';
      }
    }catch(error){if(dialog.open)dialog.querySelector('.form-error').textContent=error.message;else fail(error);}
  }
  calendar.addEventListener('click',handle);todos.addEventListener('click',handle);dialog.addEventListener('click',handle);
  function showCalendarMenu(event,keyboard=false) {
    const target=event.target.closest('.calendar-block');if(!target||pending||dialog.open)return;
    const binding=snapshot.state,block=snapshot.blocks.find(b=>b.id===target.dataset.id&&b.date===target.dataset.date);if(!block)return;
    event.preventDefault();gestures.exit();
    const course=block.entityType==='course',todo=binding.todos.find(t=>t.id===block.todoId);
    const items=course?[{id:'complete',label:block.effectiveDone?'取消本次完成':'完成本次课程'},{id:'edit',label:'编辑课程'},{id:'delete',label:'删除课程'}]:[
      {id:'complete',label:block.done?'取消完成':'标记完成'},{id:'failed',label:block.failed?'取消失败':'标记失败'},
      {id:'important',label:block.important?'取消重要标记':'标记重要'},{id:'copy',label:'复制日程'},
      {id:'edit',label:'修改日程时间'},{id:'todo',label:'编辑关联待办'},{id:'delete',label:'取消日程'}];
    const rect=target.getBoundingClientRect();
    contextMenu.open({label:course?'课程操作':'日程操作',items,x:keyboard?rect.left:event.clientX,y:keyboard?rect.bottom:event.clientY,target,onSelect:async action=>{
      if(pending)return;
      try {
        if(action==='edit'){if(course)courseForm(block,block.date,null,binding);else scheduleForm(block,null,binding);}
        else if(action==='todo'){if(!todo)throw Error('关联待办已不存在');todoForm(todo,null,binding);dialog.querySelector('[name="title"]').focus();}
        else if(action==='copy')gestures.copy(block,binding);
        else if(action==='delete')await confirmDelete(block.entityType,block,binding);
        else if(course)await write('markCourseDone',{semesterId:binding.semester.id,courseId:block.id,date:block.date,done:!block.effectiveDone,expectedVersion:block.version,expectedRevision:binding.revision,idempotencyKey:crypto.randomUUID()});
        else await write('mutate',mutation('schedule',block,action==='important'?{important:!block.important}:calendarActions.scheduleStatusPatch(block,action==='complete'?'done':'failed'),'update',binding));
      }catch(error){await refresh();fail(error);}
    }});
  }
  calendar.addEventListener('contextmenu',showCalendarMenu);
  calendar.addEventListener('keydown',event=>{if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10'))showCalendarMenu(event,true);});
  async function reorderRoutine(fromId,toId,binding=snapshot.state,list=snapshot.todos.routine) {
    if(!toId||fromId===toId)return;
    const from=list.findIndex(t=>t.id===fromId),to=list.findIndex(t=>t.id===toId);
    if(from<0||to<0||list[from].pinned!==list[to].pinned){fail(Error('不能跨置顶组排序'));return;}
    const ids=list.map(t=>t.id);ids.splice(to,0,ids.splice(from,1)[0]);
    try {await write('reorderTodos',{semesterId:binding.semester.id,todoType:'routine',orderedIds:ids,expectedRevision:binding.revision,idempotencyKey:crypto.randomUUID()});}
    catch(error){fail(error);await refresh();}
  }
  todos.addEventListener('dragstart',event=>{
    const row=event.target.closest('[data-todo]');
    if(type!=='routine'||!row||pending||event.target.closest('button,input')){event.preventDefault();return;}
    dragState={id:row.dataset.todo,binding:snapshot.state,list:snapshot.todos.routine};
    event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',row.dataset.todo);
  });
  todos.addEventListener('dragover',event=>{
    const row=event.target.closest('[data-todo]');
    if(!dragState||!row||pending)return;
    const source=dragState.list.find(t=>t.id===dragState.id),target=dragState.list.find(t=>t.id===row.dataset.todo);
    if(target&&source.pinned===target.pinned){event.preventDefault();event.dataTransfer.dropEffect='move';}
  });
  todos.addEventListener('drop',async event=>{
    const row=event.target.closest('[data-todo]'),drag=dragState;dragState=null;
    if(!drag||!row||pending)return;event.preventDefault();
    await reorderRoutine(drag.id,row.dataset.todo,drag.binding,drag.list);
  });
  todos.addEventListener('dragend',()=>{dragState=null;});
  calendar.addEventListener('change',async event=>{
    if(!event.target.matches('[data-control="semester"]')||pending)return;
    try {gestures.exit();await write('semesters.switch',{semesterId:event.target.value});semesterId=event.target.value;week=undefined;await refresh();}catch(error){fail(error);}
  });
  todos.addEventListener('change',async event=>{
    if(pending)return;
    if(event.target.name==='sort'){sortBy=event.target.value;persistView();await refresh();return;}
    if(event.target.hasAttribute('data-step')){
      const id=event.target.closest('[data-todo]').dataset.todo;
      const t=snapshot.state.todos.find(t=>t.id===id);
      const steps=t.steps.map((s,i)=>i===Number(event.target.dataset.step)?{...s,done:event.target.checked}:s);
      try {await write('mutate',mutation('todo',t,{steps}));}
      catch(error){fail(error);await refresh();}
      return;
    }
    const id=event.target.dataset.toggle;if(!id)return;
    const item=snapshot.todos[type].find(t=>t.id===id);
    try {await setTodoDone(item,!item.effectiveDone);}
    catch(error){fail(error);await refresh();}
  });
  const unsubscribe=window.workbench?.onTimeChanged?.(()=>refresh());
  window.addEventListener('beforeunload',()=>{disposed=true;clearInterval(ticker);nowIndicator.dispose();contextMenu.dispose();gestures.dispose();clearTimeout(parseTimer);unsubscribe?.();},{once:true});
  (async()=>{
    try {
      const result=await window.workbench?.loadTimeView();
      if(!result?.ok)throw Error('时间视图偏好读取失败，暂用默认显示；业务数据未受影响。');
      applyView(result.data.state);
      if(result.data.recovered)notice.textContent='时间视图偏好损坏，原文件已留存，已恢复默认显示。';
    }catch(error){fail(error);}
    if(!disposed)await refresh();
  })();
  return projects;
}
