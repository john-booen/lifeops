import {mkdir,readFile,readdir,realpath,lstat,open,rename,unlink} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonicalNotePath,noteDigest,noteStableId,notePaths} from './notes.mjs';
import {validServiceCheckpoint,verifyServiceRecovery} from './recovery-proof.mjs';

const MARKER='LIFEOPS_FICTIONAL_OBSIDIAN_LAB_V1\n',OUTBOX='LIFEOPS_FICTIONAL_NOTE_OUTBOX_V1\n';
const identity=path=>canonicalNotePath(path).toLowerCase();
const lifecycleType=type=>['renameNote','deleteNote'].includes(type);
const pathsOf=row=>[row.path,row.toPath,row.command?.path,row.command?.toPath,row.event?.path,row.event?.toPath,...(row.relatedPaths??[]),...(row.event?.relatedPaths??[])].filter(Boolean);
const touches=(row,key)=>pathsOf(row).some(path=>identity(path)===key);
function requireReviewedConnection(state){if(state.connectionReview?.status==='pending')throw Object.assign(Error('服务连接已更换，请先核对资料历史；原稿与待发保留'),{code:'SERVICE_SCOPE_CHANGED'});}
function check(value,message){if(!value)throw Error(message);}
async function durable(path,body){const file=await open(path,'wx',0o600);try{await file.writeFile(body);await file.sync();}finally{await file.close();}}
async function syncDirectory(path){const file=await open(path,'r');try{await file.sync();}finally{await file.close();}}
async function safeBytes(path){const stat=await lstat(path);check(stat.isFile()&&!stat.isSymbolicLink()&&await realpath(path)===path,'同步元数据不能是符号链接');return readFile(path);}
async function safeRead(path){return (await safeBytes(path)).toString('utf8');}
async function directory(path){
  let stat;try{stat=await lstat(path);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(!stat){const parent=dirname(path);if(parent!==path)await directory(parent);try{await mkdir(path,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}}
  check(await realpath(path)===path,'虚构同步目录不能是符号链接');
}
async function claim(folder){
  const path=join(folder,'WRITER.json'),owner={pid:process.pid,token:randomUUID()};
  try{await durable(path,JSON.stringify(owner));}catch(error){
    if(error.code!=='EEXIST')throw error;const prior=JSON.parse(await safeRead(path));check(Number.isSafeInteger(prior.pid)&&prior.pid>0,'笔记同步锁无效');
    try{process.kill(prior.pid,0);throw Error('此虚构库已有笔记同步进程');}catch(e){if(e.code!=='ESRCH')throw e;}
    await unlink(path);await durable(path,JSON.stringify(owner));
  }
  return async()=>{const current=JSON.parse(await safeRead(path));check(current.token===owner.token,'笔记同步锁已变化');await unlink(path);};
}

/** Validate persisted replay relationships before opening or restoring a working copy. */
export function validateFileClientState(state,client){
  const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
  check(state.fixtureOnly===true&&state.client===client&&Array.isArray(state.pending)&&Array.isArray(state.receipts)&&object(state.base)&&object(state.blocked)&&object(state.issues)&&Number.isSafeInteger(state.lastRevision)&&state.lastRevision>=0,'本机同步状态无效，保留原文件');
  for(const [key,row]of Object.entries(state.base))check(identity(row.path)===key&&Number.isSafeInteger(row.version)&&row.version>=1&&/^[a-f0-9]{64}$/u.test(row.hash),'本机基准版本无效');
  for(const row of [...state.pending,...state.receipts]){const c=row.command;check((c?.type==='putNote'||lifecycleType(c?.type))&&c.client===client&&/^[a-zA-Z0-9-]{1,80}$/u.test(c.id)&&c.path===canonicalNotePath(c.path)&&Number.isSafeInteger(c.expectedVersion)&&c.expectedVersion>=0&&(c.type==='putNote'?typeof c.content==='string'&&row.hash===noteDigest(c.content):c.expectedVersion>=1&&row.hash===c.expectedSha256&&/^[a-f0-9]{64}$/u.test(row.hash)&&row.event?.id===row.eventId&&c.id===row.eventId&&(c.type!=='renameNote'||c.toPath===canonicalNotePath(c.toPath))),'本机待发原话或校验无效');}
  check(new Set([...state.pending,...state.receipts].map(row=>row.command.id)).size===state.pending.length+state.receipts.length,'本机原请求重复出现在待发或回执中');
  for(const row of state.receipts)check(row.receipt?.persisted===true&&row.receipt.operationId===row.command.id&&['saved','conflict'].includes(row.receipt.status)||Number.isSafeInteger(row.adoptedCurrentVersion)&&row.adoptedCurrentVersion>=1,'本机已保存回执或同文核对缺失');
  for(const [key,row]of Object.entries(state.blocked))check(identity(row.path)===key&&state.receipts.some(receipt=>receipt.command.id===row.operationId&&receipt.receipt?.status==='conflict'&&receipt.receipt.conflictId===row.conflictId),'本机冲突缺少原回执');
  if(state.serviceRealm!==undefined)check(typeof state.serviceRealm==='string'&&/^[a-f0-9-]{36}$/u.test(state.serviceRealm),'共享服务身份范围无效');
  if(state.serviceHistory!==undefined)check(typeof state.serviceSpace==='string'&&/^[a-f0-9-]{36}$/u.test(state.serviceSpace)&&validServiceCheckpoint(state.serviceHistory)&&state.serviceHistory.revision===state.lastRevision,'本机服务历史核对不完整');
  if(state.serviceRecoveryReviews!==undefined)check(Array.isArray(state.serviceRecoveryReviews)&&state.serviceRecoveryReviews.every(row=>typeof row.toRealm==='string'&&validServiceCheckpoint(row.sourceHistory)&&validServiceCheckpoint(row.targetHistory)&&/^[a-f0-9]{64}$/u.test(row.proof)&&typeof row.acceptedAt==='string'&&Number.isFinite(Date.parse(row.acceptedAt))),'服务恢复核对记录无效');
  state.localEvents??=[];state.blockedLifecycle??=[];state.lifecycleReviews??=[];check([state.localEvents,state.blockedLifecycle,state.lifecycleReviews].every(Array.isArray),'本机文件操作清单无效');
  check(new Set(state.pending.map(row=>row.command.id)).size===state.pending.length&&new Set(state.localEvents.map(row=>row.id)).size===state.localEvents.length&&new Set(state.blockedLifecycle.map(row=>row.id)).size===state.blockedLifecycle.length&&state.blockedLifecycle.every(row=>row.id===row.event?.id&&!state.localEvents.some(event=>event.id===row.id))&&state.pending.filter(row=>lifecycleType(row.command.type)).every(row=>state.localEvents.some(event=>event.id===row.eventId)),'本机文件操作重复或缺少原事件，保留元数据');
  const events=[...state.localEvents,...state.blockedLifecycle.map(row=>row.event),...state.pending.filter(row=>lifecycleType(row.command.type)).map(row=>row.event)];
  for(const event of events)check(event&&lifecycleType(event.type)&&/^[a-zA-Z0-9-]{1,80}$/u.test(event.id)&&event.path===canonicalNotePath(event.path)&&(event.type!=='renameNote'||event.toPath===canonicalNotePath(event.toPath))&&Array.isArray(event.dependencies)&&event.dependencies.every(id=>/^[a-zA-Z0-9-]{1,80}$/u.test(id))&&pathsOf(event).every(path=>canonicalNotePath(path)===path)&&(!event.base||event.base.path===canonicalNotePath(event.base.path)&&Number.isSafeInteger(event.base.version)&&event.base.version>=1&&/^[a-f0-9]{64}$/u.test(event.base.hash))&&(!event.dependsOnEvent||/^[a-zA-Z0-9-]{1,80}$/u.test(event.dependsOnEvent)),'本机文件操作校验无效');
  const commandIds=new Set([...state.pending.map(row=>row.command.id),...state.receipts.map(row=>row.command?.id)]),eventIds=new Set([...events.map(event=>event.id),...state.receipts.map(row=>row.eventId)]);
  for(const event of events){check(event.dependencies.every(id=>commandIds.has(id))&&(!event.dependsOnEvent||eventIds.has(event.dependsOnEvent)),'文件操作缺少原依赖回执，保留元数据');const seen=new Set([event.id]);let parent=event.dependsOnEvent;while(parent){check(!seen.has(parent),'文件操作依赖循环，保留元数据');seen.add(parent);parent=events.find(row=>row.id===parent)?.dependsOnEvent;}}
  state.recoveries??=[];state.retired??={};check(Array.isArray(state.recoveries)&&object(state.retired),'本机恢复清单无效');
  const recoveryIds=new Set();for(const row of state.recoveries){check(/^[a-f0-9-]+$/u.test(row.id)&&!recoveryIds.has(row.id)&&row.path===canonicalNotePath(row.path)&&row.archive==='共享笔记恢复/'+row.id+'.md'&&row.sharedPath===canonicalNotePath(row.sharedPath)&&Number.isSafeInteger(row.sharedVersion)&&row.sharedVersion>=1&&['prepared','saved','cancelled'].includes(row.status)&&/^[a-f0-9]{64}$/u.test(row.observedHash)&&/^[a-f0-9]{64}$/u.test(row.baseHash),'恢复操作校验无效');recoveryIds.add(row.id);}
  if(state.restoreReview!==undefined){const row=state.restoreReview;check(object(row)&&['pending','accepted'].includes(row.status)&&/^[a-f0-9]{64}$/u.test(row.backupSha256)&&typeof row.restoredAt==='string'&&Number.isFinite(Date.parse(row.restoredAt))&&(row.status!=='accepted'||/^[a-f0-9]{64}$/u.test(row.proof)&&typeof row.acceptedAt==='string'&&Number.isFinite(Date.parse(row.acceptedAt))),'本机备份恢复核对无效');}
  if(state.connectionReview!==undefined){const row=state.connectionReview;check(object(row)&&Object.keys(row).every(key=>['id','status','requestedAt','proof','acceptedAt'].includes(key))&&/^[a-f0-9-]{36}$/u.test(row.id)&&['pending','accepted'].includes(row.status)&&typeof row.requestedAt==='string'&&Number.isFinite(Date.parse(row.requestedAt))&&(row.status==='pending'?row.proof===undefined&&row.acceptedAt===undefined:/^[a-f0-9]{64}$/u.test(row.proof)&&typeof row.acceptedAt==='string'&&Number.isFinite(Date.parse(row.acceptedAt))&&state.serviceRecoveryReviews?.some(review=>review.connectionId===row.id&&review.proof===row.proof&&review.acceptedAt===row.acceptedAt)),'服务换址核对状态无效，原稿保留');}
  return state;
}

/** Independent fictional working copies. processLocal must use Obsidian Vault.process. */
export class FictionalNotesFileClient {
  #state;#release;#cycle;#closed=false;#closing;#tail=Promise.resolve();#retiring=new Set();#incomingEvents=new Map();#eventEpoch=0;
  constructor(config,state,release){Object.assign(this,config);this.#state=state;this.#release=release;}
  static async open({vault,client,transport,processLocal,moveToRecovery}){
    vault=resolve(vault);check(await realpath(vault)===vault,'虚构库不能是符号链接');
    check(await safeRead(join(vault,'FICTIONAL_LAB_ONLY'))===MARKER,'只允许独立全虚构库');
    check(['mac-a','mac-b'].includes(client)&&typeof transport?.snapshot==='function'&&typeof transport?.send==='function'&&typeof processLocal==='function','笔记同步配置无效');
    const editable=join(vault,'共享笔记'),metadata=join(vault,'.obsidian/plugins/lifeops-shared-fictional-lab/file-sync');
    await directory(editable);await directory(metadata);
    const files=await readdir(metadata);
    if(!files.includes('FICTIONAL_ONLY')){check(files.length===0,'同步目录已有未标记资料');await durable(join(metadata,'FICTIONAL_ONLY'),OUTBOX);}
    const marker=await safeRead(join(metadata,'FICTIONAL_ONLY'));check(marker===OUTBOX,'笔记同步标记无效');
    const release=await claim(metadata);
    try{
      let state;try{state=JSON.parse(await safeRead(join(metadata,'State.json')));}catch(error){if(error.code!=='ENOENT')throw error;}
      state??={fixtureOnly:true,client,base:{},pending:[],receipts:[],blocked:{},issues:{},waiting:{},lastRevision:0};
      validateFileClientState(state,client);
      const result=new FictionalNotesFileClient({vault,client,transport,processLocal,moveToRecovery,editable,metadata},state,release);await result.#persist(state);
      return result;
    }catch(error){await release();throw error;}
  }
  get closed(){return this.#closed;}
  isRetiring(path){return this.#retiring.has(identity(path));}
  snapshot(){return structuredClone(this.#state);}
  async #captureWorkingBackup(){
    check(this.#incomingEvents.size===0,'文件操作正在落盘，请完成后再备份');const epoch=this.#eventEpoch,{captureWorkingBackup}=await import('./file-backup.mjs'),backup=await captureWorkingBackup(this.vault,this.#state);check(!this.#closed&&epoch===this.#eventEpoch&&this.#incomingEvents.size===0,'备份期间收到新的文件操作或关闭，原稿保留，请重试');return backup;
  }
  createWorkingBackup(){return this.#serial(()=>this.#captureWorkingBackup());}
  async #inspectWorkingRestore(){
    check(this.#state.restoreReview?.status==='pending','没有等待核对的本机备份恢复');requireReviewedConnection(this.#state);await this.#scan();const remote=await this.#readRemote(),backup=await this.#captureWorkingBackup();
    const proof=noteDigest(JSON.stringify({backup:backup.sha256,remote}));return {proof,backupSha256:this.#state.restoreReview.backupSha256,revision:remote.revision,serviceRealm:remote.serviceRealm??null,pending:structuredClone(this.#state.pending),localEvents:structuredClone(this.#state.localEvents),blocked:this.#state.blockedLifecycle.length+Object.keys(this.#state.blocked).length};
  }
  inspectWorkingRestore(){return this.#serial(()=>this.#inspectWorkingRestore());}
  resumeWorkingRestore(shown){shown=structuredClone(shown);return this.#serial(async()=>{
    const current=await this.#inspectWorkingRestore();check(current.proof===shown?.proof&&current.backupSha256===shown.backupSha256,'核对后本机或共享记录有变化，请重新核对恢复');const next=structuredClone(this.#state);next.restoreReview={...next.restoreReview,status:'accepted',proof:current.proof,acceptedAt:new Date().toISOString()};await this.#persist(next);return this.snapshot();
  });}
  async #inspectServiceRecovery(){
    check(typeof this.transport.recovery==='function','当前入口尚未接通服务恢复核对');check(validServiceCheckpoint(this.#state.serviceHistory),'本机没有可核对的服务历史，请保留原稿和队列');await this.#scan();
    const source={serviceSpace:this.#state.serviceSpace,serviceRealm:this.#state.serviceRealm,serviceHistory:structuredClone(this.#state.serviceHistory),lastRevision:this.#state.lastRevision},target=verifyServiceRecovery(source,await this.transport.recovery(source.serviceHistory.revision));
    this.#validateRemote({...target.notes,serviceSpace:target.serviceSpace,serviceHistory:target.serviceHistory,serviceRealm:target.serviceRealm},{recovery:true});const backup=await this.#captureWorkingBackup(),proof=noteDigest(JSON.stringify({local:backup.sha256,source,target}));
    return {proof,source,target,pending:structuredClone(this.#state.pending),localEvents:structuredClone(this.#state.localEvents),restoredCopy:this.#state.restoreReview?.status==='pending',connectionId:this.#state.connectionReview?.status==='pending'?this.#state.connectionReview.id:null};
  }
  inspectServiceRecovery(){return this.#serial(()=>this.#inspectServiceRecovery());}
  resumeServiceRecovery(shown){shown=structuredClone(shown);return this.#serial(async()=>{
    const current=await this.#inspectServiceRecovery();check(current.proof===shown?.proof,'核对后本机或恢复服务有变化，请重新核对后接续');const next=structuredClone(this.#state),at=new Date().toISOString();next.serviceRealm=current.target.serviceRealm;next.serviceSpace=current.target.serviceSpace;next.serviceHistory=current.target.serviceHistory;next.lastRevision=current.target.revision;next.serviceRecoveryReviews??=[];next.serviceRecoveryReviews.push({fromRealm:current.source.serviceRealm??null,toRealm:current.target.serviceRealm,sourceHistory:current.source.serviceHistory,targetHistory:current.target.serviceHistory,proof:current.proof,acceptedAt:at,...(current.connectionId?{connectionId:current.connectionId}:{})});if(next.connectionReview?.status==='pending')next.connectionReview={...next.connectionReview,status:'accepted',proof:current.proof,acceptedAt:at};if(next.restoreReview?.status==='pending')next.restoreReview={...next.restoreReview,status:'accepted',proof:current.proof,acceptedAt:at};await this.#persist(next);return this.snapshot();
  });}
  checkServiceScope(){return this.#serial(()=>this.#readRemote());}
  changeServiceConnection(action){check(typeof action==='function','服务连接切换无效');return this.#serial(async()=>{const next=structuredClone(this.#state);next.connectionReview={id:randomUUID(),status:'pending',requestedAt:new Date().toISOString()};await this.#persist(next);return action();});}
  #localActivity(key){return [...this.#incomingEvents.values(),...this.#state.localEvents,...this.#state.blockedLifecycle].some(row=>touches(row,key));}
  recordLocalLifecycle(change){
    try{
      check(!this.#closed,'虚构笔记同步已停止');check(lifecycleType(change.type),'文件操作类型无效');
      const path=canonicalNotePath(change.path),toPath=change.type==='renameNote'?canonicalNotePath(change.toPath):undefined,key=identity(path);
      if(this.#retiring.has(key))return Promise.resolve({internal:true});
      const existing=[...this.#incomingEvents.values(),...this.#state.localEvents].find(row=>row.type===change.type&&row.path===path&&row.toPath===toPath);if(existing)return Promise.resolve({queued:true,id:existing.id});
      const dependencies=this.#state.pending.filter(row=>row.command.type==='putNote'&&(identity(row.command.path)===key||row.resolutionSource&&identity(row.resolutionSource)===key)).map(row=>row.command.id);
      const prior=[...this.#state.blockedLifecycle.map(row=>row.event),...this.#state.localEvents,...this.#incomingEvents.values()].findLast(row=>row.type==='renameNote'&&identity(row.toPath)===key);
      const base=structuredClone(this.#state.base[key]??prior?.base);if(!base&&!dependencies.length&&!prior)return Promise.resolve({queued:false,reason:'尚未共享的新文件，按新名称扫描'});
      const event={id:'note-life-'+randomUUID(),type:change.type,path,...(toPath?{toPath}:{}),base,dependencies,...(prior?{dependsOnEvent:prior.id,relatedPaths:[...new Set(pathsOf(prior))]}:{}),at:new Date().toISOString()};
      this.#incomingEvents.set(event.id,event);this.#eventEpoch++;
      // Accepted native events must reach disk even if unload starts before this serial slot.
      const run=this.#tail.then(async()=>{const next=structuredClone(this.#state);next.localEvents.push(event);await this.#persist(next);return {queued:true,id:event.id};});this.#tail=run.catch(()=>{});
      return run.finally(()=>this.#incomingEvents.delete(event.id));
    }catch(error){return Promise.reject(error);}
  }
  recordLocalDirectory({type,path,toPath}){
    const prefix=value=>value?canonicalNotePath(value+'/__prefix__.md').slice(0,-'/__prefix__.md'.length):'';
    try{
      path=prefix(path);if(type==='renameNote')toPath=prefix(toPath);check(lifecycleType(type),'目录操作类型无效');
      const rows=[...Object.values(this.#state.base).map(row=>row.path),...this.#state.pending.filter(row=>row.command.type==='putNote').map(row=>row.command.path),...[...this.#state.localEvents,...this.#incomingEvents.values()].filter(row=>row.type==='renameNote').map(row=>row.toPath)];
      const seen=new Set(),jobs=[];for(const file of rows){const key=identity(file);if(seen.has(key)||path&&!key.startsWith(path.toLowerCase()+'/'))continue;seen.add(key);const suffix=path?file.slice(path.length+1):file;jobs.push(this.recordLocalLifecycle({type,path:file,...(type==='renameNote'?{toPath:(toPath?toPath+'/':'')+suffix}:{})}));}return Promise.all(jobs);
    }catch(error){return Promise.reject(error);}
  }
  async #persist(next){
    const temp=join(this.metadata,'.State-'+randomUUID());
    try{await durable(temp,JSON.stringify(next,null,2)+'\n');await rename(temp,join(this.metadata,'State.json'));await syncDirectory(this.metadata);this.#state=next;}
    finally{await unlink(temp).catch(error=>{if(error.code!=='ENOENT')throw error;});}
  }
  async #files(){
    await directory(this.editable);const result=new Map();
    const visit=async(folder,prefix='')=>{
      check(await realpath(folder)===folder,'共享笔记目录越过虚构范围');
      for(const item of await readdir(folder,{withFileTypes:true})){
        const relative=prefix+item.name,path=join(folder,item.name);check(!item.isSymbolicLink(),'共享笔记中有符号链接，未读取其目标');
        if(item.isDirectory())await visit(path,relative+'/');
        else if(item.isFile()&&/\.md$/iu.test(item.name)){const key=identity(relative);check(!result.has(key),'本机笔记名称发生大小写冲突');result.set(key,{relative,path});}
      }
    };await visit(this.editable);return result;
  }
  async #read(file){check(await realpath(file.path)===file.path,'笔记文件越过虚构范围');return new TextDecoder('utf-8',{fatal:true}).decode(await readFile(file.path));}
  async #scan(){
    const files=await this.#files(),next=structuredClone(this.#state);next.issues={};
    for(const [key,file]of files){
      if(this.#closed)break;
      const content=await this.#read(file),hash=noteDigest(content);
      if(Buffer.byteLength(content,'utf8')>16000){next.issues[key]='原文超过16KB，未截断或上传';continue;}
      if(this.#localActivity(key)||next.blocked[key]||next.recoveries.some(row=>row.status==='prepared'&&identity(row.path)===key)||next.pending.some(row=>touches(row,key)||row.resolutionSource&&identity(row.resolutionSource)===key)||next.base[key]?.hash===hash)continue;
      const command={id:'note-file-'+randomUUID(),client:this.client,type:'putNote',path:canonicalNotePath(file.relative),content,expectedVersion:next.base[key]?.version??0};
      if(Buffer.byteLength(JSON.stringify(command),'utf8')>32768){next.issues[key]='操作编码超过首版限制，原文保留';continue;}
      next.pending.push({command,hash,queuedAt:new Date().toISOString(),attempted:false});
    }
    for(const key of Object.keys(next.base))if(!files.has(key)&&!this.#localActivity(key))next.issues[key]='本机文件已移走或删除，但没有收到文件操作事件；共享原版保留，请核对';
    for(const row of next.blockedLifecycle)next.issues['lifecycle:'+row.id]=row.event.path+'：'+row.error+'；本机文件和原请求保留，请核对';
    for(const row of next.recoveries)if(row.status==='saved'&&row.localChanged)next.issues['recovery:'+row.id]='共享笔记已改名或删除；本机新编辑完整保存在 '+row.archive+'，请核对后接续';
    if(!this.#closed)await this.#persist(next);
  }
  #validateRemote(remote,{recovery=false}={}){
    check(remote?.fixtureOnly===true&&Number.isSafeInteger(remote.revision)&&remote.revision>=this.#state.lastRevision&&Array.isArray(remote.notes),'共享服务版本回退或状态无效，本机原话保留');
    if(!recovery&&this.#state.serviceRealm&&remote.serviceRealm!==this.#state.serviceRealm)throw Object.assign(Error('共享服务已恢复或更换，本机原稿与队列保留，需先核对恢复范围'),{code:'SERVICE_SCOPE_CHANGED'});
    if(this.#state.serviceSpace&&remote.serviceSpace!==this.#state.serviceSpace)throw Object.assign(Error('共享资料空间已更换，本机原稿与队列保留'),{code:'SERVICE_SCOPE_CHANGED'});
    if(remote.serviceHistory!==undefined||this.#state.serviceHistory!==undefined)check(typeof remote.serviceSpace==='string'&&validServiceCheckpoint(remote.serviceHistory)&&remote.serviceHistory.revision===remote.revision,'共享服务历史协议不完整，本机原稿保留');
    check([0,1].includes(remote.noteLifecycleVersion??0)&&Array.isArray(remote.deletedNotes??[]),'不支持的笔记生命周期协议');
    const seen=new Set(),ids=new Set();for(const note of [...remote.notes,...(remote.deletedNotes??[])]){const key=identity(note.path),id=noteStableId(note);check(!seen.has(key)&&!ids.has(id)&&Number.isSafeInteger(note.version)&&note.version>=1&&typeof note.content==='string'&&noteDigest(note.content)===note.sha256&&Array.isArray(notePaths(note))&&notePaths(note).at(-1)===note.path&&notePaths(note).every(path=>canonicalNotePath(path)===path),'共享笔记版本或正文校验失败');seen.add(key);ids.add(id);}return remote;
  }
  #setHistory(next,remote){if(remote.serviceHistory){next.serviceSpace=remote.serviceSpace;next.serviceHistory=structuredClone(remote.serviceHistory);next.lastRevision=remote.revision;}if(remote.serviceRealm)next.serviceRealm=remote.serviceRealm;return next;}
  async #readRemote(){requireReviewedConnection(this.#state);const remote=this.#validateRemote(await this.transport.snapshot());if(remote.serviceHistory&&!this.#closed){const next=this.#setHistory(structuredClone(this.#state),remote);await this.#persist(next);}return remote;}
  async #handshake(remote){
    const next=structuredClone(this.#state);
    for(const note of remote.notes){const key=identity(note.path),entry=next.pending.find(row=>row.command.type==='putNote'&&identity(row.command.path)===key&&!row.attempted&&row.hash===note.sha256);
      if(!entry||entry.resolutionSource&&identity(entry.resolutionSource)!==key)continue;next.pending=next.pending.filter(row=>row.command.id!==entry.command.id);next.base[key]={path:note.path,version:note.version,hash:note.sha256,noteId:noteStableId(note)};next.receipts.push({...entry,adoptedCurrentVersion:note.version,reason:'实际共享正文已相同，未提交重复操作'});
    }
    next.lastRevision=Math.max(next.lastRevision,remote.revision);if(remote.serviceRealm)next.serviceRealm=remote.serviceRealm;if(!this.#closed)await this.#persist(next);
  }
  async #flush(){
    requireReviewedConnection(this.#state);
    check(this.#state.restoreReview?.status!=='pending','本机备份恢复尚未核对，原请求保留，未上传');
    for(const entry of [...this.#state.pending]){
      if(this.#closed)return;
      const attempted=structuredClone(this.#state);attempted.pending=attempted.pending.map(row=>row.command.id===entry.command.id?{...row,attempted:true}:row);await this.#persist(attempted);
      if(this.#closed)return;
      let result;try{result=await this.transport.send(entry.command);}catch(error){
        if(lifecycleType(entry.command.type)&&error.status===409&&!this.#closed){await this.#failLocalEvent(entry.event,error.message,entry);continue;}throw error;
      }if(this.#closed)return;
      const receipt=result?.receipt,remote=result?.state;
      check(receipt?.persisted===true&&receipt.operationId===entry.command.id&&['saved','conflict'].includes(receipt.status)&&remote?.fixtureOnly===true&&Number.isSafeInteger(remote.revision)&&remote.revision>=this.#state.lastRevision,'未收到可核对的实际笔记回执，本机待发保留');
      const next=structuredClone(this.#state),key=identity(entry.command.path);
      if(lifecycleType(entry.command.type)){
        const expectedPath=entry.command.type==='renameNote'?entry.command.toPath:entry.command.path;
        const actual=remote.notes?.find(note=>noteStableId(note)===receipt.noteId);
        check(receipt.status==='saved'&&receipt.noteAction===entry.command.type&&receipt.notePath===expectedPath&&receipt.noteVersion===entry.command.expectedVersion+1&&receipt.sha256===entry.command.expectedSha256&&receipt.originalPreserved===true&&receipt.deleted===(entry.command.type==='deleteNote')&&actual&&(!entry.noteId||entry.noteId===receipt.noteId)&&notePaths(actual).some(path=>identity(path)===key)&&actual.version>=receipt.noteVersion&&(actual.version!==receipt.noteVersion||actual.sha256===receipt.sha256&&!!actual.deletedAt===receipt.deleted),'文件操作尚未收到同一记录的实际回执，原请求保留');
        if(entry.command.type==='renameNote')next.base[identity(receipt.notePath)]={path:receipt.notePath,version:receipt.noteVersion,hash:receipt.sha256,noteId:receipt.noteId};
        this.#validateRemote(remote);next.pending=next.pending.filter(row=>row.command.id!==entry.command.id);next.localEvents=next.localEvents.filter(row=>row.id!==entry.eventId);next.receipts.push({...entry,receipt});next.lastRevision=Math.max(next.lastRevision,remote.revision);this.#setHistory(next,remote);await this.#persist(next);continue;
      }
      if(receipt.status==='saved'){
        check(Number.isSafeInteger(receipt.noteVersion)&&receipt.noteVersion>=1&&receipt.sha256===entry.hash,'保存回执与本机原话不一致');
        check(identity(receipt.notePath)===key,'保存回执名称与冻结请求不同');
        const actual=remote.notes?.find(note=>receipt.noteId?noteStableId(note)===receipt.noteId:notePaths(note).some(path=>identity(path)===key));check(actual&&notePaths(actual).some(path=>identity(path)===key)&&actual.version>=receipt.noteVersion&&(actual.version!==receipt.noteVersion||actual.content===entry.command.content),'实际共享正文尚未核对');
        if(!entry.resolutionSource||identity(entry.resolutionSource)===key)next.base[key]={path:receipt.notePath,version:receipt.noteVersion,hash:entry.hash,noteId:noteStableId(actual)};
      }else{
        check(receipt.originalPreserved===true&&receipt.conflictId==='note-conflict-'+entry.command.id&&remote.noteConflicts?.some(row=>row.id===receipt.conflictId&&row.content===entry.command.content&&row.expectedVersion===entry.command.expectedVersion&&row.client===this.client&&identity(row.requestedPath??row.path)===key&&row.path===receipt.notePath),'竞争原话尚未实际保留');
        next.blocked[key]={path:entry.command.path,operationId:entry.command.id,conflictId:receipt.conflictId};
      }
      this.#validateRemote(remote);next.pending=next.pending.filter(row=>row.command.id!==entry.command.id);next.receipts.push({...entry,receipt});next.lastRevision=Math.max(next.lastRevision,remote.revision);this.#setHistory(next,remote);await this.#persist(next);
    }
  }
  async #failLocalEvent(event,error,entry){
    check(event,'缺少冻结文件操作，保留待发');const next=structuredClone(this.#state);
    if(!next.blockedLifecycle.some(row=>row.id===event.id))next.blockedLifecycle.push({id:event.id,event,...(entry?{command:entry.command,noteId:entry.noteId}:{}),error,at:new Date().toISOString()});
    next.localEvents=next.localEvents.filter(row=>row.id!==event.id);if(entry)next.pending=next.pending.filter(row=>row.command.id!==entry.command.id);await this.#persist(next);
  }
  async #pumpLocalEvents(){
    for(let index=0;index<100&&!this.#closed&&this.#state.localEvents.length;index++){
      const event=this.#state.localEvents[0];if(this.#state.pending.some(row=>row.eventId===event.id)){await this.#flush();continue;}
      let proof=event.base,waiting=false,failed=false;
      for(const id of [...event.dependencies,...(event.dependsOnEvent?[event.dependsOnEvent]:[])]){
        const row=this.#state.receipts.findLast(row=>row.command.id===id||row.eventId===id);
        if(row?.receipt?.status==='saved')proof={path:row.receipt.notePath,version:row.receipt.noteVersion,hash:row.receipt.sha256,noteId:row.receipt.noteId??this.#state.base[identity(row.receipt.notePath)]?.noteId};
        else if(row?.adoptedCurrentVersion)proof={path:row.command.path,version:row.adoptedCurrentVersion,hash:row.hash,noteId:this.#state.base[identity(row.command.path)]?.noteId};
        else if(row?.receipt?.status==='conflict'||this.#state.blockedLifecycle.some(row=>row.id===id))failed=true;
        else waiting=true;
      }
      if(failed){await this.#failLocalEvent(event,'前一个正文或文件操作发生冲突，未猜测新版本');continue;}
      if(waiting)return;
      if(!proof||!Number.isSafeInteger(proof.version)||proof.version<1){await this.#failLocalEvent(event,'没有已核对的共享版本，未猜测操作目标');continue;}
      const command={id:event.id,client:this.client,type:event.type,path:proof.path,expectedVersion:proof.version,expectedSha256:proof.hash,...(event.type==='renameNote'?{toPath:event.toPath}:{})};
      check(Buffer.byteLength(JSON.stringify(command),'utf8')<=32768,'文件操作编码超过限制，原请求保留');
      const next=structuredClone(this.#state);next.pending.push({command,hash:proof.hash,noteId:proof.noteId,eventId:event.id,event,queuedAt:new Date().toISOString(),attempted:false});await this.#persist(next);await this.#flush();
    }
  }
  #remoteNote(remote,key,base=this.#state.base[key]){
    return [...remote.notes,...(remote.deletedNotes??[])].find(note=>base?.noteId?noteStableId(note)===base.noteId:notePaths(note).some(path=>identity(path)===key));
  }
  async #finishRecovery(plan){
    if(this.#closed)return false;
    const target=join(this.vault,plan.archive);await directory(dirname(target));
    let archived;try{archived=await safeBytes(target);}catch(error){if(error.code!=='ENOENT')throw error;}
    if(archived===undefined){
      if(typeof this.moveToRecovery!=='function')return false;
      const file=(await this.#files()).get(identity(plan.path));if(!file)return false;
      this.#retiring.add(identity(plan.path));let moved;
      try{moved=await this.moveToRecovery(file.relative,plan.archive);}finally{this.#retiring.delete(identity(plan.path));}
      if(!moved||this.#closed)return false;
      archived=await safeBytes(target);
    }
    if(this.#closed)return false;
    const next=structuredClone(this.#state),key=identity(plan.path),saved={...plan,status:'saved',archiveHash:noteDigest(archived),localChanged:noteDigest(archived)!==plan.baseHash,savedAt:new Date().toISOString()};
    next.recoveries=next.recoveries.map(row=>row.id===plan.id?saved:row);delete next.base[key];
    if(plan.explicitResolution)delete next.blocked[key];
    next.retired[key]={path:plan.path,noteId:plan.noteId,sharedPath:plan.sharedPath,deleted:plan.deleted,sharedVersion:plan.sharedVersion,archive:plan.archive};
    await this.#persist(next);return saved;
  }
  async #retireOriginal(key,note,{explicitResolution=false,localOnly=false,localEventId}={}){
    const prior=this.#state.recoveries.find(row=>row.status==='prepared'&&identity(row.path)===key);if(prior)return this.#finishRecovery(prior);
    const file=(await this.#files()).get(key),base=this.#state.base[key];
    if(!file){const next=structuredClone(this.#state);delete next.base[key];if(explicitResolution)delete next.blocked[key];next.retired[key]={path:base?.path??note.path,noteId:noteStableId(note),sharedPath:note.path,deleted:!!note.deletedAt,sharedVersion:note.version,archive:null};if(!this.#closed)await this.#persist(next);return {archive:null};}
    const content=await this.#read(file),id=randomUUID(),plan={id,path:file.relative,noteId:noteStableId(note),sharedPath:note.path,sharedVersion:note.version,deleted:!!note.deletedAt,archive:'共享笔记恢复/'+id+'.md',status:'prepared',baseHash:base?.hash??noteDigest(content),observedHash:noteDigest(content),explicitResolution,...(localOnly?{localOnly,localEventId}:{}),preparedAt:new Date().toISOString()};
    const next=structuredClone(this.#state);next.recoveries.push(plan);if(this.#closed)return false;await this.#persist(next);return this.#finishRecovery(plan);
  }
  async #resumeRecovery(plan,remote){
    const key=identity(plan.path),note=this.#remoteNote(remote,key,{noteId:plan.noteId});
    const localApproval=plan.localOnly&&plan.explicitResolution&&this.#state.blockedLifecycle.some(row=>row.id===plan.localEventId&&pathsOf(row).some(path=>identity(path)===key));
    check(note&&note.version>=plan.sharedVersion&&(notePaths(note).some(path=>identity(path)===key)||localApproval),'恢复计划对应的共享记录缺失或回退，本机原文保留');
    if(!plan.localOnly&&!note.deletedAt&&note.path===plan.path){
      let alreadyMoved=false;try{await safeBytes(join(this.vault,plan.archive));alreadyMoved=true;}catch(error){if(error.code!=='ENOENT')throw error;}
      if(!alreadyMoved){const next=structuredClone(this.#state);next.recoveries=next.recoveries.map(row=>row.id===plan.id?{...row,status:'cancelled',reason:'等待移入恢复稿时，共享笔记已明确恢复到原名称',cancelledAt:new Date().toISOString()}:row);if(!this.#closed)await this.#persist(next);return true;}
    }
    return this.#finishRecovery(plan);
  }
  async #pull(remote){
    const waiting={};
    for(const [key,base]of Object.entries(this.#state.base)){
      if(this.#closed)return;const note=this.#remoteNote(remote,key,base);if(!note||!note.deletedAt&&note.path===base.path)continue;
      if(this.#localActivity(key)||this.#state.blocked[key]||this.#state.pending.some(row=>touches(row,key)||row.resolutionSource&&identity(row.resolutionSource)===key))continue;
      if(!await this.#retireOriginal(key,note))waiting[key]='这篇笔记等待Obsidian安全移入恢复副本，原文保留，稍后继续';
    }
    const files=await this.#files();
    for(const note of remote.notes){
      if(this.#closed)return;const key=identity(note.path),base=this.#state.base[key],file=files.get(key);
      if(this.#localActivity(key)||this.#state.pending.some(row=>touches(row,key))||this.#state.blocked[key])continue;
      if(!file){
        if(base)continue; // A locally removed file is never silently resurrected.
        const path=join(this.editable,canonicalNotePath(note.path));await directory(dirname(path));
        if(this.#closed)return;
        try{await durable(path,note.content);await syncDirectory(dirname(path));}
        catch(error){if(error.code==='EEXIST')continue;throw error;}
      }else{
        const raw=await this.#read(file);if(!base&&raw!==note.content)continue;
        if(raw!==note.content){
          let applied=false;
          const indexed=await this.processLocal(file.relative,current=>{
            applied=false;
            if(this.#closed||noteDigest(current)!==base.hash)return current;
            applied=true;return note.content;
          });
          if(!indexed){waiting[key]='这篇笔记尚待Obsidian识别，本机内容保留，稍后再同步';continue;}
          if(!applied)continue;
        }
      }
      if(this.#closed)return;const next=structuredClone(this.#state);next.base[key]={path:note.path,version:note.version,hash:note.sha256,noteId:noteStableId(note)};delete next.retired[key];await this.#persist(next);
    }
    if(!this.#closed){const next=structuredClone(this.#state);next.waiting=waiting;next.lastRevision=Math.max(next.lastRevision,remote.revision);await this.#persist(next);}
  }
  sync(){
    if(this.#closed)return Promise.reject(Error('虚构笔记同步已停止'));
    if(this.#cycle)return this.#cycle;
    const run=this.#serial(async()=>{
      await this.#scan();if(this.#closed)return this.snapshot();
      check(this.#state.restoreReview?.status!=='pending','本机备份已恢复，原稿与队列保留；请先核对恢复，再继续同步');
      requireReviewedConnection(this.#state);const initial=await this.#readRemote();
      for(const plan of this.#state.recoveries.filter(row=>row.status==='prepared')){if(this.#closed)return this.snapshot();await this.#resumeRecovery(plan,initial);}
      await this.#handshake(initial);if(this.#closed)return this.snapshot();
      await this.#flush();if(this.#closed)return this.snapshot();
      await this.#pumpLocalEvents();if(this.#closed)return this.snapshot();
      await this.#pull(await this.#readRemote());if(!this.#closed)await this.#scan();return this.snapshot();
    });this.#cycle=run;void run.finally(()=>{if(this.#cycle===run)this.#cycle=null;}).catch(()=>{});return run;
  }
  #serial(task){const run=this.#tail.then(()=>{check(!this.#closed,'虚构笔记同步已停止');return task();});this.#tail=run.catch(()=>{});return run;}
  async #inspectLifecycle(id){
    const row=this.#state.blockedLifecycle.find(row=>row.id===id);check(row,'这份文件操作已处理，请查看当前状态');
    if([...this.#state.localEvents,...this.#incomingEvents.values(),...this.#state.blockedLifecycle.filter(row=>row.id!==id).map(row=>row.event)].some(event=>event.dependsOnEvent===id))throw Object.assign(Error('这份操作已有后续文件变动，请先同步并核对最后一项'),{code:'STALE_REVIEW'});
    const remote=await this.#readRemote(),note=this.#remoteNote(remote,identity(row.event.path),{noteId:row.noteId??row.event.base?.noteId});check(note,'当前共享记录缺失，本机文件与原操作保留');
    const supersedes=[id];let dependency=row.event.dependsOnEvent;while(dependency){const prior=this.#state.blockedLifecycle.find(row=>row.id===dependency);if(!prior)break;check(!supersedes.includes(dependency),'文件操作依赖循环，原请求保留');supersedes.push(dependency);dependency=prior.event.dependsOnEvent;}
    const files=await this.#files(),locals=[];
    for(const path of [...new Set([...pathsOf(row),note.path])]){const file=files.get(identity(path));if(file){const content=await this.#read(file);locals.push({path:file.relative,hash:noteDigest(content),content});}else locals.push({path,hash:null,content:null});}
    const shared={path:note.path,version:note.version,sha256:note.sha256,content:note.content,id:noteStableId(note),deleted:!!note.deletedAt};
    const proof=noteDigest(JSON.stringify({id,event:row.event,supersedes,shared,locals}));return {id,event:structuredClone(row.event),error:row.error,shared,locals,supersedes,proof,revision:remote.revision};
  }
  inspectLocalLifecycle(id){return this.#serial(()=>this.#inspectLifecycle(id));}
  resolveLocalLifecycle(shown,choice){shown=structuredClone(shown);return this.#serial(async()=>{
    check(this.#state.restoreReview?.status!=='pending','请先核对本机备份恢复，再处理文件冲突');
    check(['retry','adopt'].includes(choice),'请选择已核对的文件操作');const current=await this.#inspectLifecycle(shown.id);if(current.proof!==shown.proof)throw Object.assign(Error('核对后文件或共享记录又有变化，未执行旧选择，请重新核对'),{code:'STALE_REVIEW'});
    const next=structuredClone(this.#state),relatedPaths=[...new Set([...pathsOf(current.event),...current.locals.map(row=>row.path)])];
    if(choice==='retry'){
      check(!current.shared.deleted,'共享笔记已删除，请先恢复，或采用共享结果保留本机稿');
      const id='note-life-'+randomUUID(),base={path:current.shared.path,version:current.shared.version,hash:current.shared.sha256,noteId:current.shared.id};
      if(current.event.type==='renameNote'&&current.event.toPath===current.shared.path){
        const local=current.locals.find(row=>identity(row.path)===identity(current.event.toPath));check(local?.content!==null&&local?.content!==undefined,'本机目标稿已不在，未猜测正文');check(Buffer.byteLength(local.content,'utf8')<=16000,'本机原文超过16KB，保留原稿');
        const command={id,client:this.client,type:'putNote',path:current.shared.path,content:local.content,expectedVersion:current.shared.version};check(Buffer.byteLength(JSON.stringify(command),'utf8')<=32768,'操作编码超过限制，本机稿保留');next.pending.push({command,hash:local.hash,relatedPaths,attempted:false,queuedAt:new Date().toISOString()});
      }else next.localEvents.push({id,type:current.event.type,path:current.shared.path,...(current.event.type==='renameNote'?{toPath:current.event.toPath}:{}),base,dependencies:[],relatedPaths,retryOf:current.id,at:new Date().toISOString()});
      const originals=next.blockedLifecycle.filter(row=>current.supersedes.includes(row.id));next.blockedLifecycle=next.blockedLifecycle.filter(row=>!current.supersedes.includes(row.id));for(const path of relatedPaths)delete next.blocked[identity(path)];next.lifecycleReviews.push({id:current.id,choice,proof:current.proof,retryId:id,originals,at:new Date().toISOString()});next.lastRevision=current.revision;await this.#persist(next);await this.#flush();if(!this.#closed)await this.#pumpLocalEvents();
    }else{
      const note={path:current.shared.path,id:current.shared.id,version:current.shared.version,deletedAt:current.shared.deleted?'deleted':undefined};
      for(const local of current.locals.filter(row=>row.hash!==null)){
        if(local.path===current.shared.path&&!current.shared.deleted&&local.hash===current.shared.sha256)continue;
        const saved=await this.#retireOriginal(identity(local.path),note,{explicitResolution:true,localOnly:true,localEventId:current.id});check(saved,'尚待Obsidian安全保存恢复稿，原操作仍在');
      }
      const adopted=structuredClone(this.#state),originals=adopted.blockedLifecycle.filter(row=>current.supersedes.includes(row.id));adopted.blockedLifecycle=adopted.blockedLifecycle.filter(row=>!current.supersedes.includes(row.id));for(const path of relatedPaths){delete adopted.base[identity(path)];delete adopted.blocked[identity(path)];}
      const canonical=current.locals.find(row=>row.path===current.shared.path);if(!current.shared.deleted&&canonical?.hash===current.shared.sha256)adopted.base[identity(current.shared.path)]={path:current.shared.path,version:current.shared.version,hash:current.shared.sha256,noteId:current.shared.id};
      adopted.lifecycleReviews.push({id:current.id,choice,proof:current.proof,originals,at:new Date().toISOString()});adopted.lastRevision=current.revision;await this.#persist(adopted);
    }
    if(!this.#closed)await this.#pull(await this.#readRemote());if(!this.#closed)await this.#scan();return this.snapshot();
  });}
  async #inspect(path){
    check(!this.#closed,'虚构笔记同步已停止');const key=identity(path);check(this.#state.blocked[key],'这份笔记没有待处理冲突');
    const remote=await this.#readRemote();check(!this.#closed,'虚构笔记同步已停止');
    const note=this.#remoteNote(remote,key),file=(await this.#files()).get(key);check(note&&file,'当前共享版或本机文件不存在，原话保留');
    const localContent=await this.#read(file);return {path:file.relative,localContent,localHash:noteDigest(localContent),sharedPath:note.path,sharedDeleted:!!note.deletedAt,noteId:noteStableId(note),sharedContent:note.content,sharedVersion:note.version,sharedHash:note.sha256,sharedRevision:remote.revision};
  }
  inspectConflict(path){return this.#serial(()=>this.#inspect(path));}
  resolveConflict(shown,choice){shown=structuredClone(shown);return this.#serial(async()=>{
    check(this.#state.restoreReview?.status!=='pending','请先核对本机备份恢复，再处理正文冲突');
    check(['keep-local','use-shared','keep-copy'].includes(choice),'请选择已核对的冲突处理方式');
    const current=await this.#inspect(shown.path),key=identity(shown.path);
    check(current.localHash===shown.localHash&&current.sharedVersion===shown.sharedVersion&&current.sharedHash===shown.sharedHash&&current.sharedPath===shown.sharedPath&&current.sharedDeleted===shown.sharedDeleted,'核对后笔记又有变化，未覆盖任何一份，请重新查看');
    if(choice==='keep-local'||choice==='keep-copy'){
      check(choice!=='keep-local'||!current.sharedDeleted,'共享笔记已删除；可另存本机稿或先在共享入口恢复');
      check(choice!=='keep-copy'||current.sharedDeleted,'未删除的笔记可直接核对本机稿或共享稿');
      check(Buffer.byteLength(current.localContent,'utf8')<=16000,'本机原文超过16KB，未截断或提交');
      const path=choice==='keep-copy'?current.sharedPath.replace(/\.md$/iu,'')+'-本机副本-'+randomUUID().slice(0,8)+'.md':current.sharedPath;
      const command={id:'note-file-'+randomUUID(),client:this.client,type:'putNote',path:canonicalNotePath(path),content:current.localContent,expectedVersion:choice==='keep-copy'?0:current.sharedVersion};
      check(Buffer.byteLength(JSON.stringify(command),'utf8')<=32768,'操作编码超过首版限制，原文与冲突保留');
      const next=structuredClone(this.#state);delete next.blocked[key];next.pending.push({command,hash:current.localHash,queuedAt:new Date().toISOString(),attempted:false,explicitResolution:true,resolutionSource:current.path});
      next.lastRevision=current.sharedRevision;if(!this.#closed)await this.#persist(next);await this.#flush();
    }else if(current.sharedDeleted||current.sharedPath!==current.path){
      const note={path:current.sharedPath,id:current.noteId,version:current.sharedVersion,deletedAt:current.sharedDeleted?'deleted':undefined};
      const recovery=await this.#retireOriginal(key,note,{explicitResolution:true});check(recovery,'尚待Obsidian识别或完成恢复副本，本机原文未覆盖');
      const next=structuredClone(this.#state);next.lastRevision=current.sharedRevision;next.resolutions??=[];next.resolutions.push({path:current.path,choice,localBackup:recovery.archive?join(this.vault,recovery.archive):null,at:new Date().toISOString()});if(!this.#closed)await this.#persist(next);
    }else{
      const localBackup=join(this.vault,'共享笔记冲突',canonicalNotePath(current.path).replace(/\.md$/iu,'')+'-'+randomUUID()+'.md');await directory(dirname(localBackup));check(!this.#closed,'虚构笔记同步已停止');await durable(localBackup,current.localContent);await syncDirectory(dirname(localBackup));
      let applied=false;const indexed=await this.processLocal(current.path,raw=>{applied=false;if(this.#closed||noteDigest(raw)!==shown.localHash)return raw;applied=true;return current.sharedContent;});
      check(indexed&&applied,'本机又有编辑或尚未索引，未覆盖；已保存核对时的本机副本');
      const next=structuredClone(this.#state);delete next.blocked[key];next.base[key]={path:current.path,version:current.sharedVersion,hash:current.sharedHash,noteId:current.noteId};next.lastRevision=current.sharedRevision;next.resolutions??=[];next.resolutions.push({path:current.path,choice,localBackup,at:new Date().toISOString()});if(!this.#closed)await this.#persist(next);
    }
    if(!this.#closed)await this.#pull(await this.#readRemote());if(!this.#closed)await this.#scan();return this.snapshot();
  });}
  close(){if(this.#closing)return this.#closing;this.#closed=true;this.#closing=(async()=>{try{await this.#tail;}catch{}await this.#release();})();return this.#closing;}
}
