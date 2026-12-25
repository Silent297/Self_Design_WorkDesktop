const MarkdownIt = require('markdown-it');

function checklist(markdown) {
  const tokens=new MarkdownIt().parse(markdown,{});
  const lines=markdown.split(/\r\n?|\n/);
  const titles=new Set();
  for(const t of tokens) {
    if(t.type!=='list_item_open') continue;
    const match=lines[t.map[0]].match(/^\s*(?:[-+*]|\d+[.)])\s+\[ \]\s+(.+?)\s*$/);
    if(match?.[1].trim()) titles.add(match[1].trim());
  }
  return [...titles];
}

function spent(seconds) {
  const h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60,s=seconds%60;
  return [h?h+' 小时':'',m?m+' 分':'',s?s+' 秒':''].filter(Boolean).join(' ')||'0 分';
}

function period(kind,day) {
  const d=new Date(day+'T00:00:00Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10)!==day) throw Error('请选择有效日期');
  if (kind==='week') d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
  if (kind==='month') d.setUTCDate(1);
  const from=d.toISOString().slice(0,10);
  if (kind==='week') d.setUTCDate(d.getUTCDate()+6);
  if (kind==='month') d.setUTCMonth(d.getUTCMonth()+1,0);
  return {from,to:d.toISOString().slice(0,10)};
}

function records(data,now=Date.now()) {
  const {state,periods}=data;
  const tasks=new Map(state.todos.map(t=>[t.id,t]));
  const projects=new Map(state.semester.projects.map(p=>[p.id,p]));
  const courses=new Map(state.courses.map(c=>[c.id,c]));
  return state.schedules.map(s=>{
    const task=tasks.get(s.todoId),project=projects.get(task.projectId);
    const seconds=s.actualSeconds+(s.timerStartedAt ? Math.max(0,Math.floor((now-s.timerStartedAt)/1000)) : 0);
    const custom=s.startTime && s.endTime;
    const start=custom?s.startTime:periods[s.startPeriod-1][0];
    const end=custom?s.endTime:periods[s.endPeriod-1][1];
    return {s,task,project,course:courses.get(project?.courseId),seconds,start,end};
  });
}

function totals(rows,key) {
  const grouped=new Map();
  for (const row of rows) {
    const group=row[key];
    const id=group?.id??'';
    const unit=grouped.get(id)??{id,name:group?.name??(key==='course'?'未关联课程':'未分项目'),seconds:0};
    unit.seconds+=row.seconds;
    grouped.set(id,unit);
  }
  return [...grouped.values()].sort((a,b)=>b.seconds-a.seconds);
}
const sum=rows=>rows.reduce((n,r)=>n+r.seconds,0);
const plain=s=>s.replace(/[\r\n\t]+/g,' ').replace(/([\\`*_{}[\]()<>#!|~])/g,'\\$1');

function report(data,kind,day,projectId='',now=Date.now()) {
  const {from,to}=period(kind,day);
  const project=data.state.semester.projects.find(p=>p.id===projectId);
  if (projectId && !project) throw Error('项目已改变，请重新打开');
  const rows=records(data,now).filter(r=>r.s.date>=from && r.s.date<=to && (!projectId||r.project?.id===projectId)
    && (r.s.done || r.s.failed || r.seconds || r.s.timerStartedAt))
    .sort((a,b)=>(a.s.date+a.start).localeCompare(b.s.date+b.start));
  const title={day:'日报',week:'周报',month:'月报'}[kind];
  const out=['# '+title+' · '+from+(to===from?'':' 至 '+to),'',
    plain(data.state.semester.name)+' · '+(project?plain(project.name):'全部项目'),'',
    '实际投入 '+spent(sum(rows))+'，完成 '+rows.filter(r=>r.s.done).length+' 次，失败 '+rows.filter(r=>r.s.failed).length+' 次。',''];
  for (const [key,label] of [['project','项目'],['course','课程']]) {
    out.push('## 按'+label+'汇总','');
    for (const item of totals(rows,key)) out.push('- '+plain(item.name)+' · '+spent(item.seconds));
    if (!rows.length) out.push('暂无执行记录。');
    out.push('');
  }
  out.push('## 执行明细','');
  for (const {task,s,seconds,start,end,project:p} of rows) {
    const status=s.done?'已完成':s.failed?'失败':s.timerStartedAt?'计时中':'进行中';
    out.push('- '+s.date+' '+start+'–'+end+' · '+plain(p?.name??'未分项目')+' · '+plain(task.title)+' · '+status+' · '+(seconds?spent(seconds):'无用时记录'));
  }
  out.push('','按日程所属日期统计，计时中的投入截至生成时。未记录的用时不作推算。','','## 复盘与下一步','');
  return {filename:title+'-'+from+'.md',body:out.join('\n')};
}
module.exports={checklist,records,totals,sum,spent,period,report};
