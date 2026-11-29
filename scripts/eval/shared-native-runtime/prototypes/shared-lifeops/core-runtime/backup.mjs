import {validateTaskMoveForms} from './task-move-form.mjs';
import {validateTaskDeleteForms} from './task-delete-form.mjs';
import {mkdir,readdir,lstat,realpath,rename,rm,open,readFile,link,unlink} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {CORE_MARKER} from '../core-markers.mjs';
import {FictionalSharedStore,readableSnapshot} from '../store.mjs';
import {historyDigest,serviceHistory} from '../history.mjs';
import {validateMorningState} from '../morning.mjs';
import {validateEveningState} from '../evening.mjs';
import {validateReferenceState} from '../source-reference.mjs';
import {projectCoreTasks,projectCoreMemories} from './projection.mjs';
import {loadFictionalCore} from './host.mjs';
import {openFictionalFileVault} from './file-vault.mjs';
import {createFictionalCoreBackend} from './shared-backend.mjs';
import {validateAgentConfirmations} from './agent-confirmations.mjs';
import {validateFormConversations} from './task-form-context.mjs';
import {validateCoreSourceReads} from './source-read-proof.mjs';
import {validateCreationBatchReceipts} from './create-batch.mjs';
import {validateMixedTaskReceipts} from './mixed-task-batch.mjs';
import {validateReminderFormReceipts} from './reminder-forms.mjs';
import {validateReminderCompletionReceipts} from './reminder-completion.mjs';
import {validateCompletionReceipts} from './completion-receipts.mjs';
import {validateSharedProtocolState} from '../protocol-integrity.mjs';
import {turnMailboxFromFiles} from './turn-storage.mjs';
import {validateTaskPlanReceipts} from './task-plan.mjs';
import {LOCAL_HTTP_MODEL} from './local-http-provider.mjs';
import {validateActivityReceipts,validateActivityFacts} from './activities.mjs';
import {validateManualTaskReceipts} from './manual-task-actions.mjs';
import {validateIdeaTaskReceipts} from './idea-task-actions.mjs';
import {validateHabitLifecycle} from './habit-lifecycle.mjs';
import {validateExplicitUndo} from './explicit-undo.mjs';

export const CORE_BACKUP_FORMAT='lifeops-fictional-core-service-backup-v1';
const check=(v,m)=>{if(!v)throw Error(m);};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const pathAllowed=path=>typeof path==='string'&&path.length>0&&!path.startsWith('/')&&!path.includes('\\')&&!/[\p{Cc}\p{Cf}]/u.test(path)
  &&!path.split('/').some(part=>!part||part.startsWith('.'))&&!/^[A-Za-z]:/u.test(path);
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);

