const {test}=require('node:test'),assert=require('node:assert/strict');
const {parseTodoText:parse}=require('../../src/shared/todo-input.cjs');
const today='2026-11-12'; // Thursday, independent of the machine clock/timezone.
test('local todo: absolute dates and category vocabulary',()=>{
  for(const [raw,date]of [['2026年11月20日 交论文','2026-11-20'],['2026/11/20 交论文','2026-11-20'],['11月20号 交论文','2026-11-20'],['11-20 交论文','2026-11-20'],['1/2 交论文','2027-01-02']]){
    const result=parse(raw,today);assert.equal(result.dueDate,date);assert.equal(result.title,'交论文');assert.equal(result.category,'project');
  }
});
test('local todo: relative dates use longest phrase and calendar arithmetic',()=>{
  for(const [phrase,date]of [['今天','2026-11-12'],['明天','2026-11-13'],['后天','2026-11-14'],['大后天','2026-11-15'],['十二天后','2026-11-24'],['两周之后','2026-11-26'],['一个月以后','2026-12-12'],['20号','2026-11-20']])assert.equal(parse(`${phrase} 交作业`,today).dueDate,date,phrase);
  assert.equal(parse('明天交作业','2026-12-31').dueDate,'2027-01-01');
  assert.equal(parse('一个月后交作业','2026-12-12').dueDate,'2027-01-12');
});
test('local todo: explicit weeks use Monday calendar weeks',()=>{
  for(const [phrase,date]of [['下周一','2026-11-16'],['下周五','2026-11-20'],['本周一','2026-11-09'],['这星期天','2026-11-15'],['周一','2026-11-16'],['星期4','2026-11-12'],['礼拜日','2026-11-15']])assert.equal(parse(`${phrase} 交作业`,today).dueDate,date,phrase);
});
test('local todo: invalid dates never normalize into a different date',()=>{
  for(const raw of ['2026-02-30 交作业','2026年13月1日交作业','2/29 交作业','11月31日交作业','2026-00-12 交作业','2026-11-00交作业']){
    const result=parse(raw,today);assert.equal(result.dueDate,null,raw);assert.ok(result.warning);assert.equal(result.title,raw);
  }
  assert.equal(parse('2月29日交作业','2028-01-01').dueDate,'2028-02-29');
  assert.equal(parse('一个月后交作业','2026-01-31').dueDate,null);
  assert.equal(parse('31号交作业','2026-04-15').dueDate,null);
});
test('local todo: independent importance suggestion and classification precedence',()=>{
  for(const [raw,category]of [['重要论文总结','project'],['紧急运动','leisure'],['加急周报','review'],['取快递','errand'],['作业','homework']])assert.equal(parse(raw,today).category,category);
  assert.equal(parse('明天交重要作业',today).important,true);
  assert.equal(parse('明天交作业',today).important,false);
  assert.equal(Object.hasOwn(parse('紧急作业',today),'importance'),false);
});
test('local todo: empty/title-only/date-only and HTML remain inert strings',()=>{
  assert.equal(parse('   ',today).title,'');assert.equal(parse('明天',today).title,'明天');
  assert.equal(parse('<img src=x onerror=alert(1)>',today).title,'<img src=x onerror=alert(1)>');
  assert.equal(parse('会议 9:30–10:30',today).dueDate,null);
});
test('local todo: malformed reference and oversized text fail explicitly',()=>{
  for(const day of ['bad','2026-02-30',null])assert.throws(()=>parse('明天',day));
  assert.throws(()=>parse('字'.repeat(1001),today));assert.throws(()=>parse(null,today));
});
