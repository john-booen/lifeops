import {readFile,lstat,open,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {claimCoreWriter} from './core-runtime/writer-lock.mjs';
import {CommandError} from './command-error.mjs';

async function syncDirectory(folder){const file=await open(folder,'r');try{await file.sync();}finally{await file.close();}}

/** The same kernel-released lease protects the shared envelope and the core vault. */
export async function claimSharedWriter(folder){
 let release;
 try{release=await claimCoreWriter(folder);}
 catch(error){if(error.code==='EEXIST')throw new CommandError('已有共享服务处理此虚构库',409);throw error;}
 const path=join(folder,'WRITER.json');let lock;
 try{
  const lease=JSON.parse(await readFile(join(folder,'.core-writer.lock'),'utf8'));
  try{
   const stat=await lstat(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)throw new CommandError('处理端锁无效',409);
   const prior=JSON.parse(await readFile(path,'utf8'));
   if(!Number.isSafeInteger(prior.pid)||prior.pid<=0||typeof prior.token!=='string')throw new CommandError('处理端锁无效',409);
   // Only our durable matching identity plus the exclusive guard proves death.
   // A live unknown legacy owner or a replaced guard is never cleared by PID reuse.
   if(prior.leaseProtocol!==1||prior.guardId!==lease.guardId){
    let absent=false;
    try{process.kill(prior.pid,0);}catch(error){if(error.code==='ESRCH')absent=true;else if(error.code!=='EPERM')throw error;}
    if(!absent)throw new CommandError('已有共享服务处理此虚构库',409);
   }
   await unlink(path);
  }catch(error){if(error.code!=='ENOENT')throw error;}
  const owner={pid:process.pid,token:randomUUID(),leaseProtocol:1,guardId:lease.guardId};
  lock=await open(path,'wx',0o600);await lock.writeFile(JSON.stringify(owner));await lock.sync();await syncDirectory(folder);
  let closed=false;
  return async()=>{
   if(closed)return;
   const current=JSON.parse(await readFile(path,'utf8'));
   if(current.token!==owner.token)throw new CommandError('处理端锁已变化',409);
   await lock.close();await unlink(path);await syncDirectory(folder);await release();closed=true;
  };
 }catch(error){await lock?.close();await release();throw error;}
}
