import {readFile,readdir,lstat,realpath,mkdir,open,rename,link,unlink,rm} from 'node:fs/promises';
import {join,resolve,dirname,relative,isAbsolute} from 'node:path';import {createHash,randomUUID} from 'node:crypto';
import {FictionalNotesFileClient,validateFileClientState} from './file-client.mjs';import {canonicalNotePath} from './notes.mjs';
const FORMAT='lifeops-fictional-working-backup-v1',LAB='LIFEOPS_FICTIONAL_OBSIDIAN_LAB_V1\n',OUTBOX='LIFEOPS_FICTIONAL_NOTE_OUTBOX_V1\n',prefixes=['共享笔记','共享笔记恢复','共享笔记冲突'],META='.obsidian/plugins/lifeops-shared-fictional-lab/file-sync',LIMIT=32*1024*1024;
const sha=value=>createHash('sha256').update(value).digest('hex');function check(value,message){if(!value)throw Error(message);}
const record=value=>value&&typeof value==='object'&&!Array.isArray(value);
function portablePath(path){check(typeof path==='string'&&prefixes.some(prefix=>path.startsWith(prefix+'/')),'备份路径不在共享工作副本范围');const slash=path.indexOf('/');check(path.slice(slash+1)===canonicalNotePath(path.slice(slash+1)),'备份文件路径无效');return path;}
function secrets(value,depth=0){check(depth<=30,'备份元数据层级过深');if(!value||typeof value!=='object')return;for(const [key,row]of Object.entries(value)){check(!['deviceToken','credentialHash','codeHash','nonceHash','Authorization','authorization','cookie','Cookie'].includes(key),'工作副本备份不能包含设备凭证');secrets(row,depth+1);}}
function portableState(input,vault){
 const state=structuredClone(input);validateFileClientState(state,state.client);check(['mac-a','mac-b'].includes(state.client),'工作副本入口无效');
 check(Array.isArray(state.resolutions??[]),'本机副本恢复清单无效');for(const row of state.resolutions??[])if(row.localBackup){check(!isAbsolute(row.localBackup)||vault,'可移植备份不能保留原机器绝对路径');const path=isAbsolute(row.localBackup)?relative(vault,row.localBackup):row.localBackup;row.localBackup=portablePath(path);}
 check(Object.keys(state).every(key=>['fixtureOnly','client','base','pending','receipts','blocked','issues','waiting','lastRevision','localEvents','blockedLifecycle','lifecycleReviews','recoveries','retired','serviceRealm','resolutions','restoreReview','serviceSpace','serviceHistory','serviceRecoveryReviews','connectionReview'].includes(key)),'工作副本元数据有不支持的字段');secrets(state);return state;
}
async function regular(path){const stat=await lstat(path);check(stat.isFile()&&!stat.isSymbolicLink()&&await realpath(path)===path,'备份资料不能是符号链接或特殊文件');return readFile(path);}
export async function readWorkingFiles(vault){
 vault=resolve(vault);check(await realpath(vault)===vault&&(await regular(join(vault,'FICTIONAL_LAB_ONLY'))).toString('utf8')===LAB,'只允许明确标记的独立虚构库');const files=[];let size=0;
 async function visit(folder,prefix){check(await realpath(folder)===folder,'备份目录不能是符号链接');for(const item of await readdir(folder,{withFileTypes:true})){check(!item.isSymbolicLink(),'工作副本中有符号链接，未读取其目标');const path=prefix+'/'+item.name,full=join(folder,item.name);if(item.isDirectory())await visit(full,path);else if(item.isFile()&&/\.md$/iu.test(item.name)){portablePath(path);const bytes=await regular(full);size+=bytes.length;check(size<=LIMIT&&files.length<10000,'工作副本备份超过首版32MB或文件数限制，原文件保留');files.push({path,sha256:sha(bytes),bytesBase64:bytes.toString('base64')});}else check(item.isFile(),'工作副本中有特殊文件，未读取');}}
 for(const prefix of prefixes){const folder=join(vault,prefix);let stat;try{stat=await lstat(folder);}catch(error){if(error.code!=='ENOENT')throw error;}if(stat){check(stat.isDirectory()&&!stat.isSymbolicLink(),'工作副本目录无效');await visit(folder,prefix);}}
 return files.sort((a,b)=>a.path.localeCompare(b.path,'en'));
}
function validatePayload(payload){
 check(record(payload)&&payload.fixtureOnly===true&&['mac-a','mac-b'].includes(payload.client)&&record(payload.state)&&payload.state.client===payload.client&&Array.isArray(payload.files)&&payload.files.length<=10000,'工作副本备份正文无效');check(Object.keys(payload).every(key=>['fixtureOnly','client','state','files','hasConnectionReview'].includes(key)),'工作副本备份含未知字段');
 check(typeof payload.hasConnectionReview==='boolean'&&payload.hasConnectionReview===(payload.state.connectionReview!==undefined),'备份连接核对状态缺失或不一致');
 const state=portableState(payload.state,null),paths=new Set();let size=0;for(const row of payload.files){check(record(row)&&Object.keys(row).every(key=>['path','sha256','bytesBase64'].includes(key)),'工作副本文件记录无效');const path=portablePath(row.path),key=path.toLowerCase();check(!paths.has(key),'备份文件名称大小写冲突');paths.add(key);check(typeof row.bytesBase64==='string'&&typeof row.sha256==='string'&&/^[a-f0-9]{64}$/u.test(row.sha256),'备份文件校验缺失');const bytes=Buffer.from(row.bytesBase64,'base64');check(bytes.toString('base64')===row.bytesBase64&&sha(bytes)===row.sha256,'备份原文件校验失败');size+=bytes.length;check(size<=LIMIT,'工作副本备份超过首版32MB限制');}
 for(const path of paths){const parts=path.split('/');parts.pop();while(parts.length){check(!paths.has(parts.join('/')),'备份文件与目录冲突');parts.pop();}}
 for(const row of state.resolutions??[])if(row.localBackup)check(!isAbsolute(row.localBackup)&&payload.files.some(file=>file.path===row.localBackup),'备份缺少已记录的本机冲突副本');
 for(const row of state.recoveries)if(row.status==='saved')check(payload.files.some(file=>file.path===row.archive),'备份缺少已保存的恢复原文');
 return payload;
}
/** The live client serializes this call and checks incoming native events around both reads. */
export async function captureWorkingBackup(vault,state){
 const first=await readWorkingFiles(vault),second=await readWorkingFiles(vault);check(JSON.stringify(first)===JSON.stringify(second),'备份期间文件有变化，原稿保留，请保存完成后重试');const payload=validatePayload({fixtureOnly:true,client:state.client,state:portableState(state,vault),files:first,hasConnectionReview:state.connectionReview!==undefined}),bodyJson=JSON.stringify(payload);check(Buffer.byteLength(bodyJson)<=64*1024*1024,'工作副本备份正文过大');return {format:FORMAT,fixtureOnly:true,bodyJson,sha256:sha(bodyJson)};
}
export function verifyWorkingBackup(backup){
 check(record(backup)&&Object.keys(backup).every(key=>['format','fixtureOnly','bodyJson','sha256'].includes(key))&&backup.format===FORMAT&&backup.fixtureOnly===true&&typeof backup.bodyJson==='string','工作副本备份格式不支持');check(Buffer.byteLength(backup.bodyJson)<=64*1024*1024&&sha(backup.bodyJson)===backup.sha256,'工作副本备份正文校验失败');let payload;try{payload=JSON.parse(backup.bodyJson);}catch{throw Error('工作副本备份正文无法读取');}return validatePayload(payload);
}
export async function readWorkingBackupFile(path){path=resolve(path);const stat=await lstat(path);check(stat.size<=128*1024*1024,'工作副本备份文件过大');const bytes=await regular(path);let backup;try{backup=JSON.parse(bytes.toString('utf8'));}catch{throw Error('工作副本备份文件无法读取');}verifyWorkingBackup(backup);return backup;}
async function durable(path,body){const handle=await open(path,'wx',0o600);try{await handle.writeFile(body);await handle.sync();}finally{await handle.close();}}
async function syncDir(path){const handle=await open(path,'r');try{await handle.sync();}finally{await handle.close();}}
async function syncTree(path){for(const item of await readdir(path,{withFileTypes:true})){const full=join(path,item.name);check(!item.isSymbolicLink(),'恢复准备中有符号链接');if(item.isDirectory())await syncTree(full);else{check(item.isFile(),'恢复准备中有特殊文件');const file=await open(full,'r');try{await file.sync();}finally{await file.close();}}}await syncDir(path);}
async function destination(path){path=resolve(path);check(await realpath(dirname(path))===dirname(path),'目标父目录不能是符号链接');return path;}
export async function writeWorkingBackup(path,backup){
 const payload=verifyWorkingBackup(backup);path=await destination(path);const temporary=join(dirname(path),'.lifeops-working-backup-'+randomUUID());try{await durable(temporary,JSON.stringify(backup)+'\n');await link(temporary,path);await syncDir(dirname(path));}finally{await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}const saved=await readWorkingBackupFile(path);check(saved.sha256===backup.sha256,'工作副本备份落盘读回不一致');return {fixtureOnly:true,path,sha256:backup.sha256,files:payload.files.length,pending:payload.state.pending.length,localEvents:payload.state.localEvents.length,verified:true};
}
/** A restored copy always starts held; it never inherits a device credential or a live writer. */
export async function restoreWorkingBackup(path,backup,{prepare}={}){
 const payload=verifyWorkingBackup(backup);path=await destination(path);let target;try{target=await lstat(path);}catch(error){if(error.code!=='ENOENT')throw error;}check(!target||target.isDirectory()&&!target.isSymbolicLink()&&(await readdir(path)).length===0,'恢复只允许不存在或空的独立目录');
 const stage=join(dirname(path),'.lifeops-working-restore-'+randomUUID());await mkdir(stage,{mode:0o700});let published=false;try{
  if(prepare)await prepare(stage,payload.client);else await durable(join(stage,'FICTIONAL_LAB_ONLY'),LAB);
  check((await regular(join(stage,'FICTIONAL_LAB_ONLY'))).toString('utf8')===LAB,'恢复准备没有全虚构库标记');
  for(const file of payload.files){const full=join(stage,file.path);await mkdir(dirname(full),{recursive:true,mode:0o700});await durable(full,Buffer.from(file.bytesBase64,'base64'));}
  const state=structuredClone(payload.state);for(const row of state.resolutions??[])if(row.localBackup)row.localBackup=join(path,row.localBackup);state.restoreReview={status:'pending',backupSha256:backup.sha256,restoredAt:new Date().toISOString()};
  const metadata=join(stage,META);await mkdir(metadata,{recursive:true,mode:0o700});await durable(join(metadata,'FICTIONAL_ONLY'),OUTBOX);await durable(join(metadata,'State.json'),JSON.stringify(state,null,2)+'\n');
  const checkClient=await FictionalNotesFileClient.open({vault:stage,client:payload.client,transport:{snapshot(){throw Error('恢复核对不联网');},send(){throw Error('恢复核对不上传');}},processLocal:async()=>false});try{check(JSON.stringify(checkClient.snapshot())===JSON.stringify(state),'恢复队列重开不一致');}finally{await checkClient.close();}
  check(JSON.stringify(await readWorkingFiles(stage))===JSON.stringify(payload.files),'恢复原文件字节不一致');await syncTree(stage);await rename(stage,path);published=true;await syncDir(dirname(path));return {fixtureOnly:true,path,client:payload.client,sha256:backup.sha256,files:payload.files.length,pending:state.pending.length,localEvents:state.localEvents.length,heldForReview:true,verified:true};
 }finally{if(!published)await rm(stage,{recursive:true,force:true});}
}
