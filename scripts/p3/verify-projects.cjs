const {_electron}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {prepare,root}=require('./runtime.cjs');
const {createDesktopTime}=require('../../src/main/time/desktop.cjs');
const {localDate}=require('../../src/shared/calendar-clock.cjs');

async function verify(){
  const work=path.join(root,'_work');
  fs.mkdirSync(work,{recursive:true});
  const base=fs.mkdtempSync(path.join(work,'projects-'));
  console.log(base);
  const profile=path.join(base,'profile'),vault=path.join(base,'vault');
  fs.mkdirSync(profile);fs.mkdirSync(vault);
  const note=path.join(vault,'实验记录.md');
  const markdown='# 实验记录\n- [ ] 整理原始数据\n- [x] 读文献\n- [ ] 整理原始数据\n- [ ] 复核实验结果';
  fs.writeFileSync(note,markdown);
  fs.writeFileSync(path.join(vault,'其他.md'),'# Other');
  fs.writeFileSync(path.join(vault,'讲义.pdf'),'fixture');
  fs.mkdirSync(path.join(vault,'code'));
  const file=path.join(profile,'time-workbench.sqlite');
  const time=createDesktopTime(file);
  const monday=new Date();
  monday.setDate(monday.getDate()-(monday.getDay()+6)%7);
  const s=time.call('semesters.create',{name:'合成学期',firstWeekMonday:localDate(monday)}).data;
  const day=localDate(new Date());
  const id=crypto.randomUUID();
  assert.ok(time.call('mutate',{semesterId:s.id,expectedRevision:s.revision,idempotencyKey:crypto.randomUUID(),changes:[
    {entityType:'todo',entityId:id,op:'create',after:{title:'提交阶段报告',progressPercent:40,dueDate:day}},
    {entityType:'schedule',op:'create',after:{date:day,todoId:id,startPeriod:1,endPeriod:1,actualSeconds:4500,done:true}},
    {entityType:'course',op:'create',after:{name:'机器学习',day:1,startPeriod:3,endPeriod:4,startWeek:1,endWeek:10}},
  ]}).ok);
  time.close();
  const env={...process.env,P3_USER_DATA:profile,WORKDESKTOP_MCP:'0'};
  delete env.ELECTRON_RUN_AS_NODE;
  const packaged=process.env.WORKDESKTOP_TEST_EXE;
  const runtime=packaged?{executablePath:packaged}:prepare();
  const app=await _electron.launch({executablePath:runtime.executablePath,args:packaged?[]:[runtime.application],env});
  const page=await app.firstWindow();
  try {
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await app.evaluate(({dialog,shell},files)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[files.shift()]});
      shell.showItemInFolder=file=>{globalThis.revealed=file;};
    },[vault,path.join(vault,'讲义.pdf'),path.join(vault,'code')]);
    await page.locator('#home [data-action=preset][data-id=notes]').click();
    await page.locator('[data-note=pick]').click();
    await page.locator('[data-path="实验记录.md"]').click();
    await page.locator('[data-note=projects]').click();
    const board=page.locator('.projects-dialog[open]');
    const act=a=>board.locator('[data-project="'+a+'"]').first().click();
    const save=()=>board.locator('button[type=submit]').click();
    await act('create');
    await board.locator('[name=name]').fill('数据分析实验');
    await board.locator('[name=courseId]').selectOption({index:1});
    await act('add-stage');
    await board.locator('.project-milestone input').first().fill('数据准备');
    await act('add-note');await act('add-file');await act('add-folder');
    await board.locator('.project-resources').getByText('code').waitFor();
    // Exercise overlapping refreshes from the save and change notifications.
    await app.evaluate(({BrowserWindow})=>{
      const view=BrowserWindow.getAllWindows()[0].webContents;
      let sent=0;
      const timer=setInterval(()=>{
        if(!view.isDestroyed())view.send('time:changed',{});
        if(++sent===20)clearInterval(timer);
      },5);
    });
    await save();
    await board.locator('aside [aria-current=true]').filter({hasText:'数据分析实验'}).waitFor();
    await act('convert');
    assert.equal(await board.locator('[name=task]').count(),2);
    await board.locator('[name=milestone]').selectOption({index:1});
    for(const input of await board.locator('[name=task]').all())await input.check();
    await save();
    await board.getByText('已创建 2 项无截止待办。').waitFor();
    await act('convert');assert.equal(await board.locator('[name=task]').count(),0);
    await act('back');
    await act('close');
    await page.locator('[data-time=todo-edit]').first().click();
    const dialog=page.locator('.time-dialog[open]');
    await dialog.locator('[name=projectId]').selectOption({index:1});
    await dialog.locator('[type=submit]').click();
    await page.locator('.project-tag').first().click();
    await board.getByText('提交阶段报告',{exact:true}).waitFor();
    assert.match(await board.locator('.project-stat').innerText(),/1 小时 15 分/);
    const task=board.locator('article').filter({hasText:'整理原始数据'});
    await task.locator('[data-project=toggle]').click();
    await board.locator('.project-stage').filter({hasText:'1/2'}).waitFor();
    await act('new-task');
    assert.ok(await dialog.locator('[name=projectId]').inputValue());
    await dialog.locator('[name=title]').fill('整理答辩材料');
    await dialog.locator('.task-panel summary').first().click();
    await dialog.locator('[name=dependsOn][value="'+id+'"]').check();
    await dialog.locator('[name=estimatedMinutes]').fill('45');
    await dialog.locator('[type=submit]').click();
    const dependent=board.locator('article').filter({hasText:'整理答辩材料'});
    await dependent.getByText('等待 提交阶段报告').waitFor();
    assert.equal(await dependent.locator('[data-project=toggle]').count(),0);
    await board.screenshot({path:path.join(base,'board.png')});
    const parent=board.locator('article').filter({has:page.getByText('提交阶段报告',{exact:true})});
    await parent.locator('[data-project=toggle]').click();
    await dependent.locator('[data-project=toggle]').waitFor();
    await parent.getByText('重新打开').click();
    await dependent.getByText('等待 提交阶段报告').waitFor();
    await board.locator('[data-project=resource]').filter({hasText:'code'}).click();
    await page.waitForTimeout(150);
    assert.equal(await app.evaluate(()=>globalThis.revealed),path.join(vault,'code'));
    await act('reports');
    await board.locator('[name=kind]').selectOption('week');
    await act('generate');
    const content=await board.locator('textarea').inputValue();
    assert.match(content,/周报/);assert.match(content,/机器学习 · 1 小时 15 分/);
    await board.locator('[name=path]').fill('周报.md');
    await save();
    await board.getByText('已保存新笔记 · 周报.md').waitFor();
    await board.locator('textarea').fill('不应覆盖');
    await save();
    await board.locator('.project-message').filter({hasText:'EXTERNAL_CHANGE'}).waitFor();
    assert.equal(fs.readFileSync(path.join(vault,'周报.md'),'utf8'),content);
    await board.locator('[name=kind]').selectOption('month');
    await save();
    await board.getByText('报告范围已变化，请重新生成或恢复原范围。').waitFor();
    await act('back');assert.ok(await board.locator('textarea').isVisible());
    await act('back');await act('close');
    await page.locator('[data-path="其他.md"]').click();
    await page.locator('.notes-path').filter({hasText:'其他.md'}).waitFor();
    await page.locator('.project-tag').first().click();
    await act('resource');
    await board.waitFor({state:'hidden'});
    await page.locator('.notes-path').filter({hasText:'实验记录.md'}).waitFor();
    assert.equal(fs.readFileSync(note,'utf8'),markdown);

    // A second writer changes the revision while the project editor is open.
    await page.locator('[data-note=projects]').click();
    await act('settings');
    await board.locator('[name=name]').fill('待核对项目名称');
    const changed=await page.evaluate(async today=>{
      const {data:{state}}=await window.workbench.time('snapshot',{today,sortBy:'priority'});
      return window.workbench.time('mutate',{semesterId:state.semester.id,expectedRevision:state.revision,
        idempotencyKey:crypto.randomUUID(),changes:[{entityType:'todo',op:'create',after:{title:'并发添加的待办',todoType:'undated'}}]});
    },day);
    assert.ok(changed.ok);
    await save();
    await board.getByText('学期或数据已变化，请返回看板重新操作。').waitFor();
    assert.equal(await board.locator('[name=name]').inputValue(),'待核对项目名称');
    await act('back');
    await board.locator('h3').filter({hasText:'数据分析实验'}).waitFor();
    await act('select');
    await board.getByText('并发添加的待办').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS project board, milestone, checklist, note links, authorized reveal and report');
  } catch(error) {
    console.log(await page.locator('.project-message').allTextContents());
    await page.screenshot({path:path.join(base,'failure.png')});
    throw error;
  } finally {await app.close();}
}
verify().catch(e=>{console.error(e);process.exitCode=1;});