export function verifyCoreFictionalBackup(backup,core){
  check(object(backup)&&backup.format===CORE_BACKUP_FORMAT&&backup.fixtureOnly===true&&typeof backup.stateJson==='string','不支持的同核虚构备份');
  check(Buffer.byteLength(JSON.stringify(backup))<=32_000_000,'同核备份超过大小限制');
  const {payloadSha256,...payload}=backup;check(historyDigest(payload)===payloadSha256,'同核备份整体校验失败');
  check(Number.isFinite(Date.parse(backup.createdAt))&&sha(backup.stateJson)===backup.stateSha256,'同核备份状态校验失败');
  const state=JSON.parse(backup.stateJson);check(state.fixtureOnly===true&&state.coreProtocolVersion===1&&state.executionEngine?.kind==='lifeops-core','缺少同核协议');
  validateSharedProtocolState(state);
  check(backup.revision===state.revision&&historyDigest(backup.lineage)===backup.lineageSha256,'同核备份历史校验失败');serviceHistory(backup.lineage,state);
  for(const key of ['captures','conversations','tasks','confirmations'])check(Array.isArray(state[key])&&new Set(state[key].map(row=>row.id)).size===state[key].length,'同核备份记录编号缺失或重复');
  check(state.conversations.length===state.captures.length&&state.captures.every(row=>state.conversations.some(thread=>thread.id===row.conversationId&&thread.messages?.[0]?.content===row.content)),'灵感与会话原话不一致');
  validateMorningState(state);validateEveningState(state,core);validateReminderCompletionReceipts(state);validateReferenceState(state);
  const vault=backup.coreVault;check(object(vault)&&vault.format===1&&Array.isArray(vault.files)&&vault.files.length<=10000,'核心文件清单缺失');
  check(new Set(vault.files.map(row=>row.path)).size===vault.files.length,'核心文件路径重复');
  const files=new Map();let total=0;
  for(const row of vault.files){
    check(object(row)&&Object.keys(row).every(key=>['path','base64','sha256'].includes(key))&&pathAllowed(row.path)&&typeof row.base64==='string','核心文件路径或内容无效');
    const bytes=Buffer.from(row.base64,'base64');total+=bytes.length;check(total<=24_000_000&&bytes.toString('base64')===row.base64&&sha(bytes)===row.sha256,'核心文件字节校验失败');files.set(row.path,bytes);
  }
  const store=new core.LifeOpsStore({vault:{}},structuredClone(core.DEFAULT_SETTINGS)),ledger=new core.OperationLedger(store);
  check(vault.taskDbPath===store.taskDbPath()&&vault.ledgerPath===ledger.filePath,'核心事实路径不匹配');
  check(files.has(vault.taskDbPath)&&files.has('Runtime/shared-protocol-pending.json'),'核心任务或提交信箱缺失');
  const pending=JSON.parse(files.get('Runtime/shared-protocol-pending.json').toString('utf8'));check(pending.fixtureOnly===true&&pending.version===1&&pending.pending===null,'备份包含未核对核心提交，拒绝恢复');
  const tasks=JSON.parse(files.get(vault.taskDbPath).toString('utf8'));check(Array.isArray(tasks.tasks)&&new Set(tasks.tasks.map(row=>row.id)).size===tasks.tasks.length,'核心任务清单无效');
  const mailbox=turnMailboxFromFiles(files);
  validateAgentConfirmations(state,mailbox,core);
  validateCoreSourceReads(state,mailbox,core.DEFAULT_SETTINGS);
  check(core.taskFormUtilities&&state.executionEngine.taskFormUtilitiesSha256===core.taskFormUtilitiesSha256,'恢复需要同版原任务表单规则，未替换任何资料');
  if(state.executionEngine.model===LOCAL_HTTP_MODEL)check(core.localProviderUtilities&&state.executionEngine.localHttpProvider?.utilitiesSha256===core.localProviderUtilitiesSha256,'恢复需要同版已验证的本机HTTP模型接线');
  if(state.executionEngine.serverHttpsProvider)check(core.localProviderUtilities?.withServerProviderContext&&core.localProviderUtilities.SERVER_HTTPS_PROVIDER_API_VERSION===1&&state.executionEngine.serverHttpsProvider.utilitiesSha256===core.localProviderUtilitiesSha256&&/^[a-f0-9]{64}$/u.test(state.executionEngine.serverHttpsProvider.configurationSha256??''),'Restore requires the verified server HTTPS model port');
  const projected=structuredClone(state);projectCoreTasks(projected,tasks.tasks,core.recordRevision,core.taskFormUtilities);
  check(historyDigest(projected.tasks)===historyDigest(state.tasks)&&historyDigest(projected.coreTaskVersions)===historyDigest(state.coreTaskVersions),'展示任务与备份核心事实不一致');
  const memoryFile=files.get(store.personalMemoryPath()),memory=memoryFile?JSON.parse(memoryFile.toString('utf8')):{records:[]};
  check(Array.isArray(memory.records)&&new Set(memory.records.map(row=>row.id)).size===memory.records.length,'核心记忆清单无效');
  projectCoreMemories(projected,memory.records,core.recordRevision);
  check(historyDigest(projected.memories)===historyDigest(state.memories)&&historyDigest(projected.coreMemoryVersions)===historyDigest(state.coreMemoryVersions),'展示记忆与备份核心事实不一致');
  check(core.OPERATION_PROOFS_API_VERSION===1&&typeof core.verifyLedgerProofHistory==='function','备份需要原始持久操作证据读取器');
  const ledgerData=core.verifyLedgerProofHistory(files.has(vault.ledgerPath)?JSON.parse(files.get(vault.ledgerPath).toString('utf8')):{version:1,records:[]},vault.ledgerPath,path=>files.has(path)?JSON.parse(files.get(path).toString('utf8')):null,[...files.keys()]);
  const writes=Object.values(state.operations).map(row=>row.receipt).filter(row=>row.coreOperationId);
  if(writes.length){check(files.has(vault.ledgerPath),'核心操作账本缺失');check(Array.isArray(ledgerData.records),'核心操作账本无效');
    for(const receipt of writes)check(ledgerData.records.some(row=>row.operationId===receipt.coreOperationId&&['verified','reverted'].includes(row.status)&&row.result?.success),'已确认核心操作缺少真实账本回执');}
  validateReminderFormReceipts(state,ledgerData,vault.taskDbPath,core);
  validateFormConversations(state,ledgerData);
  validateActivityReceipts(state,ledgerData,core,store);
  validateManualTaskReceipts(state,ledgerData,vault.taskDbPath,core);
  validateIdeaTaskReceipts(state,ledgerData,core,store);
  validateHabitLifecycle(state,ledgerData,core,store);
  validateTaskDeleteForms(state,ledgerData,core,store);validateTaskMoveForms(state,ledgerData,core,store);
  validateExplicitUndo(state,ledgerData,core,store);
  validateActivityFacts(state,files,core,store);
  validateCreationBatchReceipts(state,ledgerData,vault.taskDbPath);
  validateMixedTaskReceipts(state,ledgerData,vault.taskDbPath,core);
  validateCompletionReceipts(state,ledgerData,vault.taskDbPath,core,tasks.tasks);
  validateTaskPlanReceipts(state,ledgerData,files,core);
  return {state,files};
}

