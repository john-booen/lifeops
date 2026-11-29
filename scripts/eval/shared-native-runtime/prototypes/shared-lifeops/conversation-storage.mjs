import {createHash} from 'node:crypto';
import {mkdir,lstat,open,readdir,unlink,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {historyDigest,serviceHistory} from './history.mjs';
import {constants} from 'node:fs';

const FOLDER='Conversations',FORMAT='lifeops-fictional-conversation-v1';
const check=(v,m)=>{if(!v)throw Error('Conversation storage '+m);};
const sha=body=>createHash('sha256').update(body).digest('hex');
const name=(id,hash)=>sha(id)+'-'+hash+'.json';
const filePattern=/^[a-f0-9]{64}-[a-f0-9]{64}\.json$/u;
const serialize=thread=>JSON.stringify({fixtureOnly:true,format:FORMAT,conversation:thread})+'\n';
async function regular(path){check(await realpath(path)===path,'requires a local regular file');const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);try{const stat=await file.stat();check(stat.isFile()&&stat.nlink===1&&stat.size<=32_000_000,'requires a bounded regular file');return await file.readFile();}finally{await file.close();}}
async function sync(path){const file=await open(path,'r');try{await file.sync();}finally{await file.close();}}
function decodeThread(bytes,reference){
  check(sha(bytes)===reference.sha256,'original bytes differ from the committed reference');const value=JSON.parse(bytes.toString('utf8'));
  check(value?.fixtureOnly===true&&value.format===FORMAT&&value.conversation?.id===reference.id&&Array.isArray(value.conversation.messages),'original conversation is invalid');return value.conversation;
}
function references(stored){
  const storage=stored.conversationStorage;
  check(storage?.version===1&&Array.isArray(storage.files)&&stored.conversations===undefined&&new Set(storage.files.map(row=>row.id)).size===storage.files.length,'manifest is invalid');
  for(const row of storage.files)check(row&&Object.keys(row).length===3&&typeof row.id==='string'&&row.id.length<=256&&/^[a-f0-9]{64}$/u.test(row.sha256)&&row.file===name(row.id,row.sha256),'reference leaves its namespace');
  return storage.files;
}

export function prepareConversationStorage(state){
  const {conversations,...rest}=state,files=conversations.map(thread=>{const bytes=Buffer.from(serialize(thread)),hash=sha(bytes);return {id:thread.id,file:name(thread.id,hash),sha256:hash,bytes};});
  const engine=state.executionEngine&&JSON.stringify(state.executionEngine),operations=Object.fromEntries(Object.entries(state.operations).map(([id,row])=>{
    if(!engine||JSON.stringify(row.receipt.coreEngine)!==engine)return[id,row];
    const {coreEngine,...receipt}=row.receipt;return[id,{...row,receipt,receiptEngineReference:'executionEngine'}];
  }));
  return {stored:{...rest,operations,conversationStorage:{version:1,files:files.map(({bytes,...reference})=>reference)}},files};
}
export async function readConversationGeneration(folder,generation){
  const raw=await regular(join(folder,generation,'State.json')),manifestSha256=sha(raw),stored=JSON.parse(raw.toString('utf8'));
  if(stored.conversationStorage===undefined)return {state:stored,files:[],manifestSha256}; // Existing fictional backups retain their behavior.
  const rows=references(stored),conversations=[];check(await realpath(join(folder,FOLDER))===join(folder,FOLDER),'directory is not local');
  for(let offset=0;offset<rows.length;offset+=32)conversations.push(...await Promise.all(rows.slice(offset,offset+32).map(async row=>decodeThread(await regular(join(folder,FOLDER,row.file)),row))));
  const {conversationStorage,...state}=stored;
  state.operations=Object.fromEntries(Object.entries(state.operations).map(([id,row])=>{
    if(row.receiptEngineReference===undefined)return[id,row];
    check(row.receiptEngineReference==='executionEngine'&&state.executionEngine&&row.receipt.coreEngine===undefined,'receipt engine reference is invalid');
    const {receiptEngineReference,...rest}=row;return[id,{...rest,receipt:{...row.receipt,coreEngine:structuredClone(state.executionEngine)}}];
  }));
  return {state:{...state,conversations},files:rows,manifestSha256};
}
export async function writeConversationFiles(folder,prepared,known=new Set()){
  const directory=join(folder,FOLDER);await mkdir(directory,{recursive:true,mode:0o700});check(await realpath(directory)===directory,'directory is not local');
  let written=0;
  for(const row of prepared.files){
    if(known.has(row.file))continue;
    const path=join(directory,row.file);let file;
    try{file=await open(path,'wx',0o600);}catch(error){if(error.code!=='EEXIST')throw error;check((await regular(path)).equals(row.bytes),'existing original file differs');continue;}
    try{await file.writeFile(row.bytes);await file.sync();written++;}finally{await file.close();}
  }
  if(written)await sync(directory);return written;
}

/** Retire only verifiable older prefixes. Unknown or newer originals remain for inspection. */
export async function retireConversationFiles(folder,candidates,{state,keep,generation}){
  // If its containing generation was retained for inspection, retain its originals too.
  if(generation)try{await lstat(join(folder,generation));return 0;}catch(error){if(error.code!=='ENOENT')throw error;}
  const threads=new Map(state.conversations.map(row=>[row.id,row]));let removed=0;
  for(const file of candidates){
    if(keep.has(file)||!filePattern.test(file))continue;
    try{
      const path=join(folder,FOLDER,file),bytes=await regular(path),value=JSON.parse(bytes.toString('utf8')),thread=value.conversation,current=threads.get(thread?.id);
      if(value.fixtureOnly!==true||value.format!==FORMAT||!current||!Array.isArray(thread.messages)||file!==name(thread.id,sha(bytes))||thread.messages.length>current.messages.length)continue;
      const {messages:oldMessages,...oldMeta}=thread,{messages,...currentMeta}=current;
      if(historyDigest(oldMeta)!==historyDigest(currentMeta)||historyDigest(oldMessages)!==historyDigest(messages.slice(0,oldMessages.length)))continue;
      await unlink(path);removed++;
    }catch(error){if(error.code!=='ENOENT')continue;}
  }
  if(removed)await sync(join(folder,FOLDER));return removed;
}

/** Recover the previous committed generation's references after a restart. */
export async function previousConversationFiles(folder,{generation,lineage,history}){
  const names=(await readdir(folder)).filter(file=>/^generation-\d+-[a-f0-9-]{36}$/u.test(file)&&file!==generation).sort((a,b)=>Number(b.split('-')[1])-Number(a.split('-')[1]));
  for(const name of names){
    try{const prior=await readConversationGeneration(folder,name),revision=prior.state.revision;if(history.has(revision)&&serviceHistory(lineage,prior.state).get(revision)===history.get(revision))return {generation:name,files:prior.files,proof:{sha256:prior.manifestSha256,head:history.get(revision)}};}catch{}
  }
  return {generation:null,files:[]};
}
