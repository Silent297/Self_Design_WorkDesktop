import projectModel from '../shared/projects.cjs';
import {localDate} from '../shared/calendar-clock.cjs';
const {spent,records,totals,sum,report,checklist}=projectModel;
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const btn=(action,label,id='',style='')=>`<button type="button" data-project="${action}" data-key="${id}" class="${style}">${escape(label)}</button>`;
const options=(rows,id,placeholder)=>`<option value="">${placeholder}</option>`+rows.map(p=>
  `<option value="${p.id}" ${id===p.id?'selected':''}>${escape(p.name)}</option>`).join('');
const matches=(a,b)=>a && b && a.libraryId===b.libraryId && a.path.toLowerCase()===b.path.toLowerCase();

export function assignment(semester,item,selected) {
  const id=item ? item.projectId : selected;
  const milestones=semester.projects.find(p=>p.id===id)?.milestones??[];
  return `<label>所属项目<select name="projectId">${options(semester.projects,id,'未分项目')}</select></label>
    <label>里程碑<select name="milestoneId">${options(milestones,item?.milestoneId,'不指定')}</select></label>`;
}
export function bindAssignment(form,semester) {
  const project=form.querySelector('[name=projectId]');
  project.onchange=()=>{
    const list=semester.projects.find(p=>p.id===project.value)?.milestones??[];
    form.querySelector('[name=milestoneId]').innerHTML=options(list,null,'不指定');
  };
}

