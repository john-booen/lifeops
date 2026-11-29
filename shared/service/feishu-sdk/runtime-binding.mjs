import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {fictionalSdkConfiguration} from './runtime-settings.mjs';
import {historyDigest} from '../history.mjs';

const check=(value,message)=>{if(!value)throw Error(message);};
export function validateFictionalSdkBinding(binding){
 const fields=binding?.format>=2?'fixtureOnly,format,pairs,platformIdentitySha256,signingKeySha256':'fixtureOnly,format,pairs,signingKeySha256';
 check(binding&&Object.keys(binding).sort().join(',')===fields&&binding.fixtureOnly===true&&[1,2,3,4].includes(binding.format)&&/^[a-f0-9]{64}$/u.test(binding.signingKeySha256??'')&&(binding.format===1||/^[a-f0-9]{64}$/u.test(binding.platformIdentitySha256??'')),'Invalid fictional SDK identity binding');
 const pairs=fictionalSdkConfiguration({fixtureOnly:true,enabled:true,origin:'http://127.0.0.1:1',pairs:binding.pairs,monthlyApiBudget:10000}).pairs;
 check(historyDigest(pairs)===historyDigest(binding.pairs),'SDK binding pairs are not canonical');return structuredClone(binding);
}
export function fictionalSdkBinding(config,key){return validateFictionalSdkBinding({fixtureOnly:true,format:1,pairs:config.pairs,signingKeySha256:createHash('sha256').update(key).digest('hex')});}
export async function loadFictionalSdkBinding(folder){
 let file;try{file=await open(join(folder,'SDK_BINDING.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);}catch(error){if(error.code==='ENOENT')return undefined;throw error;}
 try{const stat=await file.stat();check(stat.isFile()&&stat.nlink===1&&(stat.mode&0o077)===0&&stat.uid===process.getuid?.()&&stat.size>0&&stat.size<=12000,'SDK queue binding must be a private regular file');let value;try{value=JSON.parse(await file.readFile('utf8'));}catch{throw Error('Retained SDK binding is invalid');}return validateFictionalSdkBinding(value);}finally{await file.close();}
}
export async function retainFictionalSdkBinding(folder,input){
 const binding=validateFictionalSdkBinding(input);let file;try{file=await open(join(folder,'SDK_BINDING.json'),'wx',0o600);}catch(error){if(error.code!=='EEXIST')throw error;}
 if(file){try{await file.writeFile(JSON.stringify(binding)+'\n');await file.sync();}finally{await file.close();}const directory=await open(folder,'r');try{await directory.sync();}finally{await directory.close();}}
 check(historyDigest(await loadFictionalSdkBinding(folder))===historyDigest(binding),'SDK actor/chat or signing key changed; retained queue is not rebound implicitly');
}
