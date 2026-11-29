import {mkdir,readdir,realpath,lstat,open,rename,unlink,rmdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {claimCoreWriter} from '../core-runtime/writer-lock.mjs';
import {sealFictionalChannelBackup,ENCRYPTED_FORMAT} from './seal.mjs';
import {check,sha256,boundedFile} from './age-process.mjs';
export const ENCRYPTED_BACKUP_MARKER='LIFEOPS_FICTIONAL_ENCRYPTED_BACKUPS_V1\n';
const MARKER=ENCRYPTED_BACKUP_MARKER,namePattern=/^backup-(\d{4}-\d{2}-\d{2})-[a-f0-9-]{36}$/u;
const dateValid=date=>/^\d{4}-\d{2}-\d{2}$/u.test(date)&&Number.isFinite(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;
const monday=date=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return d.toISOString().slice(0,10);};
/** Missing calendar days remain missing. Weekly copies reference the last
 * successful encrypted archive in each week, independently of daily slots. */
export function encryptedRetentionPlan(entries){
 check(Array.isArray(entries)&&entries.every(row=>dateValid(row.date)&&typeof row.name==='string')&&new Set(entries.map(row=>row.name)).size===entries.length,'Invalid encrypted archive catalog');
 const sorted=[...entries].sort((a,b)=>b.date.localeCompare(a.date)||b.name.localeCompare(a.name));
 const daily=[],weekly=[],days=new Set(),weeks=new Set();
 for(const row of sorted){if(!days.has(row.date)&&daily.length<7){daily.push(row.name);days.add(row.date);}const week=monday(row.date);if(!weeks.has(week)&&weekly.length<4){weekly.push(row.name);weeks.add(week);}}
 const keep=new Set([...daily,...weekly]);return{daily,weekly,keep:[...keep],obsolete:sorted.filter(row=>!keep.has(row.name)).map(row=>row.name)};
}
async function durable(path,bytes){const file=await open(path,'wx',0o600);try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}}
async function sync(root){const file=await open(root,'r');try{await file.sync();}finally{await file.close();}}
async function resultFile(root,result){const temp=join(root,'.result-'+randomUUID());await durable(temp,JSON.stringify(result,null,2)+'\n');await rename(temp,join(root,'LAST_RESULT.json'));await sync(root);}
async function archives(root){
 const result=[];result.incomplete=[];result.retired=[];
 for(const name of await readdir(root)){
  if(['FICTIONAL_ONLY','.core-writer.sqlite','.core-writer.sqlite-journal','.core-writer.lock','LAST_RESULT.json'].includes(name))continue;
  if(/^\.result-[a-f0-9-]{36}$/u.test(name)){const stat=await lstat(join(root,name));check(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size<=65536,'Invalid temporary receipt; nothing pruned');continue;}
  if(name.startsWith('.retired-')&&namePattern.test(name.slice(9))){const directory=join(root,name),stat=await lstat(directory);check(stat.isDirectory()&&!stat.isSymbolicLink()&&await realpath(directory)===directory,'Invalid retired archive');for(const file of await readdir(directory)){check(['business-backup.age','manifest.json'].includes(file),'Unknown retired archive contents; nothing pruned');await boundedFile(join(directory,file));}result.retired.push(name);continue;}
  const match=namePattern.exec(name);check(match&&dateValid(match[1]),'Unknown file in the dedicated encrypted backup root; nothing pruned');const directory=join(root,name),stat=await lstat(directory);check(stat.isDirectory()&&!stat.isSymbolicLink()&&await realpath(directory)===directory,'Archive directory cannot be a link');
  const names=(await readdir(directory)).sort().join(',');if(names===''||names==='business-backup.age'){result.incomplete.push(name);continue;}
  check(names==='business-backup.age,manifest.json','Unexpected archive contents; nothing pruned');const manifest=JSON.parse((await boundedFile(join(directory,'manifest.json'),8192)).toString());
  check(manifest.format===ENCRYPTED_FORMAT&&manifest.fixtureOnly===true&&manifest.file==='business-backup.age','Unknown archive format; nothing pruned');const bytes=await boundedFile(join(directory,manifest.file));check(bytes.length===manifest.bytes&&sha256(bytes)===manifest.sha256,'Encrypted archive changed; nothing pruned');
  result.push({name,date:match[1],sha256:manifest.sha256,recipientSha256:manifest.recipientSha256,bytes:manifest.bytes});
 }
 return result;
}
async function prune(root,rows,policy){
 const retired=[...rows.retired];
 for(const name of policy.obsolete){const target='.retired-'+name;await rename(join(root,name),join(root,target));await sync(root);retired.push(target);}
 for(const name of retired){const path=join(root,name);for(const file of await readdir(path)){check(['business-backup.age','manifest.json'].includes(file),'Unexpected retired archive contents');await unlink(join(path,file));}await rmdir(path);}await sync(root);
}
/** Local fixture runner only. No upload adapter, device credential, or private
 * identity is accepted. A failed new backup never triggers retention. */
