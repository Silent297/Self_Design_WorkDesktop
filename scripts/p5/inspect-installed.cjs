// Read installed program code only. Never imports a Host or opens a DSH home/session.
const fs=require('node:fs'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto'),asar=require('@electron/asar');
const root=path.resolve(__dirname,'../..'),archive='D:/DSHDesktop/Official/resources/app.asar';
const read=file=>asar.extractFile(archive,file.replaceAll('/','\\'));
const source=read('dsh/node_modules/@deepseek-ai/dsh-api-session-controller/lib/index.js'),lines=source.toString('utf8').split('\n');
const app=JSON.parse(read('package.json')),pkg=JSON.parse(read('dsh/node_modules/@deepseek-ai/dsh-api-session-controller/package.json'));
const anchors={coldPage:lines.findIndex(l=>l.includes('async page(request, signal)'))+1,coldSource:lines.findIndex(l=>l.includes('this.sourceFor(request.address, signal, false)'))+1,followPromotion:lines.findIndex(l=>l.includes('this.promote(promotion)'))+1,list:lines.findIndex(l=>l.includes('async list(_request, signal)'))+1};
const runDir=path.join(root,'_work/p5',`installed-${Date.now()}-${randomUUID().slice(0,8)}`);fs.mkdirSync(runDir,{recursive:true});
const result={pass:Object.values(anchors).every(x=>x>0),observedAt:new Date().toISOString(),application:{version:app.version,buildCommit:app.dshBuildCommit,buildDirty:app.dshBuildDirty},controllerVersion:pkg.version,archiveHash:createHash('sha256').update(fs.readFileSync(archive)).digest('hex'),controllerHash:createHash('sha256').update(source).digest('hex'),anchors,scope:'Installed code inspection only; anchors explain cold-page versus activating-follow distinction, not an official Host runtime acceptance',runDir};
fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result,null,2));process.exitCode=result.pass?0:1;
