import{validatePairingReceipt}from'./pairing-protocol.mjs';
import {open,realpath} from 'node:fs/promises';import{constants}from'node:fs';import{dirname,basename,resolve,join}from'node:path';
import{fictionalSdkConfiguration}from'./runtime-settings.mjs';
export const CONFIGURED_APP_MARKER='LIFEOPS_FICTIONAL_CONFIGURED_FEISHU_V1\n';
const check=(v,m)=>{if(!v)throw Error(m);};
export function configuredAppConfiguration(input){
 const fields=['fixtureOnly','enabled','transport','origin','externalProcessingAccepted','appId','tenantKey','pairs','monthlyApiBudget','pairingReceipt'];
 check(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>fields.includes(k))&&input.fixtureOnly===true&&input.enabled===true,'Configured app needs explicit fictional data scope; unknown settings are refused');
 check(['loopback','feishu'].includes(input.transport)&&input.externalProcessingAccepted===(input.transport==='feishu'),'Select an explicit transport and its external-processing setting');
 check(/^cli_[a-fA-F0-9]{16}$/u.test(input.appId??'')&&/^[A-Za-z0-9_-]{1,128}$/u.test(input.tenantKey??''),'Invalid app or tenant identity');
 check(Array.isArray(input.pairs)&&input.pairs.length>=1&&input.pairs.length<=3,'Explicit personal sender/chat pairs are required');
 for(const pair of input.pairs)check(pair&&Object.keys(pair).sort().join(',')==='actorId,chatId,client,openChatId,openId'&&/^ou_[A-Za-z0-9_-]{1,128}$/u.test(pair.openId??'')&&/^oc_[A-Za-z0-9_-]{1,128}$/u.test(pair.openChatId??''),'Invalid configured platform pair');
 const canonical=input.pairs.map(({actorId,chatId,client})=>({actorId,chatId,client}));
 const base=fictionalSdkConfiguration({fixtureOnly:true,enabled:true,origin:input.transport==='loopback'?input.origin:'http://127.0.0.1:1',pairs:canonical,monthlyApiBudget:input.monthlyApiBudget});
 check(input.transport==='loopback'||input.origin===undefined,'Live platform transport cannot replace the official API origin');
 check(new Set(input.pairs.map(pair=>pair.openId)).size===input.pairs.length,'A platform sender needs one paired chat');
 return{fixtureOnly:true,enabled:true,transport:input.transport,externalProcessingAccepted:input.externalProcessingAccepted,appId:input.appId,tenantKey:input.tenantKey,pairs:base.pairs.map(pair=>({...pair,openId:input.pairs.find(row=>row.actorId===pair.actorId).openId,openChatId:input.pairs.find(row=>row.actorId===pair.actorId).openChatId})),monthlyApiBudget:base.monthlyApiBudget,...(input.pairingReceipt===undefined?{}:{pairingReceipt:validatePairingReceipt(input.pairingReceipt)}),...(input.transport==='loopback'?{origin:base.origin}:{})};
}
export function configuredAppSecret(config,value){check(typeof value==='string'&&/^[A-Za-z0-9._~+/-]{16,512}$/u.test(value),'Invalid app secret; contents are not reported');check(config.transport!=='loopback'||value.startsWith('fictional-'),'Loopback app transport only accepts a fictional test secret');return value;}
async function privateFile(path,max){const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);try{const s=await file.stat();check(s.isFile()&&s.nlink===1&&s.uid===process.getuid?.()&&(s.mode&0o077)===0&&s.size>0&&s.size<=max,'Configured app inputs must be bounded owner-only regular files');return await file.readFile();}finally{await file.close();}}
export async function loadConfiguredAppSettings(path){
 path=resolve(path);const root=dirname(path);check(basename(path)==='app.json'&&await realpath(root)===root,'Configured app requires app.json in a dedicated real directory');check((await privateFile(join(root,'FICTIONAL_ONLY'),128)).toString()===CONFIGURED_APP_MARKER,'Configured app settings lack their fictional marker');
 let input;try{input=JSON.parse((await privateFile(path,16000)).toString());}catch{throw Error('Configured app JSON is invalid or not private; no excerpt is reported');}
 const configuration=configuredAppConfiguration(input),env=(await privateFile(join(root,'env'),1024)).toString(),match=/^FEISHU_APP_SECRET=([^\r\n]+)\r?\n?$/u.exec(env);check(match,'Configured app env needs one literal secret; no excerpt is reported');const appSecret=configuredAppSecret(configuration,match[1]),signingKey=await privateFile(join(root,'signing.key'),32);check(signingKey.length===32,'Configured app needs an independent 32-byte signing key');return{configuration,appSecret,signingKey};
}
