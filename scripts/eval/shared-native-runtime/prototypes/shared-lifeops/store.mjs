import {CommandError,commandCheck as check} from './command-error.mjs';
import {mkdir,readFile,readdir,rename,open,realpath,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {canonicalNotePath,noteStableId} from './notes.mjs';
import {morningWindow,morningOperationId,buildMorningBriefing,validateMorningState,morningMarkdown} from './morning.mjs';
import {eveningWindow,eveningOperationId,validateEveningState} from './evening.mjs';
import {createServiceLineage,serviceHistory,businessStateDigest,historyDigest} from './history.mjs';
import {retainCommittedGenerations} from './generation-retention.mjs';
import {CORE_MARKERS} from './core-markers.mjs';
import {taskPlanText} from './task-display.mjs';
import {prepareConversationStorage,readConversationGeneration,writeConversationFiles,retireConversationFiles,previousConversationFiles} from './conversation-storage.mjs';
import {validateReferenceState,reviewContextCurrent} from './source-reference.mjs';
import {claimSharedWriter} from './shared-writer.mjs';

const clients=new Set(['mac-a','mac-b','phone']);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export {CommandError} from './command-error.mjs';

function markdown(state,{conversations=true}={}){
  // Original text is always data. Choose a fence it cannot close.
  const quote=s=>{const runs=s.match(/`+/gu)??[];const fence='`'.repeat(Math.max(3,...runs.map(r=>r.length+1)));return fence+'text\n'+s+'\n'+fence;};
  return {
    'Captures.md':'# 虚构灵感\n\n'+state.captures.map(r=>`## ${r.id}\n\n${quote(r.content)}\n`).join('\n'),
    'Tasks.md':'# 虚构共享任务\n\n'+state.tasks.map(r=>`## ${r.id}\n\n${quote(r.title)}\n\n${taskPlanText(r)} · ${r.completed?'已完成 '+r.completedAt:'未完成'} · 版本${r.version}\n`).join('\n'),
    ...(conversations?{'Conversations.md':'# 虚构共享会话\n\n'+state.conversations.map(r=>`## ${r.id}\n\n`+r.messages.map(m=>`### ${m.role} · ${m.client}\n\n`+(m.reviewContext&&!reviewContextCurrent(state,m.reviewContext)?'历史引用现已停用或更新；后续回答会重新核对原文。\n\n':'')+`${quote(m.content)}\n`).join('\n')).join('\n')}:{})
  };
}
async function durable(path,contents){const file=await open(path,'wx',0o600);try{await file.writeFile(contents);await file.sync();}finally{await file.close();}}
async function syncDirectory(path){const file=await open(path,'r');try{await file.sync();}finally{await file.close();}}

export function readableSnapshot(input){
  const state=structuredClone(input);delete state.operations;
  const files={'State.json':JSON.stringify(state,null,2)+'\n',...markdown(state),...(state.morningProtocolVersion===1?{'MorningBriefings.md':morningMarkdown(state)}:{})};
  for(const note of state.notes??[])files[note.deletedAt?'DeletedNotes/'+noteStableId(note)+'.md':'Notes/'+canonicalNotePath(note.path)]=note.content;
  for(const conflict of state.noteConflicts??[])files['NoteConflicts/'+conflict.id+'.md']=conflict.content;
  return {fixtureOnly:true,revision:state.revision,files,sha256:Object.fromEntries(Object.entries(files).map(([name,body])=>[name,createHash('sha256').update(body).digest('hex')]))};
}

export class FictionalSharedStore {
  #tail=Promise.resolve();#release;#state;#generation;#closed=false;#lineage;#history;#conversationFiles=[];#previousConversationFiles=[];#previousGeneration=null;#generationProofs=new Map();
  constructor(folder,state,release,generation,lineage,backend){this.backend=backend;this.folder=folder;this.#state=state;this.#release=release;this.#generation=generation;this.#lineage=lineage;this.#history=serviceHistory(lineage,state);}
  static async open(folder,{backend}={}){
    check(backend?.marker===CORE_MARKERS[0]&&['initialState','open','validate','resume','apply','afterCommit','assertSettled','close'].every(key=>typeof backend[key]==='function'),'必须明确提供对应的日用核心服务，不启用旧JSON任务模式');
    folder=resolve(folder);await mkdir(folder,{recursive:true,mode:0o700});check(await realpath(folder)===folder,'资料目录不能是符号链接');
    const entries=await readdir(folder);
    if(!entries.includes('FICTIONAL_ONLY')){check(entries.length===0,'现有目录没有虚构标记，拒绝使用');await durable(join(folder,'FICTIONAL_ONLY'),backend.marker);}
    const serviceMarker=await readFile(join(folder,'FICTIONAL_ONLY'),'utf8');check(CORE_MARKERS.includes(serviceMarker),'此资料需要对应的日用核心服务，拒绝用另一套任务引擎改写');
    const release=await claimSharedWriter(folder);
    try{
      let generation;try{generation=(await readFile(join(folder,'CURRENT'),'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;}
      check(!generation||/^generation-\d+-[a-f0-9-]+$/u.test(generation),'当前版本指针无效');
      const loaded=generation?await readConversationGeneration(folder,generation):{state:{fixtureOnly:true,revision:0,captures:[],conversations:[],tasks:[],confirmations:[],operations:{},...backend.initialState()},files:[]},state=loaded.state;
      // Even a zero-operation vault already has a source-bound lineage anchor.
      // Check it before the core may recover its original pending request/WAL.
      try{const identity=join(folder,'LINEAGE.json'),stat=await lstat(identity);check(stat.isFile()&&!stat.isSymbolicLink()&&await realpath(identity)===identity,'服务历史身份文件不能是符号链接');serviceHistory(JSON.parse(await readFile(identity,'utf8')),state);}catch(error){if(error.code!=='ENOENT')throw error;}
      check(state.fixtureOnly===true,'服务只接受虚构资料');await backend.open(folder,state);validateMorningState(state);await backend.validate(state);validateReferenceState(state);check([0,1].includes(state.noteLifecycleVersion??0),'服务笔记协议高于此版本，拒绝改写');
      const file=join(folder,'LINEAGE.json');let lineage;try{const stat=await lstat(file);check(stat.isFile()&&!stat.isSymbolicLink()&&await realpath(file)===file,'服务历史身份文件不能是符号链接');lineage=JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;lineage=createServiceLineage(state);await durable(file,JSON.stringify(lineage)+'\n');await syncDirectory(folder);}const store=new FictionalSharedStore(folder,state,release,generation,lineage,backend);store.#conversationFiles=loaded.files;if(generation)store.#generationProofs.set(generation,{sha256:loaded.manifestSha256,head:store.#history.get(state.revision)});const prior=await previousConversationFiles(folder,{generation,lineage,history:store.#history});store.#previousConversationFiles=prior.files;store.#previousGeneration=prior.generation;if(prior.generation)store.#generationProofs.set(prior.generation,prior.proof);await backend.resume(store);return store;
    }catch(e){await backend.close();await release();throw e;}
  }
  snapshot(){return structuredClone(this.#state);}
  get lineage(){return structuredClone(this.#lineage);}
  historyAt(revision=this.#state.revision){check(Number.isSafeInteger(revision)&&this.#history.has(revision),'目标备份早于本机已知历史，或没有可核对的历史前缀',409);return {revision,head:this.#history.get(revision)};}
  exportBundle(){
    return readableSnapshot(this.#state);
  }
  withSnapshot(consume){
    if(this.#closed)return Promise.reject(new CommandError('共享服务已关闭',503));
    const run=this.#tail.then(async()=>{await this.backend.assertSettled();await this.backend.validate(this.#state);return consume(this.snapshot());});this.#tail=run.catch(()=>{});return run;
  }
  get exportDirectory(){return this.#generation?join(this.folder,this.#generation):null;}
  submit(command){
    if(this.#closed)return Promise.reject(new CommandError('共享服务已关闭',503));
    const run=this.#tail.then(()=>this.#submit(command));this.#tail=run.catch(()=>{});return run;
  }
  publishMorning(instant=new Date()){
    if(this.#closed)return Promise.reject(new CommandError('共享服务已关闭',503));const date=new Date(instant);const run=this.#tail.then(async()=>{const window=morningWindow(this.#state.morningPolicy,date);if(!window.eligible)return {delivered:false,...window};const receipt=await this.#submit({id:morningOperationId(window.date),client:'service',type:'publishMorning',date:window.date},{internal:true,instant:date});return {delivered:!receipt.replayed,date:window.date,receipt};});this.#tail=run.catch(()=>{});return run;
  }
  publishEvening(instant=new Date()){
    if(this.#closed)return Promise.reject(new CommandError('共享服务已关闭',503));const date=new Date(instant);const run=this.#tail.then(async()=>{const window=eveningWindow(this.#state.morningPolicy,date);if(!window.eligible)return{delivered:false,...window};const receipt=await this.#submit({id:eveningOperationId(window.date),client:'service',type:'publishEvening',date:window.date},{internal:true,instant:date});return{delivered:!receipt.replayed,date:window.date,receipt};});this.#tail=run.catch(()=>{});return run;
  }
  async #submit(command,{internal=false,instant}={}){
    check(command&&typeof command==='object'&&!Array.isArray(command),'操作无效');
    const c=structuredClone(command);check(typeof c.id==='string'&&/^[a-zA-Z0-9-]{1,80}$/u.test(c.id),'操作编号无效');
    check(internal?c.client==='service'&&['publishMorning','publishEvening'].includes(c.type):clients.has(c.client)&&!c.id.startsWith('lifeops-system-'),'虚构客户端或系统操作编号无效');const digest=hash(c),prior=this.#state.operations[c.id];
    if(prior){check(prior.digest===digest,'同一操作编号的内容不同',409);await this.backend.afterCommit(c);return {...structuredClone(prior.receipt),replayed:true};}
    const next=structuredClone(this.#state);let result;if(internal){await this.backend.assertSettled();if(c.type==='publishMorning'){const row=buildMorningBriefing(next,c.date,instant);next.morningBriefings.push(row);result={status:'saved',briefingId:row.id,briefingDate:row.date};}else{const facts=await this.backend.readEveningFacts(c.date,next.revision,next.tasks),row={id:'evening-'+c.date,date:c.date,generatedAt:instant.toISOString(),timeZone:next.morningPolicy.timeZone,policyVersion:next.morningPolicy.version,facts,factsDigest:historyDigest(facts)};next.eveningReports.push(row);result={status:'saved',eveningId:row.id,eveningDate:row.date,factsDigest:row.factsDigest};}}else result=await this.backend.apply(next,c);next.revision++;
    const receipt={...result,operationId:c.id,revision:next.revision,persisted:true};next.operations[c.id]={digest,receipt,stateDigest:businessStateDigest(next)};
    validateMorningState(next);validateEveningState(next,this.backend.host.core);await this.backend.validate(next);validateReferenceState(next);const generation=`generation-${next.revision}-${randomUUID()}`,directory=join(this.folder,generation);await mkdir(directory,{mode:0o700});
    const prepared=prepareConversationStorage(next);await writeConversationFiles(this.folder,prepared,new Set(this.#conversationFiles.map(row=>row.file)));
    const manifest=JSON.stringify(prepared.stored)+'\n';await durable(join(directory,'State.json'),manifest);
    const exports=markdown(next,{conversations:false});
    for(const[name,body]of Object.entries({...exports,...(next.morningProtocolVersion===1?{'MorningBriefings.md':morningMarkdown(next)}:{})}))await durable(join(directory,name),body);
    await syncDirectory(directory);const pointer=join(this.folder,'.CURRENT-'+randomUUID());
    await durable(pointer,generation+'\n');await rename(pointer,join(this.folder,'CURRENT'));await syncDirectory(this.folder);
    const previous=this.#generation,obsolete=this.#previousConversationFiles,obsoleteGeneration=this.#previousGeneration;this.#previousGeneration=previous;this.#previousConversationFiles=this.#conversationFiles;this.#conversationFiles=prepared.stored.conversationStorage.files;this.#state=next;this.#generation=generation;this.#history=serviceHistory(this.#lineage,next);this.#generationProofs.set(generation,{sha256:createHash('sha256').update(manifest).digest('hex'),head:this.#history.get(next.revision)});
    try{await retainCommittedGenerations(this.folder,{current:generation,previous,lineage:this.#lineage,history:this.#history,verified:this.#generationProofs});}
    catch{console.warn('虚构服务旧快照尚未清理；当前提交和操作回执已保存。');}
    try{await retireConversationFiles(this.folder,obsolete.map(row=>row.file),{state:next,keep:new Set([...this.#conversationFiles,...this.#previousConversationFiles].map(row=>row.file)),generation:obsoleteGeneration});}catch{console.warn('虚构旧会话文件尚未清理，原话已保留。');}
    await this.backend.afterCommit(c);return {...receipt,replayed:result.replayed===true};
  }
  async close(){if(this.#closed)return;this.#closed=true;await this.#tail;await this.backend.close();await this.#release();}
}
