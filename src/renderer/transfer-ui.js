export function mountTransfers({dialog,form,isBusy,setBusy,refresh,notice,currentSemester}) {
  const api=async(method,input)=>{const result=await window.workbench.transfer(method,input);if(!result.ok){const error=new Error(`${result.error.message} (${result.error.code})`);error.code=result.error.code;throw error;}return result.data;};
  async function run(method,input,changed=false){
    if(isBusy())throw Error('操作尚未结束');setBusy(true);dialog.setAttribute('aria-busy','true');
    const dismiss=dialog.querySelector('[data-dismiss]');if(dismiss)dismiss.disabled=true;
    try{const value=await api(method,input);if(changed)await refresh();return value;}finally{setBusy(false);dialog.setAttribute('aria-busy','false');if(dismiss)dismiss.disabled=false;}
  }
  function report(node,batch) {
    node.replaceChildren();const p=document.createElement('p'),before=batch.report.destinationBefore||[],after=batch.report.destinationAfter||[];
    const counts=rows=>`${rows.length} 学期 / ${rows.reduce((n,r)=>n+r.course,0)} 课程 / ${rows.reduce((n,r)=>n+r.todo,0)} 待办 / ${rows.reduce((n,r)=>n+r.schedule,0)} 日程`;
    p.textContent=`${batch.sourceName} · ${batch.mode==='overwrite'?'替换全部学期':'追加为新学期'} · ${batch.status==='blocked'?'预检阻止导入':'预检通过'}。${before.length||after.length?`当前 ${counts(before)} → 导入后 ${counts(after)}。`:''}`;node.append(p);
    for(const [label,data] of [['当前学期',batch.before],['导入后学期',batch.target]]){if(data){const names=document.createElement('p');names.textContent=`${label}：${Object.values(data.semesters).map(s=>s.settings.name||'未命名学期').join('、')||'无'}。`;node.append(names);}}
    const changes=document.createElement('p');changes.textContent=`字段调整 ${batch.report.transformations?.length||0} 项；未知字段 ${batch.report.unknownFields?.length||0} 项；排除字段：${batch.report.excludedFields?.join('、')||'无'}。`;node.append(changes);
    const detail=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre');summary.textContent='查看完整差异、排除字段、错误及 ID 映射';pre.textContent=JSON.stringify(batch.report,null,2);detail.append(summary,pre);node.append(detail);
    if(batch.report.errors?.length){const errors=document.createElement('p');errors.textContent=batch.report.errors.map(e=>`${e.code}: ${e.message}`).join('；');node.append(errors);}
    if(batch.backup){const backup=document.createElement('p');backup.textContent=`独立备份：${batch.backup.path}`;node.append(backup);}
  }
  function openImport() {
    let source=null,review=null,key=null,ticket=0;
    form('导入时间数据','<div class="transfer-wide"><button type="button" data-pick-source>选择 JSON 文件</button><p data-source-label>尚未选择文件；来源文件不会被修改。</p></div><label>导入方式<select name="mode" aria-label="导入方式"><option value="as-new">追加为新学期</option><option value="overwrite">替换全部学期</option></select></label><label data-source-select>来源学期<select name="sourceSemesterId" aria-label="来源学期"></select></label><label class="transfer-wide">允许已导入来源作为新批次<input type="checkbox" name="allowDuplicate" aria-label="允许重复来源"></label><p>替换全部学期会移除当前时间数据。确认后先建立独立备份；导入后如有新修改，撤销将拒绝覆盖。</p><section class="transfer-report" aria-label="导入预检报告">选择来源和方式后预检。</section><label class="transfer-wide">我已核对导入方式、目标数量与完整差异<input type="checkbox" name="confirmed" aria-label="确认导入影响"></label>',async()=>{
      if(!review||review.signature!==signature()||!node.elements.confirmed.checked)throw Error('请先预检并确认导入影响');
      const bound=review.batch,requestKey=key;lock(true);
      try{const value=await run('apply',{id:bound.id,revision:bound.revision,contentHash:bound.contentHash,idempotencyKey:requestKey},true);notice.textContent=value.status==='undone'?'此批次已撤销，未重新导入。':`导入完成，已建立独立备份：${value.backup?.path||'请在导入记录中核对'}。可在“导入记录”撤销。`;}
      catch(error){
        if(error.code==='STALE_VERSION'){invalidate();error.message+='；目标已变化，请重新预检。';}
        else error.message+='；请在导入记录核对结果，可用当前确认重试；不要盲目新建批次。';throw error;
      }finally{lock(false);}
    },'<button type="button" data-preview-import>预检导入</button>','备份并确认导入');
    const node=dialog.querySelector('form'),submit=node.querySelector('[type="submit"]'),output=node.querySelector('.transfer-report'),pick=node.querySelector('[data-pick-source]'),preview=node.querySelector('[data-preview-import]');
    const signature=()=>JSON.stringify({token:source?.token,mode:node.elements.mode.value,sourceSemesterId:node.elements.sourceSemesterId.value,allowDuplicate:node.elements.allowDuplicate.checked});
    function lock(value){for(const control of node.querySelectorAll('input,select,[data-pick-source],[data-preview-import]'))control.disabled=value;if(!value)submit.disabled=submit.dataset.blocked==='true';}
    function invalidate(){ticket++;review=null;key=null;node.elements.confirmed.checked=false;submit.dataset.blocked='true';submit.disabled=true;output.textContent='选择或选项已变化，请重新预检。';}
    invalidate();output.textContent='选择来源和方式后预检。';
    node.addEventListener('input',event=>{if(event.target.name!=='confirmed')invalidate();submit.disabled=!review||!node.elements.confirmed.checked;submit.dataset.blocked=String(submit.disabled);});
    pick.onclick=async()=>{
      try{const value=await run('pick',{});if(value.canceled)return;source=value;invalidate();node.querySelector('[data-source-label]').textContent=`${value.sourceName} · ${value.sourceBytes} 字节 · ${value.report.semesters.length} 个来源学期`;
        node.elements.sourceSemesterId.replaceChildren(...value.report.semesters.map(s=>new Option(`${s.name||'未命名学期'} · ${s.sourceId}`,s.sourceId)));}
      catch(error){invalidate();node.querySelector('.form-error').textContent=error.message;}
    };
    preview.onclick=async()=>{
      if(!source){node.querySelector('.form-error').textContent='请先选择 JSON 文件';return;}
      invalidate();const current=++ticket,signatureBefore=signature();lock(true);node.querySelector('.form-error').textContent='';
      try{const batch=await run('preview',{token:source.token,mode:node.elements.mode.value,...(node.elements.mode.value==='as-new'?{sourceSemesterId:node.elements.sourceSemesterId.value}:{}),allowDuplicate:node.elements.allowDuplicate.checked});
        if(!dialog.open||dialog.querySelector('form')!==node||current!==ticket||signatureBefore!==signature())return;
        report(output,batch);if(batch.status!=='blocked'){review={batch,signature:signatureBefore};key=`desktop-import:${batch.id}`;}
      }catch(error){if(dialog.querySelector('form')===node)node.querySelector('.form-error').textContent=error.message;}finally{lock(false);}
    };
    dialog.addEventListener('close',()=>{ticket++;if(source)api('release',{token:source.token}).catch(()=>{});},{once:true});
  }
  async function openHistory() {
    const rows=await run('list',{});
    form('导入记录','<section class="transfer-history transfer-wide"></section><section class="transfer-report" aria-label="导入记录详情">选择记录查看报告、备份和状态。撤销会恢复该次导入前的全部时间数据，已有新修改时拒绝覆盖。</section>',()=>{},'','关闭');
    const node=dialog.querySelector('form'),list=node.querySelector('.transfer-history'),output=node.querySelector('.transfer-report');
    async function show(id){try{
      const batch=await run('get',{id});if(dialog.querySelector('form')!==node)return;report(output,batch);const status=document.createElement('p');status.textContent=`状态：${({pending:'待确认',approved:'已批准，未完成',applied:'已导入',undone:'已撤销',blocked:'已阻止'})[batch.status]||batch.status}`;output.append(status);
      if(batch.status==='applied'){
        const confirmation=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.setAttribute('aria-label','确认撤销这次导入');confirmation.append(check,document.createTextNode('确认恢复此批导入前全部时间数据'));const undo=document.createElement('button');undo.type='button';undo.textContent='撤销这次导入';undo.disabled=true;check.onchange=()=>undo.disabled=!check.checked;
        undo.onclick=async()=>{undo.disabled=true;try{await run('undo',{id},true);notice.textContent='已撤销导入，恢复导入前时间数据。';await show(id);}catch(error){node.querySelector('.form-error').textContent=error.message;undo.disabled=!check.checked;}};output.append(confirmation,undo);
      }
      if(['pending','approved'].includes(batch.status)){
        const confirmation=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.setAttribute('aria-label','确认继续这次导入');confirmation.append(check,document.createTextNode('已核对本记录的完整差异和导入影响'));const apply=document.createElement('button');apply.type='button';apply.textContent='备份并继续导入';apply.disabled=true;check.onchange=()=>apply.disabled=!check.checked;
        apply.onclick=async()=>{apply.disabled=true;try{await run('apply',{id:batch.id,revision:batch.revision,contentHash:batch.contentHash,idempotencyKey:`desktop-import:${batch.id}`},true);notice.textContent='已完成导入并建立独立备份。';await show(id);}catch(error){node.querySelector('.form-error').textContent=error.message;apply.disabled=!check.checked;}};output.append(confirmation,apply);
      }
    }catch(error){node.querySelector('.form-error').textContent=error.message;}}
    for(const row of rows){const button=document.createElement('button');button.type='button';button.textContent=`${row.sourceName} · ${({pending:'待确认',approved:'已批准，未完成',applied:'已导入',undone:'已撤销',blocked:'已阻止'})[row.status]||row.status} · ${row.createdAt}`;button.dataset.batch=row.id;button.onclick=()=>show(row.id);list.append(button);}
    if(!rows.length)list.textContent='尚无导入记录';
  }
  function openExport() {
    form('导出时间数据','<label class="transfer-wide">导出范围<select name="scope" aria-label="导出范围"><option value="all">全部学期</option><option value="current">当前学期</option></select></label><p>导出为 JSON v3，保留业务字段；不包含本地审批历史、实体版本、笔记或旧 AI 配置。保存的是打开保存选择器时的快照；覆盖已有文件前会留存副本。</p>',async fields=>{
      const value=await run('export',fields.scope==='current'?{semesterIds:[currentSemester()]}:{});
      notice.textContent=value.canceled?'已取消导出。':`已导出 ${value.semesterCount} 个学期：${value.path}${value.backupPath?`；原文件副本：${value.backupPath}`:''}`;
    },'','选择位置并导出');
  }
  return {openImport,openHistory,openExport};
}
