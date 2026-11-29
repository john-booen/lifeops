import {open,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {dirname,basename,resolve,join} from 'node:path';
import {serverProviderConfiguration,serverModelApiKey} from './server-provider-config.mjs';
export const SERVER_MODEL_SETTINGS_MARKER='LIFEOPS_FICTIONAL_SERVER_MODEL_V1\n';
const check=(value,message)=>{if(!value)throw Error(message);};
async function privateText(path,max){const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);try{const stat=await file.stat();check(stat.isFile()&&stat.nlink===1&&stat.uid===process.getuid?.()&&(stat.mode&0o077)===0&&stat.size>0&&stat.size<=max,'Model settings require bounded owner-only regular files');return await file.readFile('utf8');}finally{await file.close();}}
/** Literal one-variable env file, never shell evaluation or process.env mutation. */
export async function loadFictionalServerModelSettings(path){
 path=resolve(path);const root=dirname(path);check(basename(path)==='model.json'&&await realpath(root)===root,'Model settings require model.json in a dedicated real directory');
 check(await privateText(join(root,'FICTIONAL_ONLY'),128)===SERVER_MODEL_SETTINGS_MARKER,'Model settings lack their explicit fictional marker');
 let input;try{input=JSON.parse(await privateText(path,12000));}catch{throw Error('Server model JSON is invalid or not private; no excerpt is reported');}
 const configuration=serverProviderConfiguration(input);let env;try{env=await privateText(join(root,'env'),8400);}catch{throw Error('Server model env file is missing or not private');}
 const match=/^LIFEOPS_MODEL_API_KEY=([^\r\n]+)\r?\n?$/u.exec(env);check(match,'Server model env must contain only its literal API key; no excerpt is reported');
 const apiKey=serverModelApiKey(match[1]);return{configuration,apiKey,...(configuration.loopbackCertificate?{fixtureCa:await privateText(join(root,'fixture-ca.pem'),65536)}:{})};
}
