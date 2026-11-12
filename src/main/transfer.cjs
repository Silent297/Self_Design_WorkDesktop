const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const {object,check,fail,uuid}=require('./time/rules.cjs');
const {inspect}=require('./migration/format.cjs');
const MAX_SOURCE=8*1024*1024;
const good=result=>{if(!result.ok){const error=new Error(result.error.message);Object.assign(error,result.error);throw error;}return result.data;};
const digest=async filename=>{const hash=createHash('sha256');for await(const bytes of fs.createReadStream(filename))hash.update(bytes);return hash.digest('hex');};
function createTransfer({getTime,dialog,parent,privateDirectory}) {
  const sources=new Map(),protectedSources=new Set(),directory=path.resolve(privateDirectory),backupDirectory=path.join(directory,'migration-backups');let busy=false;
  const canonical=filename=>path.resolve(filename).toLowerCase();
  const binding=value=>({id:value.id,revision:value.revision,contentHash:value.contentHash});
  function backupRecord(batch) {
    const filename=path.join(backupDirectory,`${uuid(batch.id)}.json`);
    if(!fs.existsSync(filename))return null;
    const record=JSON.parse(fs.readFileSync(filename,'utf8'));
    check(record.id===batch.id&&record.revision===batch.revision&&record.contentHash===batch.contentHash,'Backup binding changed');
    check(typeof record.file==='string'&&new RegExp(`^${batch.id}-[0-9a-f-]{36}\\.sqlite$`).test(record.file),'Invalid backup record');
    check(typeof record.sha256==='string'&&/^[0-9a-f]{64}$/.test(record.sha256),'Invalid backup hash');
    return {...record,path:path.join(backupDirectory,record.file)};
  }
  async function ensureBackup(batch) {
    const prior=backupRecord(batch);
    if(prior){check(await digest(prior.path)===prior.sha256,'Independent backup changed; refusing import');return prior;}
    fs.mkdirSync(backupDirectory,{recursive:true});
    const file=`${batch.id}-${randomUUID()}.sqlite`,filename=path.join(backupDirectory,file);
    good(await getTime().backupTo(filename));
    const record={...binding(batch),file,sha256:await digest(filename),createdAt:new Date().toISOString()};
    const fd=fs.openSync(path.join(backupDirectory,`${batch.id}.json`),'wx');
    try {fs.writeFileSync(fd,JSON.stringify(record,null,2));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    return {...record,path:filename};
  }
  const methods={
    async pick(input) {
      object(input,[]);
      const selected=await dialog.showOpenDialog(parent,{title:'选择时间管理 JSON',properties:['openFile'],filters:[{name:'JSON',extensions:['json']}]});
      if(selected.canceled||!selected.filePaths?.length)return {canceled:true};
      const filename=path.resolve(selected.filePaths[0]),fd=fs.openSync(filename,'r');let sourceText;
      try {const stat=fs.fstatSync(fd);check(stat.isFile()&&stat.size<=MAX_SOURCE,'请选择不超过 8 MiB 的 JSON 文件');const bytes=Buffer.alloc(MAX_SOURCE+1);let size=0,read;while(size<bytes.length&&(read=fs.readSync(fd,bytes,size,bytes.length-size,null)))size+=read;check(size<=MAX_SOURCE,'JSON 文件超过 8 MiB');sourceText=bytes.subarray(0,size).toString('utf8');}finally{fs.closeSync(fd);}
      const parsed=inspect(sourceText),token=randomUUID();sources.clear();sources.set(token,{sourceText,sourceName:path.basename(filename)});protectedSources.add(canonical(fs.realpathSync(filename)));
      return {canceled:false,token,sourceName:path.basename(filename),report:parsed.report,sourceHash:parsed.sourceHash,sourceBytes:parsed.sourceBytes};
    },
    release(input){object(input,['token']);uuid(input.token);sources.delete(input.token);return {released:true};},
    preview(input){
      object(input,['token','mode','sourceSemesterId','allowDuplicate']);uuid(input.token);const source=sources.get(input.token);if(!source)fail('NOT_FOUND','来源已失效，请重新选择文件');
      return good(getTime().migration.preview({...source,mode:input.mode,...(input.sourceSemesterId?{sourceSemesterId:input.sourceSemesterId}:{}),allowDuplicate:input.allowDuplicate??false}));
    },
    list(input){object(input,[]);return good(getTime().migration.list({}));},
    get(input){object(input,['id']);const batch=good(getTime().migration.get(input));return {...batch,backup:backupRecord(batch)};},
    async apply(input){
      object(input,['id','revision','contentHash','idempotencyKey']);const time=getTime(),batch=good(time.migration.get({id:input.id}));
      if(batch.status==='applied'||batch.status==='undone')return {result:good(time.migration.execute(input)),status:batch.status,backup:backupRecord(batch)};
      good(time.migration.approve(binding(input)));
      const backup=await ensureBackup(batch),result=good(time.migration.execute(input));
      return {result,status:'applied',backup};
    },
    undo(input){object(input,['id']);return good(getTime().migration.undo(input));},
    async export(input){
      object(input,['semesterIds']);const exported=good(getTime().migration.export(input));
      const selected=await dialog.showSaveDialog(parent,{title:'导出时间管理 JSON',defaultPath:'time-workbench.json',filters:[{name:'JSON',extensions:['json']}],properties:['showOverwriteConfirmation']});
      if(selected.canceled||!selected.filePath)return {canceled:true};
      const filename=path.resolve(selected.filePath),folder=fs.realpathSync(path.dirname(filename)),target=path.join(folder,path.basename(filename));
      check(path.extname(target).toLowerCase()==='.json','导出文件需使用 .json 扩展名');
      const resolved=canonical(fs.existsSync(target)?fs.realpathSync(target):target),privateRoot=canonical(fs.realpathSync(directory));
      check(resolved!==privateRoot&&!resolved.startsWith(privateRoot+path.sep),'不能覆盖工作台内部数据或备份');
      check(!protectedSources.has(resolved),'不能覆盖本次已选择的导入来源文件');
      const existing=fs.existsSync(target)?fs.lstatSync(target):null;
      check(!existing||existing.isFile()&&!existing.isSymbolicLink(),'导出目标必须是普通文件');
      const priorHash=existing?await digest(target):null,temporary=path.join(folder,`.${path.basename(target)}.${randomUUID()}.tmp`);let backupPath=null;
      try {
        const fd=fs.openSync(temporary,'wx');try{fs.writeFileSync(fd,exported.text,'utf8');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
        if(existing){check(await digest(target)===priorHash,'导出目标已变化，请重新选择');backupPath=`${target}.before-export-${randomUUID()}.bak`;fs.copyFileSync(target,backupPath,fs.constants.COPYFILE_EXCL);check(await digest(backupPath)===priorHash&&await digest(target)===priorHash,'导出目标已变化，请重新选择');}
        else check(!fs.existsSync(target),'导出目标已出现，请重新选择');
        fs.renameSync(temporary,target);
        return {canceled:false,path:target,backupPath,contentHash:exported.contentHash,semesterCount:Object.keys(exported.data.semesters).length};
      }finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
    },
  };
  return {async call(method,input){
    try {
      check(typeof method==='string'&&Object.hasOwn(methods,method),'Unsupported transfer method');
      check(Buffer.byteLength(JSON.stringify(input)??'')<=16384,'Transfer payload too large');
      if(busy)fail('CONFLICT','文件操作尚未结束，请稍后重试');busy=true;
      try{return {ok:true,data:await methods[method](input)};}finally{busy=false;}
    }catch(error){return {ok:false,error:{code:error.code&&typeof error.code==='string'?error.code:'FILE_ERROR',message:error.code&&['VALIDATION_ERROR','STALE_VERSION','CONFLICT','NOT_FOUND','INTERNAL'].includes(error.code)?error.message:'文件操作失败，请检查文件、权限和目标位置。'}};}
  },dispose(){sources.clear();protectedSources.clear();}};
}
module.exports={createTransfer};
