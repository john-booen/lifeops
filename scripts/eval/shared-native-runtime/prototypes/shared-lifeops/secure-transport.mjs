import {CORE_TLS_MARKER,CORE_MARKERS} from './core-markers.mjs';
import {isIP} from 'node:net';
import {X509Certificate,createPrivateKey,randomUUID} from 'node:crypto';import {createSecureContext} from 'node:tls';
import {readFile,lstat,realpath,open,rename,unlink} from 'node:fs/promises';import {resolve,dirname,join,basename} from 'node:path';
const check=(value,message)=>{if(!value)throw Error(message);};
const optionsKeys=new Set(['key','cert']);
/** Only certificate/key data are accepted; callers cannot turn off TLS validation or add key logging. */
export function fictionalTlsOptions(input,endpointName='127.0.0.1'){
 if(input===undefined)return undefined;
 try{check(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===2&&Object.keys(input).every(key=>optionsKeys.has(key)),'TLS字段无效');check(typeof input.key==='string'&&input.key.length<=65536&&typeof input.cert==='string'&&input.cert.length<=65536,'TLS内容无效');const cert=new X509Certificate(input.cert),key=createPrivateKey(input.key);check(cert.checkPrivateKey(key)&&(isIP(endpointName)?cert.checkIP(endpointName)===endpointName:cert.checkHost(endpointName,{wildcards:false})===endpointName),'TLS证书或私钥不匹配');const now=Date.now();check(Date.parse(cert.validFrom)<=now&&Date.parse(cert.validTo)>now,'TLS证书不在有效期');const options={key:input.key,cert:input.cert,minVersion:'TLSv1.2'};createSecureContext(options);return options;
 }catch{throw Error('虚构HTTPS证书或私钥无效，请在本机插件设置核对');}
}
async function plainFile(path,max){const stat=await lstat(path);check(stat.isFile()&&!stat.isSymbolicLink()&&await realpath(path)===path&&stat.size<=max,'本机接入配置路径无效');return {stat,body:await readFile(path,'utf8')};}
/** TLS secrets live only in a marked fictional vault's local plugin settings. */
export async function loadFictionalTlsSettings(path,endpointName='127.0.0.1'){
 path=resolve(path);const plugin=dirname(path);check(['data.json','fictional-tls.json'].includes(basename(path))&&plugin.endsWith('/.obsidian/plugins/lifeops-shared-fictional-lab'),'HTTPS密钥只从本机虚构插件设置读取');check(await realpath(plugin)===plugin,'本机HTTPS设置不能是符号链接');const vault=resolve(plugin,'../../..');check((await plainFile(join(vault,'FICTIONAL_LAB_ONLY'),128)).body==='LIFEOPS_FICTIONAL_OBSIDIAN_LAB_V1\n','HTTPS设置缺少全虚构库标记');const {stat,body}=await plainFile(path,140000);check((stat.mode&0o077)===0,'HTTPS设置文件需仅本人可读写');let value;try{value=JSON.parse(body);}catch{throw Error('本机HTTPS设置JSON无效');}fictionalTlsOptions(value.serverTls,endpointName);check(value.serverTls,'本机插件设置缺少HTTPS配置');return value.serverTls;
}
function policy(value){check(value?.format===1&&value.fixtureOnly===true&&value.requireHttps===true&&Object.keys(value).length===3,'加密接入记录无效，已停止启动');}
export async function assertTransportPolicy(folder,https){
 folder=resolve(folder);try{const {body}=await plainFile(join(folder,'TRANSPORT.json'),512);let value;try{value=JSON.parse(body);}catch{throw Error('加密接入记录无效，已停止启动');}policy(value);check(https,'此虚构服务已启用HTTPS，拒绝退回明文启动');}catch(error){if(error.code!=='ENOENT')throw error;}
 try{const {body}=await plainFile(join(folder,'FICTIONAL_ONLY'),128);if(body===CORE_TLS_MARKER)check(https,'此虚构服务已启用HTTPS，拒绝退回明文启动');}catch(error){if(error.code!=='ENOENT')throw error;}
}
/** Caller holds the business store's writer lock. */
export async function retainHttpsPolicy(folder){
 await assertTransportPolicy(folder,true);const markerPath=join(folder,'FICTIONAL_ONLY'),{body:marker}=await plainFile(markerPath,128);check(CORE_MARKERS.includes(marker),'加密服务的全虚构标记无效');
 const nextMarker=CORE_TLS_MARKER;
 if(marker!==nextMarker){const temporary=markerPath+'.tls-'+randomUUID();let handle;try{handle=await open(temporary,'wx',0o600);await handle.writeFile(nextMarker);await handle.sync();await handle.close();handle=null;await rename(temporary,markerPath);}finally{await handle?.close();await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}}
 const path=join(folder,'TRANSPORT.json');let file;
 try{file=await open(path,'wx',0o600);await file.writeFile(JSON.stringify({format:1,fixtureOnly:true,requireHttps:true})+'\n');await file.sync();}catch(error){if(error.code!=='EEXIST')throw error;await assertTransportPolicy(folder,true);}finally{await file?.close();}const directory=await open(folder,'r');try{await directory.sync();}finally{await directory.close();}
}
