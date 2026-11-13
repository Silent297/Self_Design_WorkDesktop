const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {randomUUID,createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..'),runDir=path.join(root,'_work/p4',`service-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
const sources=Object.fromEntries(['src/main/files/desktop-notes.cjs','src/main/files/notes.cjs','src/main/files/note-links.cjs','src/main/files/note-drafts.cjs','scripts/p4/readonly-scope.cjs',...fs.readdirSync(path.join(root,'tests/p4')).filter(f=>f.endsWith('.cjs')).map(f=>'tests/p4/'+f)].map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const records=[];
for(const [name,exe,env]of [['node',process.execPath,{...process.env}],['electron',require('electron'),{...process.env,ELECTRON_RUN_AS_NODE:'1'}]]){
 if(name==='node')delete env.ELECTRON_RUN_AS_NODE;
 const result=spawnSync(exe,['--test','--test-reporter=tap','tests/p4/*.test.cjs'],{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:90000,maxBuffer:4*1024*1024});
 fs.writeFileSync(path.join(runDir,`${name}.stdout.log`),result.stdout||'',{flag:'wx'});fs.writeFileSync(path.join(runDir,`${name}.stderr.log`),result.stderr||'',{flag:'wx'});
 const counts=Object.fromEntries(['tests','pass','fail','skipped','cancelled'].map(key=>{const match=result.stdout?.match(new RegExp(`^# ${key} (\\d+)$`,'m'));return [key,match?Number(match[1]):null];}));
 records.push({name,status:result.status,error:result.error?.message||null,counts,pass:result.status===0&&counts.tests>0&&counts.tests===counts.pass&&counts.fail===0&&counts.skipped===0&&counts.cancelled===0});
}
const report={pass:records.every(r=>r.pass),records,sources,runDir,scope:'P4 synthetic notes and links unit tests under Node and Electron Node runtimes'};fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report,null,2));process.exitCode=report.pass?0:1;
