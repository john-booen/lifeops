import {mkdir,open,realpath} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {makeFictionalChannelBackup} from '../feishu-fictional/backup.mjs';
import {AGE_VERSION,MAX_BYTES,check,sha256,runAge} from './age-process.mjs';
export const ENCRYPTED_FORMAT='lifeops-fictional-channel-age-v1';
async function durable(path,bytes){const file=await open(path,'wx',0o600);try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}}

/** Server-side input is a public recipient only. Plain business bytes go to
 * age's stdin; only ciphertext and a non-content receipt reach the directory. */
export async function sealFictionalChannelBackup(service,queue,{directory,recipient,ageTool}={}){
 check(typeof directory==='string'&&directory.startsWith('/'),'An explicit absolute archive directory is required');
 check(typeof recipient==='string'&&/^age1[0-9a-z]{58}$/u.test(recipient),'One age X25519 public recipient is required');
 check(arguments[2]&&Object.keys(arguments[2]).every(key=>['directory','recipient','ageTool'].includes(key)),'Encryption accepts no private identity or other options');
 const backup=await makeFictionalChannelBackup(service,queue),plain=Buffer.from(JSON.stringify(backup)+'\n');check(plain.length<MAX_BYTES-1000000,'Fictional backup exceeds encryption bound');
 const ciphertext=await runAge(ageTool,['--encrypt','--recipient',recipient],plain),header=Buffer.from('age-encryption.org/v1\n');check(ciphertext.subarray(0,header.length).equals(header),'Expected a standard age archive');
 directory=resolve(directory);check(await realpath(dirname(directory))===dirname(directory),'Archive parent cannot be a symbolic link');
 await mkdir(directory,{mode:0o700}); // Never overwrite an earlier archive, even an empty directory.
 const manifest={format:ENCRYPTED_FORMAT,fixtureOnly:true,createdAt:new Date().toISOString(),file:'business-backup.age',bytes:ciphertext.length,sha256:sha256(ciphertext),ageVersion:AGE_VERSION,ageToolSha256:ageTool.sha256,recipientSha256:sha256(recipient)};
 await durable(join(directory,manifest.file),ciphertext);await durable(join(directory,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
 const handle=await open(directory,'r');try{await handle.sync();}finally{await handle.close();}
 const parent=await open(dirname(directory),'r');try{await parent.sync();}finally{await parent.close();}
 return{directory,...manifest,plaintextWritten:false,privateIdentityProvided:false,cloudUploaded:false};
}
