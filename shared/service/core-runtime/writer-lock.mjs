import {DatabaseSync} from 'node:sqlite';
import {lstat,open,readFile,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const absent = error => error?.code === 'ENOENT';
async function syncDirectory(path){const handle=await open(path,'r');try{await handle.sync();}finally{await handle.close();}}

/** Kernel-released exclusion protects stale metadata recovery, even after SIGKILL. */
export async function claimCoreWriter(root) {
  const guardPath=join(root,'.core-writer.sqlite'),path=join(root,'.core-writer.lock');
  try { const stat=await lstat(guardPath); if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)throw Error('Core writer guard must be a regular private file'); }
  catch(error){if(!absent(error))throw error;const file=await open(guardPath,'wx',0o600).catch(error=>{if(error.code!=='EEXIST')throw error;});await file?.close();}
  const guard=new DatabaseSync(guardPath);let held=false,lock;
  try {
    guard.exec('BEGIN EXCLUSIVE');held=true;
    if(!guard.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='writer_guard'").get()){
      guard.exec('CREATE TABLE writer_guard (singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL)');
      guard.prepare('INSERT INTO writer_guard(singleton,id) VALUES(1,?)').run(randomUUID());
      // The lease identity must survive SIGKILL, rather than roll back with its lock.
      guard.exec('COMMIT');held=false;guard.exec('BEGIN EXCLUSIVE');held=true;
    }
    const guardId=guard.prepare('SELECT id FROM writer_guard WHERE singleton=1').get()?.id;
    if(typeof guardId!=='string'||!/^[a-f0-9-]{36}$/u.test(guardId)||guard.prepare('SELECT COUNT(*) AS count FROM writer_guard').get().count!==1)throw Error('Core writer guard identity is invalid');
    try {
      const stat=await lstat(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)throw Error('Core writer metadata is invalid');
      const prior=JSON.parse(await readFile(path,'utf8'));
      if(prior.fixtureOnly!==true||!Number.isSafeInteger(prior.pid)||prior.pid<=0||typeof prior.lockId!=='string')throw Error('Core writer metadata is invalid');
      if(prior.leaseProtocol!==1||prior.guardId!==guardId){
        try {process.kill(prior.pid,0);throw Error('Core writer is already active');}
        catch(error){if(error.code!=='ESRCH')throw error;}
      }
      // A matching durable lease identity plus this exclusive lock proves release,
      // including PID reuse and a restarted container whose new process is PID 1.
      // Unknown legacy owners and a replaced guard still require the PID check.
      await unlink(path);
    } catch(error){if(!absent(error))throw error;}
    const owner={fixtureOnly:true,pid:process.pid,lockId:randomUUID(),leaseProtocol:1,guardId};
    lock=await open(path,'wx',0o600);await lock.writeFile(JSON.stringify(owner));await lock.sync();await syncDirectory(root);
    let closed=false;
    return async()=>{
      if(closed)return;
      const current=JSON.parse(await readFile(path,'utf8'));if(current.lockId!==owner.lockId)throw Error('Core writer ownership changed');
      await lock.close();await unlink(path);await syncDirectory(root);guard.exec('ROLLBACK');guard.close();closed=true;
    };
  } catch(error){
    await lock?.close();if(held)guard.exec('ROLLBACK');guard.close();
    const failure=Error('Core writer could not acquire its exclusive lock',{cause:error});
    if(!held)failure.code='EEXIST'; // Preserve the file-host's existing busy contract.
    throw failure;
  }
}
