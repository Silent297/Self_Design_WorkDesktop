const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const path=require('node:path');
const fs=require('node:fs');
const {DatabaseSync}=require('node:sqlite');
const {testDirectory}=require('../p2/test-directory.cjs');
const {createDesktopTime}=require('../../src/main/time/desktop.cjs');
const {createDesktopNotes}=require('../../src/main/files/desktop-notes.cjs');
const {period,report,checklist,records,sum}=require('../../src/shared/projects.cjs');

function ok(r){assert.ok(r.ok,JSON.stringify(r.error));return r.data;}
const day='2026-11-09';
function setup(t) {
  const file=path.join(testDirectory('project-test-'),'time.sqlite');
  let time=createDesktopTime(file);
  t.after(()=>time.close());
  const call=(method,args)=>time.call(method,args);
  const id=ok(call('semesters.create',{name:'Synthetic',firstWeekMonday:day})).id;
  const read=()=>ok(call('snapshot',{today:day,sortBy:'priority'}));
  const mutate=changes=>call('mutate',{semesterId:id,expectedRevision:read().state.revision,idempotencyKey:randomUUID(),changes});
  const create=(entityType,after,entityId=randomUUID())=>({entityType,entityId,op:'create',after});
  const courseId=randomUUID(),todoId=randomUUID(),projectId=randomUUID(),milestoneId=randomUUID();
  const project={id:projectId,name:'Study',courseId,milestones:[{id:milestoneId,name:'Analyze',dueDate:day}],
    links:[{kind:'note',path:'test.md',libraryId:'a'.repeat(64)}]};
  const settings=(projects,expectedRevision=read().state.revision)=>call('semesters.updateSettings',{
    semesterId:id,expectedVersion:read().state.semester.version,expectedRevision,patch:{projects}});
  function reopen(edit){
    time.close();
    if(edit){const db=new DatabaseSync(file);try{edit(db);}finally{db.close();}}
    time=createDesktopTime(file);
  }
  ok(mutate([create('course',{name:'Course',day:0,startWeek:1,endWeek:6,startPeriod:3,endPeriod:4},courseId)]));
  return {read,mutate,create,project,todoId,projectId,milestoneId,settings,reopen,get migration(){return time.migration;}};
}

test('v8 upgrade preserves tasks without project and initializes empty associations',t=>{
  const f=setup(t);
  ok(f.mutate([f.create('todo',{title:'Legacy',progressPercent:35,steps:[{title:'Test',done:false}]},f.todoId)]));
  const before=f.read().state;
  f.reopen(db=>db.exec(`ALTER TABLE semesters DROP COLUMN projects_json;
    UPDATE todos SET planning_json=json_remove(planning_json,'$.projectId','$.milestoneId');
    DELETE FROM schema_migrations WHERE version=9;
    PRAGMA user_version=8;`));
  assert.deepEqual(f.read().state,before);
  assert.deepEqual(f.read().state.semester.projects,[]);
  assert.equal(f.read().state.todos[0].projectId,null);
});

test('projects and milestones reject stale edits, dangling links and invalid paths atomically',t=>{
  const f=setup(t);
  const before=f.read().state;
  for (const path of ['../invalid.md','C:/invalid.md','/file.md','a\\b.md']) {
    assert.equal(f.settings([{...f.project,links:[{...f.project.links[0],path}]}]).ok,false);
  }
  assert.equal(f.settings([f.project,f.project]).ok,false);
  assert.deepEqual(f.read().state,before);
  ok(f.settings([f.project]));
  const rev=f.read().state.revision;
  ok(f.mutate([f.create('todo',{title:'Task',projectId:f.projectId,milestoneId:f.milestoneId},f.todoId)]));
  const saved=f.read().state;
  assert.equal(f.settings([f.project],rev).ok,false);
  assert.equal(f.settings([]).ok,false);
  assert.equal(f.settings([{...f.project,milestones:[]}]).ok,false);
  assert.equal(f.mutate([{op:'delete',entityType:'course',entityId:f.project.courseId,baseVersion:1}]).ok,false);
  assert.equal(f.mutate([f.create('todo',{title:'Invalid',milestoneId:f.milestoneId})]).ok,false);
  assert.deepEqual(f.read().state,saved);
});

