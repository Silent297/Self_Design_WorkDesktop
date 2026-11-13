const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const root = path.resolve(__dirname,'../..');
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function prepare({storageRoot=path.join(process.env.LOCALAPPDATA,'Programs','SelfDesignWorkDesktopP3'),runtimeSource=path.join(root,'node_modules/electron/dist'),projectRoot=root}={}) {
  const version=fs.readFileSync(path.join(runtimeSource,'version'),'utf8').trim();
  if(!/^[\w.-]+$/.test(version))throw Error('Invalid Electron runtime version');
  const identity={version,arch:process.arch,sha256:digest(path.join(runtimeSource,'electron.exe'))};
  const runtime=path.join(storageRoot,'runtimes',`${version}-${process.arch}-${identity.sha256.slice(0,16)}`),marker=path.join(runtime,'complete.json');
  if(!fs.existsSync(marker)){
    if(fs.existsSync(runtime))throw Error('Incomplete Electron runtime cache; preserve it for inspection');
    const staging=`${runtime}.${randomUUID()}.partial`;
    fs.mkdirSync(path.dirname(runtime),{recursive:true});fs.cpSync(runtimeSource,staging,{recursive:true,errorOnExist:true});
    fs.writeFileSync(path.join(staging,'complete.json'),JSON.stringify(identity),{flag:'wx'});
    try{fs.renameSync(staging,runtime);}catch(error){if(!fs.existsSync(marker))throw error;}
  }
  if(JSON.stringify(JSON.parse(fs.readFileSync(marker,'utf8')))!==JSON.stringify(identity)||digest(path.join(runtime,'electron.exe'))!==identity.sha256)throw Error('Electron runtime cache integrity check failed');
  const target = path.join(storageRoot, `run-${Date.now()}-${randomUUID().slice(0,8)}`);
  const application = path.join(target,'app');
  fs.mkdirSync(target,{recursive:true});
  for (const file of ['src','dist','package.json']) fs.cpSync(path.join(projectRoot,file),path.join(application,file),{recursive:true,errorOnExist:true});
  return { executablePath: path.join(runtime,'electron.exe'), application, target };
}
module.exports = { prepare, root };
