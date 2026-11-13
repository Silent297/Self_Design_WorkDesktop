const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {randomUUID,createHash}=require('node:crypto');
const {root}=require('./runtime.cjs');
const runDir=path.join(root,'_work/p3',`acceptance-${Date.now()}-${randomUUID().slice(0,8)}`);
fs.mkdirSync(runDir,{recursive:true});
const suites=[
 ['foundation','scripts/p2/verify-foundation.mjs'],['layout','scripts/p3/verify-layout.cjs'],
 ['time','scripts/p3/verify-time-ui.cjs'],['operations','scripts/p3/verify-time-operations.cjs'],
 ['productivity','scripts/p3/verify-time-productivity.cjs'],['gestures','scripts/p3/verify-calendar-gestures.cjs'],
 ['menus','scripts/p3/verify-calendar-menus.cjs'],['clock','scripts/p3/verify-calendar-clock.cjs'],
 ['repeat','scripts/p3/verify-repeat.cjs'],['transfer','scripts/p3/verify-transfer.cjs'],
 ['overall','scripts/p3/verify-overall.cjs'],
 ['launch-1','scripts/p3/verify-launch.cjs'],['launch-2','scripts/p3/verify-launch.cjs'],['launch-3','scripts/p3/verify-launch.cjs'],
];
function hashes(){
 const files=[];function walk(directory){for(const entry of fs.readdirSync(path.join(root,directory),{withFileTypes:true})){const file=path.posix.join(directory,entry.name);if(entry.isDirectory())walk(file);else if(entry.isFile())files.push(file);}}
 walk('src');walk('scripts/p3');walk('tests/p3');files.push('package.json','dist/renderer.js','dist/index.html');
 return Object.fromEntries(files.sort().map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
}
const sources=hashes(),records=[];
for(const [name,script]of suites){
 const began=Date.now(),run=spawnSync(process.execPath,[script],{cwd:root,env:{...process.env},windowsHide:true,encoding:'utf8',timeout:240000,maxBuffer:8*1024*1024});
 fs.writeFileSync(path.join(runDir,`${name}.stdout.log`),run.stdout||'',{flag:'wx'});
 fs.writeFileSync(path.join(runDir,`${name}.stderr.log`),run.stderr||'',{flag:'wx'});
 let summary=null,evidence=null,error=null;
 try{
  const match=/(?:^|\n)(\{\n[\s\S]*\})\s*$/.exec(run.stdout||'');if(!match)throw Error('No final JSON summary');
  const reported=JSON.parse(match[1]);evidence=reported.evidence||path.join(reported.runDir,'summary.json');
  summary=JSON.parse(fs.readFileSync(evidence,'utf8'));if(!summary.pass)throw Error(summary.failure||'Suite failed');
 }catch(e){error=String(e.message);}
 const record={name,script,pass:run.status===0&&!error,status:run.status,error:run.error?String(run.error):error,durationMs:Date.now()-began,evidence,checks:summary?.results||null};
 records.push(record);console.log(`${record.pass?'PASS':'FAIL'} ${name} (${record.durationMs}ms) ${evidence||record.error}`);
 // Native UI runs are sequential so focus and input never compete with another test window.
 fs.writeFileSync(path.join(runDir,'checkpoint.json'),JSON.stringify({records,sources},null,2));
}
const unchanged=JSON.stringify(sources)===JSON.stringify(hashes());
const summary={pass:unchanged&&records.every(r=>r.pass),sourceUnchangedDuringRun:unchanged,records,sources,runDir,
 scope:'Complete P3 synthetic acceptance; A01–A40 interface scope, not P4/P5/P6 or product A01–A20 completion'};
fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx'});
console.log(JSON.stringify({pass:summary.pass,evidence:path.join(runDir,'summary.json')},null,2));
process.exitCode=summary.pass?0:1;