test('portable import preserves semester-local projects and remaps courses, tasks and schedules',t=>{
  const f=setup(t);
  ok(f.settings([f.project]));
  ok(f.mutate([f.create('todo',{title:'Task',projectId:f.projectId,milestoneId:f.milestoneId},f.todoId),
    f.create('schedule',{todoId:f.todoId,date:day,startPeriod:1,endPeriod:1,actualSeconds:120,done:true})]));
  f.reopen();
  const sourceText=ok(f.migration.export({})).text;
  const p=ok(f.migration.preview({mode:'as-new',sourceText,sourceName:'copy.json'}));
  const binding={id:p.id,revision:p.revision,contentHash:p.contentHash};
  ok(f.migration.approve(binding));
  ok(f.migration.execute({...binding,idempotencyKey:randomUUID()}));
  const copy=f.read().state;
  const [project]=copy.semester.projects;
  assert.equal(project.courseId,copy.courses[0].id);
  assert.notEqual(project.courseId,f.project.courseId);
  assert.deepEqual(project.links,f.project.links);
  assert.equal(copy.todos[0].milestoneId,project.milestones[0].id);
  assert.equal(copy.todos[0].projectId,project.id);
  assert.equal(copy.schedules[0].todoId,copy.todos[0].id);
  assert.match(report(f.read(),'week',day,project.id).body,/Course · 2 分/);
});

test('daily, weekly, monthly reports include failed effort and exclude unexecuted plans',t=>{
  const f=setup(t);
  ok(f.settings([f.project]));
  const entry=(date,actualSeconds,extra={})=>f.create('schedule',{date,actualSeconds,startPeriod:1,endPeriod:1,todoId:f.todoId,...extra});
  ok(f.mutate([f.create('todo',{title:'Study',projectId:f.projectId},f.todoId),
    entry(day,600,{done:true}),entry('2026-11-10',30,{failed:true}),entry('2026-11-18',1800),
    entry('2026-11-20',0),entry('2026-12-01',100)]));
  assert.equal(sum(records(f.read())),2530);
  assert.match(report(f.read(),'day',day).body,/实际投入 10 分，完成 1 次，失败 0 次/);
  assert.match(report(f.read(),'week',day).body,/实际投入 10 分 30 秒/);
  const month=report(f.read(),'month',day).body;
  assert.match(month,/实际投入 40 分 30 秒/);
  assert.doesNotMatch(month,/2026-11-20|2026-12-01/);
  assert.deepEqual(period('week','2027-01-01'),{from:'2026-12-28',to:'2027-01-03'});
  assert.equal(period('month','2028-02-04').to,'2028-02-29');
});

test('only unchecked Markdown list tasks convert, ignoring duplicates, code and prose',()=>{
  const md='- [ ] A\n- [x] B\n- [ ] A\n  * [ ] C\n\n~~~\n- [ ] fake\n~~~\n\n- text\n\n[ ] ordinary';
  assert.deepEqual(checklist(md),['A','C']);
});

test('linked material and report operations enforce current grants and create-only writes',async t=>{
  const base=testDirectory('synthetic-project-notes-');
  const vault=path.join(base,'vault'),other=path.join(base,'other');
  for(const dir of [vault,other])fs.mkdirSync(dir);
  const outside=path.join(other,'test.pdf');
  fs.writeFileSync(outside,'outside');
  fs.writeFileSync(path.join(vault,'test.pdf'),'test');
  fs.mkdirSync(path.join(vault,'src'));
  let target=vault;
  const notes=createDesktopNotes({dialog:{showOpenDialog:async()=>({filePaths:[target]})},privateDirectory:path.join(base,'private')});
  t.after(()=>notes.dispose());
  const first=ok(await notes.call('pick',{}));
  const token=first.token;
  const save=(path,body='report')=>notes.call('createReport',{token,path,body});
  for(const name of ['../other/report.md','x.exe','.git/data.md'])assert.equal((await save(name)).ok,false);
  assert.ok(!fs.existsSync(path.join(other,'report.md')));
  ok(await save('new.md'));
  assert.equal((await save('new.md','changed')).ok,false);
  assert.equal(fs.readFileSync(path.join(vault,'new.md'),'utf8'),'report');
  target=outside;
  assert.equal((await notes.call('projectPick',{token,folder:false})).ok,false);
  target=path.join(vault,'test.pdf');
  const link=ok(await notes.call('projectPick',{token,folder:false}));
  assert.equal(link.path,'test.pdf');
  target=path.join(vault,'src');
  assert.equal(ok(await notes.call('projectPick',{token,folder:true})).kind,'folder');
  target=other;
  const second=ok(await notes.call('pick',{}));
  assert.notEqual(second.libraryId,first.libraryId);
  assert.equal((await notes.call('projectReveal',{token:second.token,link})).ok,false);
  assert.equal((await save('old.md')).ok,false);
  target=vault;
  assert.equal(ok(await notes.call('pick',{})).libraryId,first.libraryId);
});
