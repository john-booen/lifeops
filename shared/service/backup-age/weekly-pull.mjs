import {mkdir,open,rename,realpath,readdir,lstat,unlink,rmdir} from 'node:fs/promises';
import {join,dirname,resolve,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {boundedFile,check,sha256} from './age-process.mjs';
import {claimCoreWriter} from '../core-runtime/writer-lock.mjs';
import {validateFictionalReplicaReceipt,readFictionalReplicaManifest,retrieveFictionalCipherReplica,fictionalReplicaKind,replicaUsesExternalCloud} from './cipher-replica.mjs';

export const WEEKLY_PULL_MARKER='LIFEOPS_FICTIONAL_WEEKLY_CIPHERTEXT_PULL_V1\n';
const FORMAT='lifeops-fictional-weekly-ciphertext-v1',encoded=v=>Buffer.from(JSON.stringify(v,null,2)+'\n');
const weekOf=date=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return d.toISOString().slice(0,10);};
const localDate=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(now);
const folderFor=(week,receipt)=>'week-'+week+'-'+receipt.sha256;
async function sync(path){const f=await open(path,'r');try{await f.sync();}finally{await f.close();}}
async function durable(path,bytes){const f=await open(path,'wx',0o600);try{await f.writeFile(bytes);await f.sync();}finally{await f.close();}}
async function save(root,index){const temp=join(root,'.weekly-'+randomUUID());await durable(temp,encoded(index));await rename(temp,join(root,'WEEKLY.json'));await sync(root);}

/** Pulls only already completed calendar weeks with trusted source receipts.
 * This does not register an OS job or discover authority from remote files. */
