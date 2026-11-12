const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname,'../..');
function prepare() {
  const target = path.join(process.env.LOCALAPPDATA, 'Programs', 'SelfDesignWorkDesktopP3', `run-${Date.now()}-${randomUUID().slice(0,8)}`);
  const runtime = path.join(target,'runtime'); const application = path.join(target,'app');
  fs.mkdirSync(target,{recursive:true});
  fs.cpSync(path.join(root,'node_modules/electron/dist'),runtime,{recursive:true,errorOnExist:true});
  for (const file of ['src','dist','package.json']) fs.cpSync(path.join(root,file),path.join(application,file),{recursive:true,errorOnExist:true});
  return { executablePath: path.join(runtime,'electron.exe'), application, target };
}
module.exports = { prepare, root };
