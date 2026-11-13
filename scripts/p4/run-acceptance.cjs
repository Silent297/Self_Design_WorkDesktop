const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process'),{createHash,randomUUID}=require('node:crypto');
const {root}=require('../p3/runtime.cjs');
const args=process.argv.slice(2);if(args.length&&!(args.length===2&&args[0]==='--scope'))throw Error('Usage: npm run verify:p4 [-- --scope <explicit-private-manifest>]');
const scope=args[1]?path.resolve(args[1]):null;if(scope&&!fs.existsSync(scope))throw Error('Scope manifest does not exist');
const runDir=path.join(root,'_work/p4',`acceptance-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
function hashes(){const files=[];function walk(dir){for(const e of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){const file=path.posix.join(dir,e.name);if(e.isDirectory())walk(file);else if(e.isFile())files.push(file);}}for(const dir of ['src','scripts/p4','tests/p4'])walk(dir);files.push('scripts/p3/runtime.cjs','package.json','dist/renderer.js','dist/index.html');return Object.fromEntries(files.sort().map(f=>[f,createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex')]));}
const sources=hashes(),records=[],suites=[['service','scripts/p4/verify-service.cjs',[]],['notes','scripts/p4/verify-notes.cjs',[]],['links','scripts/p4/verify-links.cjs',[]],['recovery','scripts/p4/verify-recovery.cjs',[]]];
if(scope)suites.push(['samples','scripts/p4/verify-samples.cjs',[scope]]);suites.push(['regression','scripts/p3/run-acceptance.cjs',[]]);
for(const [name,script,extra]of suites){
 const result=spawnSync(process.execPath,[script,...extra],{cwd:root,env:{...process.env},encoding:'utf8',windowsHide:true,timeout:name==='regression'?900000:240000,maxBuffer:8*1024*1024});
 fs.writeFileSync(path.join(runDir,name+'.stdout.log'),result.stdout||'',{flag:'wx'});fs.writeFileSync(path.join(runDir,name+'.stderr.log'),result.stderr||'',{flag:'wx'});let evidence=null,summary=null,error=result.error?.message||null;
 try{const match=/(?:^|\n)(\{\n[\s\S]*\})\s*$/.exec(result.stdout||'');if(!match)throw Error('Missing JSON result');const reported=JSON.parse(match[1]);evidence=reported.evidence||path.join(reported.runDir,'summary.json');summary=JSON.parse(fs.readFileSync(evidence));if(!summary.pass)throw Error('Acceptance suite failed');}catch(e){error=String(e.message);}
 records.push({name,pass:result.status===0&&!error,status:result.status,error,evidence,checks:summary?.results||summary?.records||[]});console.log(`${records.at(-1).pass?'PASS':'FAIL'} ${name} ${evidence||error}`);
 fs.writeFileSync(path.join(runDir,`checkpoint-${records.length}.json`),JSON.stringify({records,sources},null,2),{flag:'wx'});
 if(!records.at(-1).pass)break;
}
const sourceUnchangedDuringRun=JSON.stringify(sources)===JSON.stringify(hashes()),pass=records.length===suites.length&&records.every(r=>r.pass)&&sourceUnchangedDuringRun;
const summary={pass,sourceUnchangedDuringRun,realScopeRequested:Boolean(scope),records,sources,runDir,scope:'P4 synthetic acceptance plus optional explicitly supplied real-note read-only scope; not P5 Agent integration, real-source edits or P6 installation/migration'};
if(scope&&pass){const coverage=require('./check-coverage.cjs').checkCoverage(summary);fs.writeFileSync(path.join(runDir,'coverage.json'),JSON.stringify(coverage,null,2),{flag:'wx'});summary.coverage={pass:coverage.pass,file:path.join(runDir,'coverage.json'),cases:coverage.cases.length,checks:coverage.references};summary.pass=summary.pass&&coverage.pass;}
fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx'});console.log(JSON.stringify({pass:summary.pass,evidence:path.join(runDir,'summary.json')},null,2));process.exitCode=summary.pass?0:1;
