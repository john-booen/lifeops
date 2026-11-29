import {mkdir,mkdtemp,lstat,rename,rm,rmdir,open} from 'node:fs/promises';
import {dirname,basename,join,resolve} from 'node:path';
import {privateDirectory,syncDirectory} from '../morning-watch/private-files.mjs';
export {syncDirectory};
/** Ciphertext and signing keys must retain their original bytes. */
export async function newPrivateFile(path,value){
 const f=await open(path,'wx',0o600);
 try{await f.writeFile(Buffer.isBuffer(value)||typeof value==='string'?value:JSON.stringify(value)+'\n');await f.sync();}finally{await f.close();}
}
/** Reserve a new target; never replace even an existing empty user directory. */
export async function publishNewDirectory(path,write){
 const parent=await privateDirectory(dirname(resolve(path))),destination=join(parent,basename(path));
 await mkdir(destination,{mode:0o700});const reservation=await lstat(destination);let stage,published=false;
 try{stage=await mkdtemp(join(parent,'.offline-recovery-'));await write(stage);await syncDirectory(stage);const current=await lstat(destination);if(current.ino!==reservation.ino||current.dev!==reservation.dev||!current.isDirectory())throw Error('Reserved destination changed');await rename(stage,destination);stage=undefined;published=true;await syncDirectory(parent);return destination;
 }finally{if(stage)await rm(stage,{recursive:true,force:true});if(!published)try{const current=await lstat(destination);if(current.ino===reservation.ino&&current.dev===reservation.dev)await rmdir(destination);}catch(e){if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code))throw e;}}
}