export async function makeCoreFictionalBackup(store){
  check(store instanceof FictionalSharedStore&&store.backend?.host,'只能备份已打开的同核虚构服务');
  return store.withSnapshot(async state=>{
    const host=store.backend.host,files=(await host.files.snapshotFiles()).map(({path,bytes})=>({path,base64:bytes.toString('base64'),sha256:sha(bytes)})),stateJson=JSON.stringify(state,null,2)+'\n';
    const payload={format:CORE_BACKUP_FORMAT,fixtureOnly:true,createdAt:new Date().toISOString(),revision:state.revision,stateJson,stateSha256:sha(stateJson),
      lineage:store.lineage,lineageSha256:historyDigest(store.lineage),coreVault:{format:1,taskDbPath:host.store.taskDbPath(),ledgerPath:new host.core.OperationLedger(host.store).filePath,files}};
    const backup={...payload,payloadSha256:historyDigest(payload)};verifyCoreFictionalBackup(backup,host.core);return backup;
  });
}
async function durable(path,bytes){const handle=await open(path,'wx',0o600);try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}}
async function syncDirectory(path){const handle=await open(path,'r');try{await handle.sync();}finally{await handle.close();}}

/** Publish an independently verified, private backup without replacing any destination. */
export async function writeCoreFictionalBackup(destination,backup,{bundleDirectory}={}){
  backup=structuredClone(backup);
  const {core,manifest}=await loadFictionalCore(bundleDirectory),{state}=verifyCoreFictionalBackup(backup,core);
  check(state.executionEngine.bundleSha256===manifest.sha256&&state.executionEngine.sourceCommit===manifest.coreCommit,'备份需要对应的同版核心构建');
  destination=resolve(destination);check(await realpath(dirname(destination))===dirname(destination),'备份目标的父目录不能是符号链接');
  const temporary=join(dirname(destination),'.lifeops-backup-'+randomUUID());
  try{await durable(temporary,JSON.stringify(backup,null,2)+'\n');await link(temporary,destination);await syncDirectory(dirname(destination));}
  finally{await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
  const info=await lstat(destination);check(info.isFile()&&!info.isSymbolicLink(),'备份落盘目标不是独立文件');
  const saved=JSON.parse(await readFile(destination,'utf8'));verifyCoreFictionalBackup(saved,core);
  check(saved.payloadSha256===backup.payloadSha256,'备份落盘读回不一致');
  return {fixtureOnly:true,path:destination,revision:saved.revision,stateSha256:saved.stateSha256,verified:true};
}

/** Restore both the protocol generation and its authoritative core before publishing the directory. */
export async function restoreCoreFictionalBackup(destination,backup,{bundleDirectory,localHttpProvider,serverProvider}={}){
  const {core,manifest}=await loadFictionalCore(bundleDirectory),{state,files}=verifyCoreFictionalBackup(backup,core);
  check(state.executionEngine.bundleSha256===manifest.sha256&&state.executionEngine.sourceCommit===manifest.coreCommit,'恢复需要备份对应的同版核心构建');
  const backend=await createFictionalCoreBackend({bundleDirectory,localHttpProvider,serverProvider});
  check(historyDigest(state.executionEngine)===historyDigest(backend.initialState().executionEngine),'恢复需要对应的模型模式和显式本机虚构配置，未替换任何资料');
  destination=resolve(destination);check(await realpath(dirname(destination))===dirname(destination),'恢复目标父目录不能是符号链接');
  try{const stat=await lstat(destination);check(stat.isDirectory()&&!stat.isSymbolicLink()&&(await readdir(destination)).length===0,'只允许恢复到不存在或空的独立目录');}catch(error){if(error.code!=='ENOENT')throw error;}
  const stage=join(dirname(destination),'.lifeops-core-restore-'+randomUUID());await mkdir(stage,{mode:0o700});let published=false,host;
  try{
    await durable(join(stage,'FICTIONAL_ONLY'),CORE_MARKER);await durable(join(stage,'LINEAGE.json'),JSON.stringify(backup.lineage)+'\n');
    host=await openFictionalFileVault({folder:join(stage,'CoreVault'),core,create:true});
    const folders=new Set();for(const path of files.keys()){const pieces=path.split('/');pieces.pop();let prefix='';for(const piece of pieces){prefix=prefix?prefix+'/'+piece:piece;folders.add(prefix);}}
    for(const path of [...folders].sort((a,b)=>a.split('/').length-b.split('/').length))await host.app.vault.createFolder(path);
    // The canonical core currently writes text only. Preserve every original byte, including future binary data, without a text conversion.
    for(const [path,bytes]of files){const full=join(host.root,path);await durable(full,bytes);}
    await host.close();host=null;
    const generation='generation-'+state.revision+'-'+randomUUID(),folder=join(stage,generation),exports=readableSnapshot(state);await mkdir(folder,{mode:0o700});
    const exportDirectories=new Set([folder]);
    for(const [path,text]of Object.entries(exports.files)){const full=join(folder,path);await mkdir(dirname(full),{recursive:true,mode:0o700});await durable(full,path==='State.json'?backup.stateJson:text);for(let parent=dirname(full);parent.startsWith(folder);parent=dirname(parent)){exportDirectories.add(parent);if(parent===folder)break;}}
    for(const path of [...folders].sort((a,b)=>b.split('/').length-a.split('/').length))await syncDirectory(join(stage,'CoreVault',path));await syncDirectory(join(stage,'CoreVault'));
    for(const directory of [...exportDirectories].sort((a,b)=>b.length-a.length))await syncDirectory(directory);
    await durable(join(stage,'CURRENT'),generation+'\n');await syncDirectory(stage);
    const reopened=await FictionalSharedStore.open(stage,{backend});
    try{check(sha(JSON.stringify(reopened.snapshot(),null,2)+'\n')===backup.stateSha256,'恢复后业务状态不一致');}finally{await reopened.close();}
    await rename(stage,destination);published=true;await syncDirectory(dirname(destination));
    return {fixtureOnly:true,path:destination,revision:state.revision,operations:Object.keys(state.operations).length,files:files.size,stateSha256:backup.stateSha256,verified:true};
  }finally{await host?.close();if(!published)await rm(stage,{recursive:true,force:true});}
}
