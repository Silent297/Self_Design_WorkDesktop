const { spawn } = require('node:child_process');
const { prepare } = require('./runtime.cjs');
const { executablePath, application, target } = prepare();
const env = {...process.env}; delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(executablePath,[application],{detached:true,stdio:'ignore',windowsHide:true,env});
child.on('error',error => { console.error(error); process.exitCode=1; });
child.unref(); console.log(`Started workspace from ${target}`);
