const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..'),definitionFile=path.join(root,'docs/P4验收映射.json');
function checkCoverage(summary){
 const definition=JSON.parse(fs.readFileSync(definitionFile)),lookup=new Map();
 for(const record of summary.records)for(const item of record.checks)lookup.set(record.name+':'+item.name,record.pass&&item.pass);
 const ids=new Set(),cases=definition.cases.map(item=>{const unique=!ids.has(item.id);ids.add(item.id);return {id:item.id,title:item.title,pass:unique&&item.checks.length>0&&item.checks.every(key=>lookup.get(key)===true),missingOrFailed:item.checks.filter(key=>lookup.get(key)!==true),checks:item.checks};});
 const real=summary.records.find(r=>r.name==='samples'),data=real?JSON.parse(fs.readFileSync(real.evidence)):null;
 const originalsUnchanged=Boolean(data?.originalChecks.length>=data?.metrics.length*2&&data.originalChecks.every(x=>x.unchanged)),denied=['save','checkpoint','dropDraft','search','resource'];
 const originalWriteGuard=Boolean(data?.guardTrace&&denied.every(method=>!data.guardTrace.allowed[method]&&data.guardTrace.denied[method]>0));
 const sourceRecords=summary.records.map(record=>{const child=JSON.parse(fs.readFileSync(record.evidence));return {suite:record.name,pass:record.pass,hashes:Object.keys(child.sources||{}).length,mismatches:Object.entries(child.sources||{}).filter(([file,hash])=>!fs.existsSync(path.join(root,file))||createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')!==hash).map(([file])=>file)};});
 const pass=Boolean(summary.pass&&summary.sourceUnchangedDuringRun&&summary.realScopeRequested&&cases.length===14&&cases.every(x=>x.pass)&&originalsUnchanged&&originalWriteGuard&&sourceRecords.every(x=>x.pass&&!x.mismatches.length));
 return {pass,scope:definition.scope,cases,references:cases.reduce((n,x)=>n+x.checks.length,0),originalsUnchanged,originalWriteGuard,realNotes:data?.metrics.length||0,originalIntegrityChecks:data?.originalChecks.length||0,sourceRecords,definitionHash:createHash('sha256').update(fs.readFileSync(definitionFile)).digest('hex'),limitations:'Original notes were never edited; real-source writing, full-vault compatibility, Agent approvals and installation are not proven by this scoped P4 acceptance.'};
}
if(require.main===module){const result=checkCoverage(JSON.parse(fs.readFileSync(process.argv[2])));console.log(JSON.stringify(result,null,2));process.exitCode=result.pass?0:1;}
module.exports={checkCoverage};
