import {spawn} from 'node:child_process';
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
export const AGE_VERSION='v1.3.2',MAX_BYTES=128_000_000;
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export const check=(value,message)=>{if(!value)throw Error(message);};
export async function boundedFile(path,limit=MAX_BYTES){
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);try{const stat=await file.stat();check(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<=limit,'Expected a bounded regular archive file');return await file.readFile();}finally{await file.close();}
}
export async function runAge(tool,args,input=Buffer.alloc(0)){
 check(typeof tool?.path==='string'&&tool.path.startsWith('/')&&/^[a-f0-9]{64}$/u.test(tool.sha256??'')&&tool.version===AGE_VERSION,'A pinned age executable is required');
 check(sha256(await boundedFile(tool.path))===tool.sha256,'age executable differs from the pinned digest');
 const run=(arguments_,bytes)=>new Promise((resolve,reject)=>{
  const child=spawn(tool.path,arguments_,{stdio:['pipe','pipe','pipe']}),chunks=[];let length=0,settled=false;
  const timer=setTimeout(()=>child.kill('SIGKILL'),30000);
  child.stdout.on('data',chunk=>{length+=chunk.length;if(length>MAX_BYTES)child.kill('SIGKILL');else chunks.push(chunk);});child.stderr.resume();child.stdin.on('error',()=>{});
  child.once('error',()=>{settled=true;clearTimeout(timer);reject(Error('age could not start'));});
  child.once('close',code=>{clearTimeout(timer);if(settled)return;code===0&&length<=MAX_BYTES?resolve(Buffer.concat(chunks)):reject(Error('age operation failed; no successful archive or restore was reported'));});child.stdin.end(bytes);
 });
 const version=(await run(['--version'],Buffer.alloc(0))).toString().trim();check(version===AGE_VERSION,'Unexpected age version');return run(args,input);
}
