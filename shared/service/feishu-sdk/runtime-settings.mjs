import {open,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {dirname,join,resolve,basename} from 'node:path';

export const SDK_RUNTIME_MARKER='LIFEOPS_FICTIONAL_SDK_RUNTIME_V1\n';
const check=(value,message)=>{if(!value)throw Error(message);};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&Object.keys(value).every(key=>keys.includes(key));

export function fictionalSdkConfiguration(input){
 check(exact(input,['fixtureOnly','enabled','origin','pairs','monthlyApiBudget'])&&input.fixtureOnly===true&&input.enabled===true,'SDK runtime requires explicit fictional settings; credentials and live applications are not accepted');
 let url;try{url=new URL(input.origin);}catch{throw Error('Invalid fictional SDK origin');}
 check(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.port&&url.pathname==='/'&&!url.username&&!url.password&&!url.search&&!url.hash,'SDK transport must be an explicit loopback fixture origin');
 check(Array.isArray(input.pairs)&&input.pairs.length>=1&&input.pairs.length<=3,'One to three fictional sender/chat pairs are required');
 const pairs=input.pairs.map(pair=>{
  check(exact(pair,['actorId','chatId','client'])&&pair.client==='phone'&&[pair.actorId,pair.chatId].every(value=>typeof value==='string'&&/^fictional-[A-Za-z0-9-]{1,110}$/u.test(value)),'Invalid fictional sender/chat pair');
  return structuredClone(pair);
 }).sort((a,b)=>a.actorId.localeCompare(b.actorId)||a.chatId.localeCompare(b.chatId));
 check(new Set(pairs.map(pair=>pair.actorId)).size===pairs.length,'A fictional actor must have one explicit chat binding');
 check(Number.isSafeInteger(input.monthlyApiBudget)&&input.monthlyApiBudget>=1&&input.monthlyApiBudget<=1000000,'Invalid explicit project API budget');
 return{fixtureOnly:true,enabled:true,origin:url.origin,pairs,monthlyApiBudget:input.monthlyApiBudget};
}

async function privateFile(path,limit){
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const stat=await file.stat();check(stat.isFile()&&stat.nlink===1&&(stat.mode&0o077)===0&&stat.uid===process.getuid?.()&&stat.size>0&&stat.size<=limit,'SDK settings and signing key must be bounded owner-only regular files');return await file.readFile();}finally{await file.close();}
}

/** Configuration and its independently stored transport key never enter stdout. */
export async function loadFictionalSdkSettings(path){
 path=resolve(path);const root=dirname(path);
 check(basename(path)==='channel.json'&&await realpath(root)===root,'SDK settings need a dedicated real directory and channel.json');
 check((await privateFile(join(root,'FICTIONAL_ONLY'),128)).toString()===SDK_RUNTIME_MARKER,'SDK settings lack their dedicated fictional marker');
 let value;try{value=JSON.parse((await privateFile(path,12000)).toString());}catch{throw Error('SDK settings are invalid or not private; no input excerpt is reported');}
 const configuration=fictionalSdkConfiguration(value),signingKey=await privateFile(join(root,'signing.key'),32);
 check(signingKey.length===32,'An independent 32-byte transport signing key is required');
 return{configuration,signingKey};
}