export function mountProjects({snapshot,write,edit,notes,showNotes}) {
  const panel=document.createElement('dialog');
  panel.className='projects-dialog';
  document.body.append(panel);
  const find=s=>panel.querySelector(s);
  let selected='',mode='',binding,draft,choices,busy=false,source=null;
  let reportKey='',originalBody='',discardAction=null;
  const current=()=>binding.semester.projects.find(p=>p.id===selected);
  const message=s=>{find('.project-message').textContent=s;};
  const title=(label,actions='')=>`<header><h2>${escape(label)}</h2>${actions}${btn('close','关闭')}</header>`;
  function render(content) {
    discardAction=null;
    panel.innerHTML=content+'<p class="project-message" role="status"></p>';
    panel.scrollTop=0;
  }
  function view(id=selected) {
    const data=snapshot();
    if (!data?.state) {mode='empty';render(title('项目看板')+'<p>请先在日程面板创建学期。</p>');return;}
    binding=data.state;
    mode='board';
    const {semester,courses}=binding;
    const projects=semester.projects;
    selected=projects.some(p=>p.id===id)?id:'';
    const project=current();
    const rows=records(data);
    const scoped=rows.filter(r=>!project||r.project?.id===selected);
    const all=[...Object.values(data.todos).flat(),...data.todoTrash.map(t=>({...t,effectiveDone:true,archived:true}))];
    const tasks=all.filter(t=>!project||t.projectId===selected);
    const done=tasks.filter(t=>t.effectiveDone).length;
    const effort=new Map();
    for(const r of scoped) effort.set(r.task.id,(effort.get(r.task.id)??0)+r.seconds);
    const budget=tasks.reduce((n,t)=>n+(t.unplannedMinutes||0),0);
    const course=courses.find(c=>c.id===project?.courseId);
    const nav=(id,label,time)=>`<button data-project="select" data-key="${id}" aria-current="${selected===id}"><strong>${escape(label)}</strong><small>${spent(time)}</small></button>`;
    const summary=totals(rows,'course').map(c=>`<div><span>${escape(c.name)}</span><b>${spent(c.seconds)}</b></div>`).join('');
    const lanes=['待开始','等待前置','进行中','已完成'];
    const groups=lanes.map(()=>[]);
    for(const t of tasks) {
      const lane=t.effectiveDone?3:t.blockedBy?.length?1:(t.progressPercent||t.actualSeconds||t.steps.some(s=>s.done))?2:0;
      const p=projects.find(p=>p.id===t.projectId);
      const m=p?.milestones.find(m=>m.id===t.milestoneId);
      const meta=[!project&&p?.name,m?.name,t.dueDate,t.archived?'已归档':''].filter(Boolean).join(' · ');
      const quick=!t.archived && t.progressPercent!=null && !t.blockedBy.length ?
        btn('toggle',t.effectiveDone?'重新打开':'完成',t.id,'ghost'):'';
      groups[lane].push(`<article>
        ${meta?`<small>${escape(meta)}</small>`:''}
        <strong>${escape(t.title)}</strong>
        ${lane===1?`<small class="project-blocked">等待 ${escape(t.blockedBy.join('、'))}</small>`:''}
        ${t.progressPercent!=null?`<progress value="${t.progressPercent}" max="100"></progress>`:''}
        <div><small>${t.progressPercent!=null?t.progressPercent+'% · ':''}${spent(effort.get(t.id)||0)}</small>
        ${quick}${t.archived?'':btn('edit-task','编辑',t.id,'ghost')}</div></article>`);
    }
    const stages=project?.milestones.map(m=>{
      const list=tasks.filter(t=>t.milestoneId===m.id);
      const count=list.filter(t=>t.effectiveDone).length;
      const complete=list.length>0&&count===list.length;
      const overdue=!complete && m.dueDate && m.dueDate<localDate(new Date());
      return `<span class="project-stage" data-complete="${complete}" data-overdue="${Boolean(overdue)}">${escape(m.name)} · ${count}/${list.length} ${m.dueDate??''}${overdue?' · 逾期':''}</span>`;
    }).join('')??'';
    const resources=project?.links.map((l,i)=>btn('resource',({file:'资料',folder:'目录',note:'笔记'})[l.kind]+' · '+l.path,i,'ghost')).join('')??'';
    const linked=source?projects.filter(p=>p.links.some(l=>matches(l,source))):[];
    const linkedHere=linked.includes(project);
    const context=source?`<div class="project-line project-context">当前笔记 · ${escape(source.path)}
      ${linked.map(p=>btn('select',p.name,p.id,'ghost')).join('')||'<small>尚未关联项目</small>'}
      ${project?(linkedHere?btn('convert','勾选框转待办','','primary'):btn('link','关联到所选项目')):''}</div>`:'';
    render(title('项目看板',btn('reports','生成报告')+btn('create','新建项目','','primary'))+
      `<div class="project-layout"><aside>${nav('','全部项目',sum(rows))}
       ${projects.map(p=>nav(p.id,p.name,sum(rows.filter(r=>r.project?.id===p.id)))).join('')}
       <h3>课程投入</h3>${summary||'<small>尚未记录用时</small>'}</aside>
       <section>${context}
       <div class="project-line"><h3>${escape(project?.name||semester.name||'全部项目')}</h3>
         ${course?`<small>${escape(course.name)}</small>`:''}
         ${project?btn('settings','编辑项目'):''}${btn('new-task','新建待办','','primary')}</div>
       <div class="project-stat"><div>已完成<b>${done} / ${tasks.length}</b></div><div>实际投入<b>${spent(sum(scoped))}</b></div>
         <div title="未估时的任务不计入">已估时任务待排<b>${spent(budget*60)}</b></div></div>
       ${stages?`<div class="project-line">${stages}</div>`:''}
       ${resources?`<div class="project-line project-links">${resources}</div>`:''}
       ${!projects.length?'<p>新建一个项目，关联课程、里程碑和资料。已有待办可在编辑时加入项目。</p>':''}
       <div class="project-lanes">${lanes.map((label,i)=>`<section><h4>${label} · ${groups[i].length}</h4>${groups[i].join('')||'<small>暂无待办</small>'}</section>`).join('')}</div>
       </section></div>`);
  }
  function open(id,fromNote=false) {
    source=notes.currentLink();
    const projects=snapshot()?.state?.semester.projects??[];
    if(fromNote) id=projects.find(p=>p.links.some(l=>matches(l,source)))?.id??projects[0]?.id;
    view(id??'');
    if(!panel.open)panel.showModal();
  }
  function milestone(m={id:crypto.randomUUID()}) {
    return `<div class="project-milestone" data-id="${m.id}">
      <input required maxlength="80" aria-label="里程碑名称" placeholder="里程碑名称" value="${escape(m.name)}">
      <input type="date" aria-label="目标日期" value="${m.dueDate??''}">${btn('remove-stage','移除')}</div>`;
  }
  function renderLinks() {
    find('.project-resources').innerHTML=draft.links.map((l,i)=>
      `<div class="project-line"><span>${escape(l.path)}</span>${btn('remove-link','解除',i)}</div>`).join('');
  }
  function editor(existing) {
    mode='edit';
    draft=existing?structuredClone(existing):{id:crypto.randomUUID(),name:'',links:[],milestones:[]};
    render(title(existing?'编辑项目':'新建项目',btn('back','返回'))+
      `<form class="project-editor"><div class="form-fields">
      <label>项目名称<input name="name" value="${escape(draft.name)}" maxlength="80" placeholder="例如 · 课程设计" required></label>
      <label>关联课程<select name="courseId">${options(binding.courses,draft.courseId,'无关联课程')}</select></label></div>
      <div class="project-line"><h3>里程碑</h3>${btn('add-stage','添加里程碑')}</div>
      <div class="project-stages">${draft.milestones.map(milestone).join('')}</div>
      <div class="project-line"><h3>关联资料</h3>${btn('add-note','当前笔记')}${btn('add-file','选择文件')}${btn('add-folder','代码目录')}</div>
      <small>只关联已授权笔记库中的文件和子目录。解除关联会保留原文件。</small>
      <div class="project-resources"></div>
      <footer>${existing?btn('remove-project','删除空项目','','ghost'):''}<button class="primary" type="submit">保存项目</button></footer></form>`);
    renderLinks();
  }
  function ensureCurrent(){
    const latest=snapshot()?.state;
    if(!latest || latest.semester.id!==binding.semester.id || latest.revision!==binding.revision)
      throw Error('学期或数据已变化，请返回看板重新操作。');
  }
  async function saveProject(value,remove=false) {
    ensureCurrent();
    const s=binding.semester;
    const projects=s.projects.filter(p=>p.id!==value.id);
    if(!remove) {
      const index=s.projects.findIndex(p=>p.id===value.id);
      projects.splice(index<0?projects.length:index,0,value);
    }
    await write('semesters.updateSettings',{semesterId:s.id,expectedVersion:s.version,expectedRevision:binding.revision,patch:{projects}});
    view(remove?'':value.id);
  }
  async function convert(){
    const note=notes.currentLink();
    if(!matches(source,note))throw Error('请先打开关联的笔记。');
    const text=await notes.projectAction('checklist');
    const existing=new Set(binding.todos.filter(t=>t.projectId===selected).map(t=>t.title));
    choices=checklist(text).filter(t=>!existing.has(t));
    mode='checklist';
    render(title('勾选框转待办',btn('back','返回'))+
      `<form class="project-editor"><p>${escape(note.path)} → ${escape(current().name)}</p>
      <small>导入未勾选的清单项，跳过同项目同名待办，原笔记保持不变。每批最多 50 项。</small>
      <label>里程碑<select name="milestone">${options(current().milestones,null,'不指定')}</select></label>
      ${choices.map((t,i)=>`<label class="task-check"><input type="checkbox" name="task" value="${i}" ${t.length>100?'disabled':''}>${escape(t)}${t.length>100?'（超过 100 字）':''}</label>`).join('')||'<p>暂无可导入的未勾选项。</p>'}
      <footer><button class="primary" type="submit">创建所选待办</button></footer></form>`);
  }
  function reports(){
    mode='report';
    render(title('执行报告草稿',btn('back','返回'))+
      `<form class="project-editor"><div class="project-line">
       <select name="kind" aria-label="报告周期"><option value="day">日报</option><option value="week">周报</option><option value="month">月报</option></select>
       <input type="date" name="day" aria-label="报告日期" value="${localDate(new Date())}" required>
       <select name="scope" aria-label="报告范围">${options(binding.semester.projects,selected,'全部项目')}</select>
       ${btn('generate','重新生成')}</div>
       <textarea name="body" aria-label="报告正文" required></textarea>
       <label>笔记库内新文件<input name="path" required></label><footer>${btn('copy','复制正文')}
       <button class="primary" type="submit">保存为新笔记</button></footer></form>`);
    generate();
    find('form').addEventListener('change',event=>{
      if(!['kind','scope','day'].includes(event.target.name))return;
      if (find('textarea').value!==originalBody) message('范围已变化，已保留修改。请恢复原范围或重新生成。');
      else if(find('[name=day]').value) run(()=>generate());
    });
  }
  function rangeKey(f){return [f.kind.value,f.day.value,f.scope.value].join('/');}
  function allowDiscard(action){
    if(mode!=='report'||find('textarea').value===originalBody||discardAction===action)return true;
    discardAction=action;
    message('报告草稿有未保存的修改。再次执行相同操作会放弃修改。');
    return false;
  }
  function generate(){
    ensureCurrent();
    const f=find('form').elements;
    const next=report(snapshot(),f.kind.value,f.day.value,f.scope.value);
    reportKey=rangeKey(f); discardAction=null;
    originalBody=next.body; f.body.value=next.body; f.path.value=next.filename;
    message('可直接编辑正文。修改范围时自动更新未编辑的草稿。保存只会新建文件。');
  }
  async function submit(form){
    const f=new FormData(form);
    if(mode==='edit') {
      const milestones=[...panel.querySelectorAll('.project-milestone')].map(row=>({
        id:row.dataset.id,name:row.querySelector('input').value,dueDate:row.querySelector('[type=date]').value||null,
      }));
      await saveProject({...draft,name:f.get('name'),courseId:f.get('courseId')||null,milestones});
    } else if (mode==='checklist') {
      ensureCurrent();
      const ids=f.getAll('task');
      if (!ids.length || ids.length>50) throw Error('请选择 1 到 50 项。');
      const fresh=new Set(checklist(await notes.projectAction('checklist')));
      if (!matches(source,notes.currentLink()) || ids.some(i=>!fresh.has(choices[i]))) throw Error('笔记已变化，请重新选择。');
      const changes=ids.map(i=>({entityType:'todo',op:'create',after:{title:choices[i],todoType:'undated',progressPercent:0,
        projectId:selected,milestoneId:f.get('milestone')||null}}));
      await write('mutate',{semesterId:binding.semester.id,expectedRevision:binding.revision,idempotencyKey:crypto.randomUUID(),changes});
      view();message('已创建 '+changes.length+' 项无截止待办。');
    } else if(mode==='report'){
      if (reportKey!==rangeKey(form.elements)) throw Error('报告范围已变化，请重新生成或恢复原范围。');
      const saved=await notes.projectAction('createReport',{path:f.get('path'),body:f.get('body')});
      originalBody=f.get('body');discardAction=null;
      message('已保存新笔记 · '+saved.path);
    }
  }
  async function act(button) {
    const {project:action,key}=button.dataset;
    if(['close','back','generate'].includes(action)&&!allowDiscard(action))return;
    switch(action){
      case 'close': panel.close();break;
      case 'select': view(key);break;
      case 'back': view();break;
      case 'create': editor();break;
      case 'settings': editor(current());break;
      case 'add-stage':find('.project-stages').insertAdjacentHTML('beforeend',milestone());break;
      case 'remove-stage':button.closest('.project-milestone').remove();break;
      case 'remove-link':draft.links.splice(Number(key),1);renderLinks();break;
      case 'remove-project':
        if (button.textContent!=='确认删除') { button.textContent='确认删除'; return; }
        await saveProject(draft,true);break;
      case 'add-note':case 'add-file':case 'add-folder': {
        const link=action==='add-note'?notes.currentLink():await notes.projectAction('projectPick',{folder:action==='add-folder'});
        if(!link) {if(action==='add-note')throw Error('请先在笔记面板打开文件。');return;}
        if(draft.links.some(l=>matches(l,link)))throw Error('此资料已关联。');
        draft.links.push(link);renderLinks();break;
      }
      case 'link': await saveProject({...current(),links:[...current().links,source]});break;
      case 'resource': {
        const link=current().links[Number(key)];
        if(link.kind==='note') {
          showNotes();
          if(await notes.projectAction('open',link))panel.close();
          else message('未打开笔记，请检查文件或保留当前草稿。');
        } else await notes.projectAction('projectReveal',{link});
        break;
      }
      case 'toggle': {
        ensureCurrent();
        const item=binding.todos.find(t=>t.id===key);
        await write('mutate',{semesterId:binding.semester.id,expectedRevision:binding.revision,idempotencyKey:crypto.randomUUID(),
          changes:[{entityType:'todo',entityId:item.id,baseVersion:item.version,op:'update',after:{done:!item.done}}]});
        view();break;
      }
      case 'new-task': case 'edit-task':
        ensureCurrent();
        edit(key?binding.todos.find(t=>t.id===key):null,selected);
        break;
      case 'convert': await convert();break;
      case 'reports':reports();break;
      case 'generate':generate();break;
      case 'copy':await navigator.clipboard.writeText(find('textarea').value);message('已复制正文。');break;
    }
  }
  async function run(fn){
    if (busy) return;
    busy=true;message('');
    try {await fn();} catch(error){message(error.message);}
    finally {busy=false;}
  }
  panel.addEventListener('click',e=>{
    const button=e.target.closest('[data-project]');
    if(button)void run(()=>act(button));
  });
  panel.addEventListener('submit',e=>{e.preventDefault();void run(()=>submit(e.target));});
  panel.addEventListener('input',()=>{discardAction=null;});
  panel.addEventListener('cancel',e=>{if(busy || !allowDiscard('close'))e.preventDefault();});
  panel.addEventListener('keydown',e=>{if(e.key==='Escape')e.stopPropagation();});
  return {open,sync(){if(panel.open && mode==='board' && !busy)view();}};
}
