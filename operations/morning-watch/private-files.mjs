import {constants} from 'node:fs';
import {open,lstat,realpath,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
export const check=(value,message)=>{if(!value)throw Error(message);};
export async function privateDirectory(path){const s=await lstat(path);check(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid?.()&&(s.mode&0o077)===0,'Private directory required');return realpath(path);}
export async function privateBytes(path,max=1_000_000){const f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);try{const s=await f.stat();check(s.isFile()&&s.nlink===1&&s.uid===process.getuid?.()&&(s.mode&0o077)===0&&s.size>0&&s.size<=max,'Private regular file required');return await f.readFile();}finally{await f.close();}}
export async function syncDirectory(path){const f=await open(path,'r');try{await f.sync();}finally{await f.close();}}
export async function newPrivateFile(path,value){const f=await open(path,'wx',0o600);try{await f.writeFile(typeof value==='string'?value:JSON.stringify(value)+'\n');await f.sync();}finally{await f.close();}}
export async function replacePrivateJson(root,name,value){const temp=join(root,'.watch-'+randomUUID());try{await newPrivateFile(temp,value);await rename(temp,join(root,name));await syncDirectory(root);}finally{await unlink(temp).catch(e=>{if(e.code!=='ENOENT')throw e;});}}
