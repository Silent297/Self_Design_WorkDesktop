export function preferencesFields(p,input) {
  return `<details class="task-panel" ${p?'open':''}><summary>自动排程偏好</summary>
    <label class="task-check"><input type="checkbox" name="usePreferences" ${p?'checked':''}>启用本学期作息</label>
    <fieldset class="task-window" ${p?'':'disabled'}>
      ${input('dayStart','每日开始','time',p?.start??'09:00','required')}
      ${input('dayEnd','每日结束','time',p?.end==='24:00'?'00:00':p?.end??'21:00','required')}
      ${input('breakStart','午休开始（可选）','time',p?.breakStart??'')}
      ${input('breakEnd','午休结束（可选）','time',p?.breakEnd==='24:00'?'00:00':p?.breakEnd??'')}
      ${input('buffer','任务间缓冲（分钟）','number',p?.buffer??10,'min="0" max="120" required')}
      ${input('reserve','每日留白（分钟）','number',p?.reserve??30,'min="0" max="720" required')}
    </fieldset>
    <small>自动排程和动态重排会避开午休，在课程和任务之间留出缓冲，并从每天最后的空档预留时间。结束时间 00:00 指当天午夜。手动安排不受限。</small>
  </details>`;
}

export function preferences(f) {
  return f.usePreferences ? {start:f.dayStart,end:f.dayEnd==='00:00'?'24:00':f.dayEnd,breakStart:f.breakStart||null,
    breakEnd:f.breakEnd==='00:00'?'24:00':f.breakEnd||null,buffer:Number(f.buffer),reserve:Number(f.reserve)} : null;
}

const stepRow = (step,escape) => `<div class="step-row">
  <input type="checkbox" aria-label="完成子任务" ${step.done?'checked':''}>
  <input type="text" aria-label="子任务名称" required maxlength="100" placeholder="输入一个具体步骤" value="${escape(step.title)}">
  <button type="button" data-remove-step aria-label="移除子任务">移除</button></div>`;

export function planningFields(item,state,input,escape) {
  const candidates = state.todos.filter(t=>t.id!==item?.id && t.todoType!=='routine');
  return input('chunkMinutes','每段最长（分钟）','number',item?.chunkMinutes??'','min="1" max="720" placeholder="默认 60"')+
    `<details class="task-panel" ${item?.steps.length || item?.dependsOn.length?'open':''}>
      <summary>子任务与前置任务</summary>
      <div class="task-steps">${(item?.steps||[]).map(s=>stepRow(s,escape)).join('')}</div>
      <button type="button" data-add-step>＋ 添加子任务</button>
      <small>子任务单独勾选，不会改动整项进度。</small>
      <strong>等待以下待办完成后再自动排程</strong>
      <div class="task-dependencies">${candidates.map(t=>`<label class="task-check">
        <input type="checkbox" name="dependsOn" value="${t.id}" ${item?.dependsOn.includes(t.id)?'checked':''}>
        ${escape(t.title)}${t.dueDate?' · '+t.dueDate:''}</label>`).join('')||'暂无其他普通或无截止待办'}</div>
    </details>`;
}

export function bindPlanning(dialog,escape) {
  const chunk=dialog.querySelector('[name=chunkMinutes]');
  const split=dialog.querySelector('[name=splittable]');
  const sync=()=>{chunk.disabled=split.value!=='yes';chunk.closest('label').hidden=chunk.disabled;};
  split.onchange=sync;
  sync();
  const rows=dialog.querySelector('.task-steps');
  const add=dialog.querySelector('[data-add-step]');
  add.onclick=()=>{
    rows.insertAdjacentHTML('beforeend',stepRow({title:'',done:false},escape));
    rows.lastElementChild.querySelector('[type=text]').focus();
    add.disabled=rows.children.length>=50;
  };
  add.disabled=rows.children.length>=50;
  rows.onclick=e=>{
    if (e.target.closest('[data-remove-step]')) {
      e.target.closest('.step-row').remove();
      add.disabled=false;
    }
  };
}

export function planningPatch(dialog,fields) {
  const steps=[...dialog.querySelectorAll('.step-row')].map(row=>({
    title:row.querySelector('[type=text]').value.trim(),done:row.querySelector('[type=checkbox]').checked,
  }));
  const dependsOn=new FormData(dialog.querySelector('form')).getAll('dependsOn');
  return {steps,dependsOn,chunkMinutes:fields.chunkMinutes ? Number(fields.chunkMinutes) : null};
}

export function planningRow(t,escape) {
  const steps=t.steps.length ? `<div class="todo-steps"><strong>子任务 ${t.steps.filter(s=>s.done).length}/${t.steps.length}</strong>
    ${t.steps.map((s,i)=>`<label class="task-check"><input type="checkbox" data-step="${i}" ${s.done?'checked':''}>
      <span>${escape(s.title)}</span></label>`).join('')}</div>` : '';
  const alerts = t.effectiveDone ? [] : [t.blockedBy.length ? '等待完成 · '+t.blockedBy.join('、') : '',t.deadlineRisk];
  return steps + alerts.filter(Boolean).map(s=>`<div class="todo-risk">${escape(s)}</div>`).join('');
}
