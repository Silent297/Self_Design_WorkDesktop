const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { runtimePackagePaths } = require('../p2/runtime-packages.cjs');
const root = path.resolve(__dirname,'../..');
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function publishRuntime(staging,runtime,marker){
  for(let attempt=0;;attempt++){
    try{fs.renameSync(staging,runtime);return;}
    catch(error){
      if(fs.existsSync(marker))return; // A competing publisher is validated by prepare below.
      if(!['EPERM','EBUSY'].includes(error.code)||attempt===4)throw error;
      // Windows can briefly hold freshly copied files. Preserve the staging tree on failure.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25*2**attempt);
    }
  }
}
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
    publishRuntime(staging,runtime,marker);
  }
  if(JSON.stringify(JSON.parse(fs.readFileSync(marker,'utf8')))!==JSON.stringify(identity)||digest(path.join(runtime,'electron.exe'))!==identity.sha256)throw Error('Electron runtime cache integrity check failed');
  const target = path.join(storageRoot, `run-${Date.now()}-${randomUUID().slice(0,8)}`);
  const application = path.join(target,'app');
  fs.mkdirSync(target,{recursive:true});
  for (const file of ['src','dist','package.json']) fs.cpSync(path.join(projectRoot,file),path.join(application,file),{recursive:true,errorOnExist:true});
  for (const relative of runtimePackagePaths(projectRoot)) {
    const source = path.join(projectRoot, relative);
    const destination = path.join(application, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.cpSync(source, destination, { recursive: true, errorOnExist: true,
      filter: item => item === source || path.basename(item) !== 'node_modules' });
  }
  return { executablePath: path.join(runtime,'electron.exe'), application, target };
}
// Layout presets live in the top-bar menu; open the menu, then pick one.
async function choosePreset(page, id) {
  await page.locator('details[data-menu="layout"] > summary').click();
  await page.locator(`details[data-menu="layout"] [data-action="preset"][data-id="${id}"]`).click();
}
module.exports = { prepare, root, publishRuntime, choosePreset };
