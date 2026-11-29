import {lstat,realpath} from 'node:fs/promises';
import {join,dirname,resolve,basename} from 'node:path';
import {boundedFile,check,runAge} from './age-process.mjs';
import {createFictionalEncryptedBackupScheduler} from './scheduler.mjs';
import {FictionalFeishuQueue} from '../feishu-fictional/queue.mjs';
import {fictionalCoreExecutor} from '../feishu-fictional/ingress.mjs';
import {CORE_MARKERS} from '../core-markers.mjs';
import {LAB_MARKER} from '../obsidian-lab/mirror.mjs';
import {createFictionalRcloneReplica} from './rclone-local.mjs';
import {createGoogleDriveReplica} from '../backup-drive/google.mjs';
import {createFictionalDriveReplica} from '../backup-drive/transport.mjs';
import {openFictionalCipherReplica} from './cipher-replica.mjs';
import {stageRetainedFictionalEncryptedArchives} from './retention.mjs';

function validate(input){
 check(input&&typeof input==='object'&&Object.keys(input).every(key=>['enabled','recipient','ageTool','replica'].includes(key))&&input.enabled===true,'请明确启用虚构公钥备份；不接受私钥或上传设置');
 check(/^age1[0-9a-z]{58}$/u.test(input.recipient??''),'请提供一把age公钥');
 const tool=input.ageTool;check(tool&&Object.keys(tool).length===3&&Object.keys(tool).every(key=>['path','version','sha256'].includes(key)),'加密工具只接受固定路径、版本和摘要');
 if(input.replica!==undefined){const r=input.replica,local=r&&Object.keys(r).length===3&&Object.keys(r).every(k=>['enabled','root','tool'].includes(k))&&r.enabled===true&&typeof r.root==='string'&&r.root.startsWith('/')&&r.tool&&Object.keys(r.tool).length===3&&Object.keys(r.tool).every(k=>['path','version','sha256'].includes(k)),drive=r&&Object.keys(r).length===3&&Object.keys(r).every(k=>['enabled','provider','settingsPath'].includes(k))&&r.enabled===true&&['google-drive-fictional','google-drive-external-fictional-data'].includes(r.provider)&&typeof r.settingsPath==='string'&&r.settingsPath.startsWith('/');check(local||drive,'密文副本只接受固定本地工具或独立Drive协议夹具配置，不接受云凭证或内嵌密钥');}
 return structuredClone(input);
}

/** Return only public backup configuration, never the device token or a JSON error snippet. */
export async function loadFictionalBackupSettings(path){
 path=resolve(path);const plugin=dirname(path);
 check(basename(path)==='data.json'&&plugin.endsWith('/.obsidian/plugins/lifeops-shared-fictional-lab'),'备份配置只从全虚构实验库插件设置读取');
 check(await realpath(plugin)===plugin,'备份设置路径不能是符号链接');
 const vault=resolve(plugin,'../../..');check((await boundedFile(join(vault,'FICTIONAL_LAB_ONLY'),128)).toString()===LAB_MARKER,'备份配置缺少全虚构实验库标记');
 const stat=await lstat(path);check(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&(stat.mode&0o077)===0,'备份设置文件需仅本人可读写');
 let value;try{value=JSON.parse((await boundedFile(path,140000)).toString());}catch{throw Error('本机备份设置JSON无效');}
 return validate(value.encryptedBackups);
}

/** Explicit optional startup wiring. A transport reuses the same queue instance. */
export async function startFictionalBackupRuntime(service,input,{now=()=>new Date(),pollMs=60000,queue:providedQueue}={}){
 const config=validate(input),folder=service?.store?.folder;
 check(typeof folder==='string'&&await realpath(folder)===folder&&CORE_MARKERS.includes((await boundedFile(join(folder,'FICTIONAL_ONLY'),128)).toString()),'定时备份只接入已打开的全虚构核心服务');
 // Reject a changed executable before initializing any queue storage.
 await runAge(config.ageTool,['--version']);
 const root=join(dirname(folder),'EncryptedBackups'),queueFolder=join(dirname(folder),'Queue');let queue=providedQueue,scheduler,replica,replicaTransport,owned=false;
 try{
  if(config.replica){
   const transport=config.replica.provider==='google-drive-external-fictional-data'?await createGoogleDriveReplica({settingsPath:config.replica.settingsPath,now}):config.replica.provider==='google-drive-fictional'?await createFictionalDriveReplica({settingsPath:config.replica.settingsPath,now}):await createFictionalRcloneReplica({root:config.replica.root,tool:config.replica.tool}),spool=join(dirname(folder),'CipherReplica');replicaTransport=transport;let absent=false;try{await lstat(spool);}catch(error){if(error.code==='ENOENT')absent=true;else throw error;}
   replica=await openFictionalCipherReplica({root:spool,create:absent,transport,now,pollMs});
   let archivesExist=true;try{await lstat(root);}catch(error){if(error.code==='ENOENT')archivesExist=false;else throw error;}
   if(archivesExist)await stageRetainedFictionalEncryptedArchives(root,path=>replica.stageArchive(path));
  }
  if(queue)check(queue.folder===queueFolder&&queue.inspect().fixtureOnly===true,'备份必须复用同一服务目录的原持久队列');
  else{
   let absent=false;try{await lstat(queueFolder);}catch(error){if(error.code==='ENOENT')absent=true;else throw error;}
   queue=await FictionalFeishuQueue.open({folder:queueFolder,create:absent,fixtureOnly:true,execute:fictionalCoreExecutor(service),push:async()=>{throw Error('虚构外发通道尚未配置；原回执保留');}});owned=true;
  }
  scheduler=createFictionalEncryptedBackupScheduler(service,queue,{fixtureOnly:true,root,recipient:config.recipient,ageTool:config.ageTool,create:true,now,pollMs,...(replica?{beforePrune:path=>replica.stageArchive(path)}:{})});scheduler.start();replica?.start();
  const replicaView=()=>({...replica.status(),...(replicaTransport.status?{transport:replicaTransport.status()}:{})});
  let closing;
  return{fixtureOnly:true,root,queue,ownsQueue:owned,...(replica?{replicaStatusFile:join(replica.root,'LAST_RESULT.json')}:{}),...(replicaTransport?.status?{replicaTransportStatusFile:join(replicaTransport.root,'LAST_TRANSPORT_STATUS.json')}:{}),status:()=>({...scheduler.status(),...(replica?{replication:replicaView()}: {})}),async tick(){const status=await scheduler.tick();if(replica)await replica.flush();return {...status,...(replica?{replication:replicaView()}: {})};},close(){return closing??=(async()=>{await scheduler.stop();await replica?.close();if(owned)await queue.close();})();}};
 }catch(error){await scheduler?.stop();await replica?.close();if(owned)await queue?.close();throw error;}
}