export async function runFictionalEncryptedBackup(service,queue,{root,recipient,ageTool,create=false,now=new Date(),beforePrune}={}){
 check(beforePrune===undefined||typeof beforePrune==='function','Invalid encrypted archive staging hook');
 check(typeof root==='string'&&root.startsWith('/')&&Number.isFinite(+now),'Explicit fictional backup root and clock required');root=resolve(root);
 if(create){await mkdir(root,{mode:0o700});await durable(join(root,'FICTIONAL_ONLY'),MARKER);await sync(root);}
 check(await realpath(root)===root&&(await boundedFile(join(root,'FICTIONAL_ONLY'),128)).toString()===MARKER,'Missing dedicated fictional encrypted backup marker');
 const release=await claimCoreWriter(root),at=now.toISOString(),date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(now);let sealed;
 try{
  let rows=await archives(root);check(rows.every(row=>row.date<=date),'Backup clock moved before an existing archive; nothing pruned');const existing=rows.find(row=>row.date===date);
  if(existing){check(existing.recipientSha256===sha256(recipient),'Existing daily backup has a different recipient');sealed=existing;const result={fixtureOnly:true,status:'replayed',at,date,archive:existing.name,sha256:existing.sha256,policy:encryptedRetentionPlan(rows),retainedIncompleteArchives:rows.incomplete,cloudUploaded:false,cleanupComplete:false};await resultFile(root,result);if(beforePrune)for(const row of rows)await beforePrune(join(root,row.name));await prune(root,rows,result.policy);result.cleanupComplete=true;await resultFile(root,result);return result;}
  await resultFile(root,{fixtureOnly:true,status:'preparing',at,date,priorLastSuccess:rows.sort((a,b)=>b.date.localeCompare(a.date))[0]??null,cloudUploaded:false});
  const name='backup-'+date+'-'+randomUUID();sealed=await sealFictionalChannelBackup(service,queue,{directory:join(root,name),recipient,ageTool});rows=await archives(root);const policy=encryptedRetentionPlan(rows);
  const receipt={fixtureOnly:true,status:'encrypted',at,date,archive:name,sha256:sealed.sha256,policy,retainedIncompleteArchives:rows.incomplete,cloudUploaded:false,cleanupComplete:false};await resultFile(root,receipt);
  if(beforePrune)for(const row of rows)await beforePrune(join(root,row.name));
  await prune(root,rows,policy);
  receipt.cleanupComplete=true;await resultFile(root,receipt);return receipt;
 }catch(error){await resultFile(root,{fixtureOnly:true,status:sealed?'encrypted-cleanup-pending':'failed',at,date,...(sealed?{sha256:sealed.sha256}:{}),reason:sealed?'Encrypted archive saved; retention needs attention':'No new encrypted archive was promoted; older backups retained',cloudUploaded:false});throw error;}
 finally{await release();}
}

/** Populate a newly enabled ciphertext outbox before the scheduler can regard
 * an existing daily archive as up to date. All source archives remain untouched. */
export async function stageRetainedFictionalEncryptedArchives(root,stage){
 check(typeof stage==='function'&&await realpath(root)===resolve(root)&&(await boundedFile(join(root,'FICTIONAL_ONLY'),128)).toString()===MARKER,'Marked encrypted archives and a staging callback are required');
 const release=await claimCoreWriter(root);try{const rows=await archives(root);for(const row of rows)await stage(join(root,row.name));return {fixtureOnly:true,staged:rows.length};}finally{await release();}
}
