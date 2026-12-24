const { object, uuid, check, integer, dayNumber, addDays, minute, clock, freeSlots, weekNumber } = require('./rules.cjs');
const { localDate } = require('../../shared/calendar-clock.cjs');
const { scheduleCounts, todoIsDone } = require('./todo-retention.cjs');

function dependencies(state) {
  const counts = scheduleCounts(state.schedules);
  const open = new Map(state.todos.filter(t=>!todoIsDone(t,counts.get(t.id))).map(t=>[t.id,t.title]));
  return t => t.dependsOn.filter(id=>open.has(id)).map(id=>open.get(id));
}

// Reserve only once per day, before narrowing the requested clock window.
function available(state, {from,to,start,end,blocked=[]}, now, today=localDate(now)) {
  const p = state.semester.preferences;
  const lower = minute(start ?? p?.start ?? '09:00'), upper = minute(end ?? p?.end ?? '21:00');
  check(lower >= 420 && upper > lower, '可用时段须在 07:00 至 24:00 之间，结束晚于开始');
  const buffer = p?.buffer ?? 0;
  const extraOccupied = [...blocked];
  if (p?.breakStart) {
    const span = dayNumber(to)-dayNumber(from);
    for (let i=0;i<=span;i++) extraOccupied.push({date:addDays(from,i),start:p.breakStart,end:p.breakEnd});
  }
  const slots = [];
  const current = today === localDate(now) ? now.getHours()*60 + now.getMinutes()+1 : 0;
  for (const s of freeSlots(state,{from,to,granularityMinutes:1,extraOccupied},buffer)) {
    const week = weekNumber(s.date,state.semester);
    if (week != null && (week < 1 || week > state.semester.totalWeeks)) continue;
    const a = Math.max(minute(s.start),p ? minute(p.start) : lower,s.date === today ? current : 0);
    const b = Math.min(minute(s.end),p ? minute(p.end) : upper);
    if (b>a) slots.push({date:s.date,start:a,end:b});
  }
  let day, reserve;
  for (let i=slots.length-1;i>=0;i--) {
    const s = slots[i];
    if (s.date !== day) { day=s.date; reserve=p?.reserve ?? 0; }
    const cut = Math.min(reserve,s.end-s.start);
    reserve -= cut;
    s.start = Math.max(s.start,lower);
    s.end = Math.min(s.end-cut,upper);
  }
  return slots.filter(s=>s.end>s.start);
}

// A short lunch or temporary appointment may be shorter than the buffer.
// Keep the gap even when a later placement lands in a different free slot.
function consume(slots,slot,end,buffer) {
  const start=slot.start;
  slot.start=end+buffer;
  if (!buffer) return;
  for (const other of slots) {
    if (other.date !== slot.date || other===slot) continue;
    if (other.start >= end) other.start=Math.max(other.start,end+buffer);
    else other.end=Math.min(other.end,start-buffer);
  }
}

// Mutate a trial copy only. A failed task must leave space for later tasks.
function allocate(slots,todo,minutes,buffer,limit,whole=true) {
  const requested=minutes;
  const trial = slots.map(s=>({...s}));
  const items = [];
  const cap = todo.splittable ? todo.chunkMinutes ?? 60 : minutes;
  for (const s of trial) {
    if (todo.dueDate && s.date > todo.dueDate) break;
    while (minutes > 0 && s.end>s.start) {
      const duration = Math.min(minutes,cap,s.end-s.start);
      if (whole && duration < Math.min(cap,minutes)) break;
      if (items.length >= limit) return {reason:'每批最多 20 个时段，请减少任务或增大分段时长'};
      items.push({todoId:todo.id,title:todo.title,important:todo.important,
        date:s.date,start:clock(s.start),end:clock(s.start+duration)});
      minutes -= duration;
      consume(trial,s,s.start+duration,buffer);
    }
    if (!minutes) return {items,slots:trial};
  }
  if (whole && todo.splittable) return allocate(slots,todo,requested,buffer,limit,false);
  return {reason:todo.splittable ? '截止前可用时间还差 '+minutes+' 分钟' : '截止日及窗口内无 '+minutes+' 分钟连续空档'};
}

