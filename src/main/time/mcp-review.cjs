const {randomUUID} = require('node:crypto');
const {check, object, integer, uuid, canonical, timeRange, clock} = require('./rules.cjs');
const {describe} = require('../../shared/todo-category.cjs');

const labels = {
  title:'名称', category:'分类', todoType:'类型', dueDate:'截止日', important:'重要标记',
  importance:'重要性', pinned:'置顶', estimatedMinutes:'预计分钟', progressPercent:'独立进度',
  done:'完成', splittable:'可拆分', chunkMinutes:'每段分钟', steps:'子任务', dependsOn:'前置任务',
};

function todoChanges(input,todos) {
  object(input,['items']);
  check(Array.isArray(input.items) && input.items.length>=1 && input.items.length<=20,'每次可提交 1 至 20 项待办');
  const seen=new Set();
  return input.items.map(item=>{
    object(item,['op','todoId','version','fields']);
    const {op,fields}=item;
    check(op==='create' || op==='update','仅支持新建或编辑待办');
    object(fields,Object.keys(labels),'fields');
    check(Object.keys(fields).length>0,'请提供要修改的字段');
    const after=structuredClone(fields);
    let id, old;
    if (op==='create') {
      check(item.todoId===undefined && item.version===undefined && typeof after.title==='string','新建仅填写 fields，必须提供名称');
      id=randomUUID();
    } else {
      id=uuid(item.todoId);
      old=todos.find(t=>t.id===id);
      check(old,'待办不存在或已归档');
      check(!seen.has(id),'每项待办只能编辑一次');
      seen.add(id);
      check(old.version===item.version,'待办版本已变更，请重新查询');
      check(!Object.hasOwn(fields,'todoType') || fields.todoType===old.todoType,'编辑时不支持更换待办类型');
    }
    const routine=(old?.todoType ?? after.todoType)==='routine';
    if (after.done!==undefined) {
      check(typeof after.done==='boolean' && after.progressPercent===undefined,'完成状态和进度只需指定其一');
      after.progressPercent=after.done ? 100 : 0;
      delete after.done;
    }
    if (after.progressPercent!==undefined) {
      check(!routine,'日常项目按次完成，不能修改整体进度');
      integer(after.progressPercent,0,100,'progressPercent');
    } else if (!old && !routine) after.progressPercent=0;
    if (after.splittable===false && after.chunkMinutes===undefined) after.chunkMinutes=null;
    return {entityType:'todo',entityId:id,op,after,...(old ? {baseVersion:item.version} : {})};
  });
}

function reviewChanges(diffs,state) {
  const names=new Map(state.todos.map(t=>[t.id,t.title]));
  return diffs.map(({entityType,entityId,op,before,after})=>{
    const row=after||before;
    const title=entityType==='todo' ? row.title : names.get(row.todoId);
    const fields=Object.keys(labels).filter(k=>before && after ? canonical(before[k])!==canonical(after[k]) :
      ['title','category','todoType','importance','progressPercent'].includes(k) ||
      (Array.isArray(row[k]) ? row[k].length>0 : row[k]!=null && row[k]!==false));
    function image(item) {
      if (!item) return null;
      if (entityType==='schedule') {
        const [start,end]=timeRange(item).map(clock);
        return {date:item.date,start,end};
      }
      return Object.fromEntries(fields.map(k=>[k,item[k]]));
    }
    return {entityType,entityId,op,title,before:image(before),after:image(after)};
  });
}

const clean = s=>String(s).replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,' ');
const span = s=>s.date+' '+s.start+'–'+s.end;
function display(k,v,names) {
  if (v==null) return k==='progressPercent' ? '随日程联动' : '未设置';
  if (k==='steps') return v.map(s=>(s.done?'☑ ':'☐ ')+clean(s.title)).join('、')||'无';
  if (k==='dependsOn') return v.map(id=>clean(names.get(id)??id)+' ('+id.slice(0,8)+')').join('、')||'无';
  if (k==='category') return clean(describe(v)?.name??v)+' '+(describe(v)?.color??'');
  if (k==='todoType') return {normal:'普通',undated:'无截止',routine:'日常'}[v];
  if (typeof v==='boolean') return v?'是':'否';
  return clean(v)+(k==='progressPercent'?'%':'');
}
function confirmation(items,kind,semester,names) {
  const undo=kind==='undo';
  const button=undo?'确认撤销整批':kind==='todos'?'写入待办':items[0].original?'确认重排':'写入日程';
  const detail=items.map((i,n)=>{
    const header=(n+1)+'. '+clean(i.title);
    if (kind==='schedule') {
      const prefix=i.original ? (i.action==='move'?'移动 ':'补排并保留原记录 ')+span(i.original)+' → ' : '';
      return header+'　'+prefix+span(i);
    }
    const action=i.op==='delete'?'删除':i.op==='create'?'新建':undo?'还原':'修改';
    const label=header+' ('+i.entityId.slice(0,8)+') · '+action+(i.entityType==='todo'?'待办':'日程');
    if (i.entityType==='schedule') return label+'　'+span(i.before)+(i.after?' → '+span(i.after):'');
    const text=Object.keys(i.after||i.before).map(k=>{
      const fmt=obj=>display(k,obj[k],names);
      return labels[k]+' '+(i.before ? fmt(i.before)+(i.after?' → ':''):'')+(i.after?fmt(i.after):'');
    });
    return label+'\n    '+text.join('，');
  }).join('\n');
  check(detail.length<=4000,'变更明细过长，请减少每批内容后重试');
  return {type:'question',title:'外部 Agent · '+clean(semester),
    message:(undo?'撤销以下整批变更？':button+'，共 '+items.length+' 项，是否继续？'),
    detail, buttons:['取消',button],cancelId:0,defaultId:0};
}

module.exports={todoChanges,reviewChanges,confirmation};