export async function pullFictionalWeeklyReplica({root,create=false,receiptList,transport,now=new Date()}={}){
  check(arguments[0]&&Object.keys(arguments[0]).every(k=>['root','create','receiptList','transport','now'].includes(k)),'Weekly ciphertext retrieval accepts no private identity or cloud credentials');
  check(isAbsolute(root??'')&&resolve(root)===root&&Number.isFinite(+now)&&fictionalReplicaKind(transport?.kind),'Explicit fictional weekly pull and clock required');
  const realCloud=replicaUsesExternalCloud(transport);
  check(root!==transport.root&&!root.startsWith(transport.root+'/')&&!transport.root.startsWith(root+'/'),'Weekly copy must be independent of the replica directory');
  check(receiptList?.fixtureOnly===true&&receiptList.targetSha256===transport.targetSha256&&Array.isArray(receiptList.verifiedReceipts)&&receiptList.verifiedReceipts.length<=200,'Trusted source receipt list required');
  for(const receipt of receiptList.verifiedReceipts){validateFictionalReplicaReceipt(receipt);check(receipt.targetSha256===transport.targetSha256,'Mixed replica targets are not accepted');}
  if(create){check(await realpath(dirname(root))===dirname(root),'Weekly pull parent cannot be a link');await mkdir(root,{mode:0o700});await durable(join(root,'FICTIONAL_ONLY'),Buffer.from(WEEKLY_PULL_MARKER));await save(root,{fixtureOnly:true,format:FORMAT,targetSha256:transport.targetSha256,entries:[],retired:[]});}
  check(await realpath(root)===root&&(await boundedFile(join(root,'FICTIONAL_ONLY'),128)).toString()===WEEKLY_PULL_MARKER,'Missing dedicated fictional weekly pull marker');
  const release=await claimCoreWriter(root);
  try{
    const index=JSON.parse((await boundedFile(join(root,'WEEKLY.json'),100000)).toString()),currentWeek=weekOf(localDate(now));
    check(Object.keys(index).length===5&&index.fixtureOnly===true&&index.format===FORMAT&&index.targetSha256===transport.targetSha256&&Array.isArray(index.entries)&&index.entries.length<=200&&Array.isArray(index.retired)&&index.retired.length<=200,'Invalid weekly retrieval index');
    function validateEntry(entry){validateFictionalReplicaReceipt(entry.receipt);check(Object.keys(entry).length===4&&entry.week===weekOf(entry.receipt.date)&&entry.week<currentWeek&&entry.receipt.targetSha256===transport.targetSha256&&entry.directory===folderFor(entry.week,entry.receipt)&&/^[a-f0-9]{64}$/u.test(entry.manifestSha256??''),'Invalid weekly copy identity');}
    for(const entry of [...index.entries,...index.retired])validateEntry(entry);
    check(new Set(index.entries.map(e=>e.week)).size===index.entries.length,'Duplicate weekly retrieval slots');
    check(new Set([...index.entries,...index.retired].map(e=>e.directory)).size===index.entries.length+index.retired.length,'Active and retired weekly copies overlap');
    async function verifyLocal(entry){const path=join(root,entry.directory);check(await realpath(path)===path,'Weekly copy cannot be a link');const names=(await readdir(path)).sort();check(names.join(',')==='business-backup.age,manifest.json','Unexpected weekly copy contents');const manifest=await boundedFile(join(path,'manifest.json'),8192),bytes=await boundedFile(join(path,'business-backup.age'));check(sha256(manifest)===entry.manifestSha256&&bytes.length===entry.receipt.bytes&&sha256(bytes)===entry.receipt.sha256,'Existing weekly ciphertext copy changed');}
    async function finishRetirement(){for(const entry of index.retired){const path=join(root,entry.directory);let files;try{check(await realpath(path)===path,'Retired weekly copy cannot be a link');files=await readdir(path);}catch(error){if(error.code==='ENOENT')continue;throw error;}for(const file of files){check(['business-backup.age','manifest.json'].includes(file),'Unknown retired weekly copy file');const stat=await lstat(join(path,file));check(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1,'Retired weekly copy cannot contain links');await unlink(join(path,file));}await rmdir(path);}index.retired=[];await save(root,index);}
    await finishRetirement();for(const entry of index.entries)await verifyLocal(entry);
    const candidateWeeks=new Map();for(const receipt of receiptList.verifiedReceipts){const week=weekOf(receipt.date);check(receipt.date<=localDate(now),'Source backup date is in the future');if(week>=currentWeek)continue;const previous=candidateWeeks.get(week);if(!previous||receipt.date>previous.date||receipt.date===previous.date&&receipt.verifiedAt>previous.verifiedAt)candidateWeeks.set(week,receipt);}
    const selected=[...candidateWeeks.entries()].sort(([a],[b])=>b.localeCompare(a)).slice(0,4);let retrieved=0,replayed=0;
    for(const [week,receipt]of selected){
      const prior=index.entries.find(e=>e.week===week);if(prior&&(prior.receipt.date>receipt.date||prior.receipt.commitSha256===receipt.commitSha256)){replayed++;continue;}
      const directory=folderFor(week,receipt),path=join(root,directory),manifest=await readFictionalReplicaManifest(receipt,transport),expected=encoded(manifest),entry={week,directory,receipt:structuredClone(receipt),manifestSha256:sha256(expected)};
      let exists=false;try{await lstat(path);exists=true;}catch(error){if(error.code!=='ENOENT')throw error;}
      if(exists)await verifyLocal(entry);else await retrieveFictionalCipherReplica({receipt,transport,destination:path});
      if(prior){index.entries=index.entries.filter(e=>e.week!==week);index.retired.push(prior);}index.entries.push(entry);await save(root,index);await finishRetirement();retrieved++;
    }
    const sorted=[...index.entries].sort((a,b)=>b.week.localeCompare(a.week));if(sorted.length>4){index.entries=sorted.slice(0,4);index.retired.push(...sorted.slice(4));await save(root,index);await finishRetirement();}
    const expectedWeeks=[];for(let offset=1;offset<=4;offset++){const d=new Date(currentWeek+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-7*offset);expectedWeeks.push(d.toISOString().slice(0,10));}
    return {fixtureOnly:true,format:FORMAT,realCloud,plaintextWritten:false,privateIdentityProvided:false,retrieved,replayed,entries:structuredClone(index.entries),missingClosedWeeks:expectedWeeks.filter(w=>!index.entries.some(e=>e.week===w)),currentWeekDeferred:true};
  }finally{await release();}
}
