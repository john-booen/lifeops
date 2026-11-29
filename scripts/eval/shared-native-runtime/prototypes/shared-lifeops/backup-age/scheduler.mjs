import {lstat,realpath} from 'node:fs/promises';
import {join,isAbsolute,resolve} from 'node:path';
import {runFictionalEncryptedBackup,ENCRYPTED_BACKUP_MARKER} from './retention.mjs';
import {ENCRYPTED_FORMAT} from './seal.mjs';
import {check,boundedFile,sha256} from './age-process.mjs';

const dateOf=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(now);
const hourOf=now=>Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',hourCycle:'h23'}).format(now));
const statuses=new Set(['encrypted','replayed','preparing','failed','encrypted-cleanup-pending']);
const validDate=date=>/^\d{4}-\d{2}-\d{2}$/u.test(date)&&Number.isFinite(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;
async function lastReceipt(root){
 try{
  const receipt=JSON.parse((await boundedFile(join(root,'LAST_RESULT.json'),65536)).toString());
  check(receipt.fixtureOnly===true&&statuses.has(receipt.status)&&validDate(receipt.date)&&Number.isFinite(Date.parse(receipt.at)),'Invalid backup receipt; preserve existing archives');
  return receipt;
 }catch(error){if(error.code==='ENOENT')return null;throw error;}
}

/** Scheduling never invents missing daily copies. The backup operation itself
 * owns exclusion, encryption, successful-day deduplication and retention. */
export function createFictionalBackupSchedule({fixtureOnly,root,execute,readReceipt=()=>lastReceipt(root),now=()=>new Date(),pollMs=60000,retryMs=15*60000}={}){
 check(fixtureOnly===true&&isAbsolute(root??'')&&typeof execute==='function','Explicit fictional backup schedule required');
 check(Number.isSafeInteger(pollMs)&&pollMs>=10&&pollMs<=60000&&Number.isSafeInteger(retryMs)&&retryMs>=1000,'Invalid backup schedule intervals');
 let timer,running=false,stopped=false,inFlight=null,nextAttempt=0,state={fixtureOnly:true,phase:'idle',cloudUploaded:false};
 const status=()=>structuredClone(state);
 const tick=()=>{
  if(stopped)return Promise.resolve(status());
  if(inFlight)return inFlight;
  inFlight=(async()=>{
   const clock=new Date(now());check(Number.isFinite(+clock),'Invalid backup scheduler clock');const date=dateOf(clock),at=clock.toISOString();
   try{
    const previous=await readReceipt();
    check(!previous||previous.date<=date,'Backup scheduler clock precedes an existing receipt');
    if(hourOf(clock)<3){state={fixtureOnly:true,phase:'waiting-for-daily-time',date,cloudUploaded:false};return status();}
    if(previous?.date===date&&['encrypted','replayed'].includes(previous.status)&&previous.cleanupComplete===true){
     state={fixtureOnly:true,phase:'up-to-date',date,archive:previous.archive,sha256:previous.sha256,lastSuccessAt:previous.at,cloudUploaded:false};return status();
    }
    const interrupted=previous?.date===date&&!previous.cleanupComplete?Date.parse(previous.at)+retryMs:0;
    if(+clock<Math.max(nextAttempt,interrupted)){state={fixtureOnly:true,phase:'retry-wait',date,nextAttemptAt:new Date(Math.max(nextAttempt,interrupted)).toISOString(),cloudUploaded:false};return status();}
    if(stopped){state={...state,phase:'stopped'};return status();}
    state={fixtureOnly:true,phase:'running',date,startedAt:at,cloudUploaded:false};
    const receipt=await execute(clock);
    check(receipt.fixtureOnly===true&&receipt.date===date&&['encrypted','replayed'].includes(receipt.status)&&receipt.cleanupComplete===true,'Backup operation did not complete encryption and retention');
    nextAttempt=0;state={fixtureOnly:true,phase:'completed',date,archive:receipt.archive,sha256:receipt.sha256,lastSuccessAt:receipt.at,cloudUploaded:false};return status();
   }catch(error){nextAttempt=+clock+retryMs;state={fixtureOnly:true,phase:'failed',date,failedAt:at,nextAttemptAt:new Date(nextAttempt).toISOString(),reason:'备份尚未完成，原密文保留，稍后重试',cloudUploaded:false};throw error;}
  })().finally(()=>{inFlight=null;});
  return inFlight;
 };
 const cycle=async()=>{try{await tick();}catch{}if(!stopped)timer=setTimeout(cycle,pollMs);};
 return{status,tick,start(){check(!stopped,'Backup scheduler already stopped');if(!running){running=true;void cycle();}return this;},async stop(){stopped=true;clearTimeout(timer);await inFlight?.catch(()=>{});return status();}};
}

/** Public-key-only adapter. It does not register an OS job, upload ciphertext,
 * read credentials, accept private identities, or start itself implicitly. */
export function createFictionalEncryptedBackupScheduler(service,queue,options={}){
 const allowed=new Set(['fixtureOnly','root','recipient','ageTool','create','now','pollMs','retryMs','beforePrune']);
 check(Object.keys(options).every(key=>allowed.has(key)),'Backup scheduler accepts no private identity or upload configuration');
 const {root,recipient,ageTool,create=false,beforePrune,...schedule}=options;
 check(beforePrune===undefined||typeof beforePrune==='function','Invalid encrypted archive staging hook');
 check(typeof recipient==='string'&&typeof ageTool?.path==='string','Pinned age tool and recipient required');
 const readReceipt=async()=>{
  try{await lstat(root);}catch(error){if(error.code==='ENOENT')return null;throw error;}
  check(await realpath(root)===resolve(root)&&(await boundedFile(join(root,'FICTIONAL_ONLY'),128)).toString()===ENCRYPTED_BACKUP_MARKER,'Missing dedicated fictional encrypted backup marker');
  const r=await lastReceipt(root);
  if(r&&['encrypted','replayed'].includes(r.status)&&r.cleanupComplete===true){
   check(new RegExp('^backup-'+r.date+'-[a-f0-9-]{36}$','u').test(r.archive),'Invalid successful backup reference');
   const directory=join(root,r.archive);check(await realpath(directory)===directory,'Backup archive cannot be a symbolic link');
   const manifest=JSON.parse((await boundedFile(join(directory,'manifest.json'),8192)).toString()),bytes=await boundedFile(join(directory,'business-backup.age'));
   check(manifest.fixtureOnly===true&&manifest.format===ENCRYPTED_FORMAT&&manifest.file==='business-backup.age'&&manifest.recipientSha256===sha256(recipient)&&manifest.bytes===bytes.length&&manifest.sha256===r.sha256&&sha256(bytes)===r.sha256,'Successful backup receipt does not match its encrypted archive');
  }
  return r;
 };
 return createFictionalBackupSchedule({...schedule,root,readReceipt,execute:async clock=>{
  let absent=false;try{await lstat(root);}catch(error){if(error.code==='ENOENT')absent=true;else throw error;}
  return runFictionalEncryptedBackup(service,queue,{root,recipient,ageTool,create:create&&absent,now:clock,beforePrune});
 }});
}
