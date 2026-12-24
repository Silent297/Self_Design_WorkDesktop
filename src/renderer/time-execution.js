import { localDate } from '../shared/calendar-clock.cjs';

const pad = n => String(n).padStart(2,'0');
const time = n => pad(Math.floor(n/60))+':'+pad(n%60);
const span = s => s.date+' '+s.start+'–'+s.end;
export const duration = seconds => pad(Math.floor(seconds/3600))+':'+time(seconds%3600);
const minutes = n => n == null ? '未知' : n < 60 ? n+' 分' : Math.floor(n/60)+' 小时'+(n%60 ? ' '+n%60+' 分' : '');

export function progressRow(item) {
  const percent = item.progressPercent;
  if (percent == null && !item.actualSeconds && item.estimatedMinutes == null) return '';
  const effort = item.actualSeconds && item.actualSeconds < 60 ? item.actualSeconds+' 秒' : minutes(Math.floor(item.actualSeconds/60));
  const progress = percent == null ? '' :
    `<div class="progress-meter"><progress max="100" value="${percent}" aria-label="任务进度"></progress><b>${percent}%</b></div>`;
  const budget = item.todoType === 'routine' ? '' :
    `<span>剩余 ${minutes(item.remainingMinutes)}</span><span>已排 ${minutes(item.plannedMinutes)}</span>
    <span class="${item.unplannedMinutes ? 'work-gap' : ''}">待排 ${minutes(item.unplannedMinutes)}</span>`;
  return `<div class="work-progress">${progress}<div><span>已投入 ${effort}</span>${budget}</div></div>`;
}

export function showReschedule({ dialog, form, data, api, write, escape, input }) {
  const { state, blocks } = data;
  const today = new Date(), until = new Date(today);
  until.setDate(until.getDate()+6);
  const done = new Set(Object.values(data.todos).flat().filter(t=>t.effectiveDone).map(t=>t.id));
  for (const t of data.todoTrash) done.add(t.id);
  const todayKey = localDate(today), current = today.getHours()*60 + today.getMinutes();
  const titles = new Map(state.todos.map(t=>[t.id,t.title]));
  const retried = new Set(state.schedules.map(s=>s.retryOf));
  const rows = blocks.filter(b=>b.entityType==='schedule')
    .sort((a,b)=>a.date.localeCompare(b.date)||a.range[0]-b.range[0]).map(s=>{
      const retry = s.failed || s.date < todayKey || (s.date === todayKey && s.range[1] <= current);
      const started = s.actualSeconds > 0 || (s.date === todayKey && s.range[0] <= current);
      const status = s.locked ? '锁定' : s.done || done.has(s.todoId) ? '已完成' :
        s.timerStartedAt ? '计时中' : retried.has(s.id) ? '已补排' :
        retry && s.actualSeconds >= (s.range[1]-s.range[0])*60 ? '已用足时长' :
        !retry && started ? '请先记录结果' : '';
      return `<label><input type="checkbox" name="scheduleId" value="${s.id}" ${status?'disabled':''}>
        <span>${escape(titles.get(s.todoId))}<small>${s.date}　${s.range.map(time).join('–')}</small></span>
        <em>${status || (retry ? '补排' : '移动')}</em></label>`;
    });
  let plan, ticket = 0;
  form('动态重排', `<section class="replan-source"><strong>第 ${data.week} 周 · 选择原日程</strong>
    <div>${rows.join('') || '本周没有日程，请切换到原日程所在周。'}</div></section>
    ${input('from','目标起始日','date',localDate(today),'required')}${input('to','目标结束日','date',localDate(until),'required')}
    ${input('start','每天从','time','09:00','required')}${input('end','每天到','time','21:00','required')}
    <details class="replan-blocked"><summary>添加临时占用（可选）</summary>
      <div>${input('busyDate','占用日期','date')}${input('busyStart','占用开始','time','14:00')}${input('busyEnd','占用结束','time','17:00')}</div>
    </details>
    <section class="replan-review" role="status">移动未来日程，错过或失败的只补排未投入时长。保留原记录。</section>`,
    async () => {
      if (!plan) throw Error('请重新预览');
      preview.disabled = true;
      try { await write('applyReschedule', {planId: plan.planId}); }
      catch (e) {
        reset();
        result.textContent = '方案已失效，请重新预览。';
        throw e;
      }
    }, '<button type="button" data-preview-moves>预览重排</button>', '确认重排', state);
  const node = dialog.querySelector('form');
  const preview = node.querySelector('[data-preview-moves]');
  const result = node.querySelector('.replan-review');
  const submit = node.querySelector('[type=submit]');
  const error = node.querySelector('.form-error');
  function reset() {
    ticket++; plan = null;
    submit.disabled = true; submit.dataset.blocked = 'true';
    preview.disabled = false;
    error.textContent = '';
  }
  reset();
  function invalidate() {
    reset();
    result.textContent = '预览前不会修改日程。每批最多 20 项。';
  }
  node.addEventListener('input', invalidate);
  node.addEventListener('change', invalidate);
  node.querySelector('details').addEventListener('toggle', invalidate);
  preview.onclick = async () => {
    if (!node.reportValidity()) return;
    reset();
    const id = ticket;
    const values = new FormData(node);
    const {from,to,start,end,busyDate,busyStart,busyEnd} = Object.fromEntries(values);
    const request = { from, to, start, end, scheduleIds: values.getAll('scheduleId') };
    if (node.querySelector('details').open) {
      if (!busyDate || !busyStart || !busyEnd) { error.textContent = '请补齐临时占用日期和时间，或折叠此项'; return; }
      request.blocked = [{date:busyDate,start:busyStart,end:busyEnd}];
    }
    preview.disabled = true;
    result.textContent = '正在查找空档…';
    try {
      const value = await api('previewReschedule', {semesterId:state.semester.id, expectedRevision:state.revision, request});
      if (ticket !== id || !node.isConnected) return;
      plan = value;
      result.innerHTML = value.items.map(i =>
        `<div><strong>${i.action==='retry'?'补排':'移动'} · ${escape(i.title)}</strong>
          <small>${escape(span(i.original))}</small><b>→ ${escape(span(i))}</b></div>`).join('');
      submit.disabled = false; submit.dataset.blocked = 'false';
      submit.scrollIntoView({block:'nearest'});
    } catch (e) {
      if (ticket === id) result.textContent = '未修改任何日程。'+e.message;
    } finally { if (ticket === id) preview.disabled = false; }
  };
}