function automatic(state,todos,input,now) {
  object(input,['from','to','start','end','defaultMinutes','todoIds','blocked']);
  const {from,to,defaultMinutes=30,todoIds} = input;
  const span = dayNumber(to)-dayNumber(from);
  check(from>=localDate(now) && span>=0 && span<31,'从今天起选择 1 至 31 天的目标范围');
  integer(defaultMinutes,1,720,'defaultMinutes');
  if (todoIds !== undefined) {
    check(Array.isArray(todoIds) && todoIds.length && todoIds.length<=20 && new Set(todoIds).size===todoIds.length,'请选择 1 至 20 项不同待办');
    todoIds.forEach(uuid);
    check(todoIds.every(id=>todos.some(t=>t.id===id)),'待办不存在或已归档');
  }
  check(input.blocked===undefined || (Array.isArray(input.blocked) && input.blocked.length<=20),'临时占用最多 20 段');
  let slots = available(state,input,now);
  const items=[], skipped=[];
  for (const t of todos) {
    if (todoIds ? !todoIds.includes(t.id) : t.effectiveDone || t.todoType==='routine' || t.totalSchedules) continue;
    const duration = t.unplannedMinutes ?? defaultMinutes;
    const reason = t.effectiveDone ? '已完成' : t.todoType==='routine' ? '例行任务' :
      t.blockedBy.length ? '等待完成「'+t.blockedBy.join('、')+'」' :
      t.totalSchedules && (!t.splittable || !duration || t.unplannedMinutes == null) ? '已有日程' :
      !duration ? '已无待排时间' : null;
    const result = reason ? {reason} : allocate(slots,t,duration,state.semester.preferences?.buffer ?? 0,20-items.length);
    if (result.reason) skipped.push({todoId:t.id,title:t.title,reason:result.reason});
    else { items.push(...result.items); slots=result.slots; }
  }
  return {items,skipped};
}

function assess(state,today,now) {
  const waiting = dependencies(state);
  const { firstWeekMonday, totalWeeks, preferences } = state.semester;
  const from = firstWeekMonday && firstWeekMonday>today ? firstWeekMonday : today;
  const last = firstWeekMonday ? addDays(firstWeekMonday,totalWeeks*7-1) : addDays(today,209);
  const horizon = state.todos.reduce((end,t)=>t.dueDate && t.dueDate>end ? t.dueDate : end,today);
  const to = horizon < last ? horizon : last;
  let slots;
  return t => {
    const blockedBy = waiting(t);
    const result = {blockedBy,deadlineRisk:null,availableMinutes:null};
    if (t.effectiveDone || !t.dueDate) return result;
    if (t.dueDate < today) return {...result,deadlineRisk:'已过截止日',availableMinutes:0};
    if (!firstWeekMonday && (state.courses.length || t.dueDate>last)) {
      return {...result,deadlineRisk:'请设置首周周一以评估学期空档'};
    }
    if (t.remainingMinutes == null) return {...result,deadlineRisk:'缺少预计耗时'};
    if (t.remainingMinutes===0) return {...result,deadlineRisk:'估时已用尽，任务仍未完成'};
    if (!t.unplannedMinutes) return result;
    slots ??= to < from ? [] : available(state,{from,to},now,today);
    const feasible = slots.filter(s=>s.date<=t.dueDate);
    const cap = t.chunkMinutes ?? 60;
    const period = cap+(preferences?.buffer ?? 0);
    let capacity=0, longest=0, priorDay, resume=0;
    for (const s of feasible) {
      const start = priorDay===s.date ? Math.max(s.start,resume) : s.start;
      const length = s.end-start;
      if (length<=0) continue;
      longest = Math.max(longest,length);
      if (!t.splittable) { capacity+=length; continue; }
      const full = Math.floor(length/period), tail = Math.min(length%period,cap);
      capacity += full*cap + tail;
      priorDay=s.date;
      resume=start+full*period+(tail ? tail+(preferences?.buffer ?? 0) : 0);
    }
    const gap = t.unplannedMinutes-capacity;
    return {...result,availableMinutes:capacity,deadlineRisk:gap>0 ? '截止前可用时间不足，还差 '+gap+' 分钟' :
      !t.splittable && longest<t.unplannedMinutes ? '最长连续空档只有 '+longest+' 分钟，可考虑拆分' : null};
  };
}

module.exports = { consume, available, automatic, assess, dependencies };
