// Local form suggestions only. No model, persistence or scheduling operations.
// Category vocabulary derives from time_manage v1.4.3 (MIT, Silent297).
const DAY=86400000;
function calendarDate(year,month,day) {
  const value=`${String(year).padStart(4,'0')}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
  const stamp=Date.parse(`${value}T00:00:00Z`);
  return year>=1&&year<=9999&&Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===value?value:null;
}
function shift(day,count) {
  const stamp=Date.parse(`${day}T00:00:00Z`)+count*DAY;
  if(!Number.isFinite(stamp))return null;
  const result=new Date(stamp).toISOString().slice(0,10);
  return /^\d{4}-/.test(result)?result:null;
}
function number(text) {
  if(/^\d+$/.test(text))return Number(text);
  const digits={'零':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
  if(Object.hasOwn(digits,text))return digits[text];
  const m=text.match(/^([一二两三四五六七八九]?)十([一二三四五六七八九]?)$/);
  return m?(m[1]?digits[m[1]]:1)*10+(m[2]?digits[m[2]]:0):null;
}
function dateSuggestion(text,today) {
  const [year,month,day]=today.split('-').map(Number);
  const invalid=phrase=>({phrase,date:null,warning:`无法确定日期“${phrase}”，请手动填写截止日期。`});
  const found=(phrase,date,hint='')=>date?{phrase,date,hint}:invalid(phrase);
  let m=text.match(/(?<!\d)(\d{4})[年/-](\d{1,2})[月/-](\d{1,2})[日号]?(?!\d)/);
  if(m)return found(m[0],calendarDate(+m[1],+m[2],+m[3]));
  m=text.match(/(?<![\d:：])(\d{1,2})(?:月|[-/])(\d{1,2})[日号]?(?![\d:：节])/);
  if(m){
    // Reject impossible dates before rollover; 2/29 may use the next year only
    // when the current-year date exists and has already passed.
    let date=calendarDate(year,+m[1],+m[2]);
    if(date&&date<today)date=calendarDate(year+1,+m[1],+m[2]);
    return found(m[0],date,'未指定年份，采用本年；已过去则采用下一年。');
  }
  m=text.match(/(大后天|后天|明天|明日|今天|今日)/);
  if(m)return found(m[0],shift(today,{'大后天':3,'后天':2,'明天':1,'明日':1,'今天':0,'今日':0}[m[0]]));
  m=text.match(/([一二两三四五六七八九十\d]+)\s*(天|周|个月)(之后|以后|后|以内|内)/);
  if(m){
    const n=number(m[1]);if(n===null||!Number.isSafeInteger(n)||n>36600)return invalid(m[0]);
    if(m[2]!=='个月')return found(m[0],shift(today,n*(m[2]==='周'?7:1)));
    const target=year*12+month-1+n;
    return found(m[0],calendarDate(Math.floor(target/12),target%12+1,day));
  }
  m=text.match(/(下|这|本)?(周|星期|礼拜)([一二三四五六日天1-7])/);
  if(m){
    const index={'一':0,'二':1,'三':2,'四':3,'五':4,'六':5,'日':6,'天':6,'1':0,'2':1,'3':2,'4':3,'5':4,'6':5,'7':6}[m[3]];
    const current=(new Date(`${today}T00:00:00Z`).getUTCDay()+6)%7;
    const delta=m[1]?index-current+(m[1]==='下'?7:0):(index-current+7)%7;
    return found(m[0],shift(today,delta),m[1]?'按周一至周日的自然周计算，请核对具体日期。':'采用从今天起最近的该星期。');
  }
  m=text.match(/(?<!\d)(\d{1,2})号/);
  if(m){
    let date=calendarDate(year,month,+m[1]);
    if(date&&date<today)date=calendarDate(month===12?year+1:year,month===12?1:month+1,+m[1]);
    return found(m[0],date,'未指定月份，采用本月；已过去则采用下一月。');
  }
  return null;
}
function category(text) {
  if(/(大创|论文|毕设|课题|项目|竞赛|比赛|调研|长期)/.test(text))return 'project';
  if(/(娱乐|游戏|电影|追剧|看剧|运动|健身|锻炼|休息|逛街|出游|旅行|旅游|听歌|音乐|打球|球赛)/.test(text))return 'leisure';
  if(/(总结|复盘|规划|计划|周报|月报|反思|整理)/.test(text))return 'review';
  if(/(取件|取快递|拿快递|快递|开会|组会|会议|打印|报销|缴费|预约|体检|报修|退换|退货|维修|买)/.test(text))return 'errand';
  return 'homework';
}
function parseTodoText(text,today) {
  if(typeof text!=='string'||text.length>1000)throw Error('一句话输入最多 1000 字');
  if(typeof today!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(today)||calendarDate(...today.split('-').map(Number))!==today)throw Error('无效的参考日期');
  const trimmed=text.trim(),suggestion=dateSuggestion(trimmed,today);
  let title=suggestion?.date?trimmed.replace(suggestion.phrase,'').replace(/\s+/g,' ').trim():trimmed;
  if(!title)title=trimmed;
  return {title,category:category(trimmed),dueDate:suggestion?.date||null,important:/(重要|紧急|加急)/.test(trimmed),
    hint:suggestion?.date?`识别到截止日期：${suggestion.date}。${suggestion.hint||''}`:'未识别截止日期，可手动填写。',warning:suggestion?.warning||''};
}
module.exports={parseTodoText};
