import {createHash} from 'node:crypto';
import {configuredAppConfiguration,configuredAppSecret,loadConfiguredAppSettings} from '../../shared/service/feishu-sdk/app-settings.mjs';
import {configuredIdentity,configuredCanonicalPairs} from '../../shared/service/feishu-sdk/app-identity.mjs';
import {serverProviderConfiguration,serverModelApiKey} from '../../shared/service/core-runtime/server-provider-config.mjs';
import {loadFictionalServerModelSettings} from '../../shared/service/core-runtime/server-provider-settings.mjs';
import {createServerHttpsProvider} from '../../shared/service/core-runtime/server-https-provider.mjs';
import {verifyFictionalChannelBackup} from '../../shared/service/feishu-fictional/backup.mjs';
import {historyDigest} from '../../shared/service/history.mjs';
export const MATERIAL_FORMAT='lifeops-fictional-owner-offline-configuration-v1';
export const STREAM_FORMAT='lifeops-fictional-offline-recovery-stream-v1';
export const check=(v,m)=>{if(!v)throw Error(m);};
export const exact=(o,fields)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===fields.slice().sort().join(',');
export const sha256=b=>createHash('sha256').update(b).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
/** Only the loopback fictional configuration is in scope; no production credential import. */
export function validateMaterial(m){
 check(exact(m,['format','fixtureOnly','scope','businessCipherSha256','businessPayloadSha256','app','model'])&&m.format===MATERIAL_FORMAT&&m.fixtureOnly===true&&m.scope==='owner-offline-only'&&hex(m.businessCipherSha256)&&hex(m.businessPayloadSha256),'Invalid offline configuration envelope');
 check(exact(m.app,['configuration','appSecret','signingKeyBase64'])&&exact(m.model,['configuration','apiKey','fixtureCa']),'Invalid offline configuration fields');
 const c=configuredAppConfiguration(m.app.configuration),s=serverProviderConfiguration(m.model.configuration);
 check(c.transport==='loopback'&&c.externalProcessingAccepted===false&&c.tenantKey.startsWith('fictional')&&c.pairs.every(p=>p.openId.startsWith('ou_fictional')&&p.openChatId.startsWith('oc_fictional'))&&historyDigest(c)===historyDigest(m.app.configuration),'Only fictional loopback app configuration is accepted');
 configuredAppSecret(c,m.app.appSecret);
 check(s.provider==='custom'&&s.loopbackCertificate===true&&historyDigest(s)===historyDigest(m.model.configuration)&&m.model.apiKey.startsWith('fictional-'),'Only fictional loopback model configuration is accepted');serverModelApiKey(m.model.apiKey);
 const signingKey=Buffer.from(m.app.signingKeyBase64??'','base64');check(signingKey.length===32&&signingKey.toString('base64')===m.app.signingKeyBase64,'Invalid retained signing key');
 check(typeof m.model.fixtureCa==='string'&&m.model.fixtureCa.length>0&&Buffer.byteLength(m.model.fixtureCa)<=65536,'Missing bounded fixture CA');
 check(!JSON.stringify(m).includes('AGE-SECRET-KEY-'),'Owner decryption identities cannot enter server configuration material');return {appConfiguration:c,signingKey,serverProvider:{configuration:s,apiKey:m.model.apiKey,fixtureCa:m.model.fixtureCa}};
}
export async function loadMaterial(appSettingsPath,modelSettingsPath){
 const app=await loadConfiguredAppSettings(appSettingsPath),model=await loadFictionalServerModelSettings(modelSettingsPath);
 try{const m={format:MATERIAL_FORMAT,fixtureOnly:true,scope:'owner-offline-only',businessCipherSha256:'0'.repeat(64),businessPayloadSha256:'0'.repeat(64),app:{configuration:app.configuration,appSecret:app.appSecret,signingKeyBase64:app.signingKey.toString('base64')},model};const v=validateMaterial(m);v.signingKey.fill(0);return m;}finally{app.signingKey.fill(0);}
}
export function materialMatchesBackup(m,backup,loadedCore){
 const v=validateMaterial(m);try{verifyFictionalChannelBackup(backup,loadedCore.core);const b=backup.sdkBinding,state=JSON.parse(backup.core.stateJson),engine=state.executionEngine;
 check(m.businessPayloadSha256===backup.payloadSha256&&b&&b.format===(v.appConfiguration.pairingReceipt?4:3)&&sha256(v.signingKey)===b.signingKeySha256&&configuredIdentity(v.appConfiguration)===b.platformIdentitySha256&&historyDigest(configuredCanonicalPairs(v.appConfiguration))===historyDigest(b.pairs),'Offline app material does not match the original business and signed cards');
 const provider=createServerHttpsProvider(loadedCore.core,v.serverProvider);
 check(engine.sourceCommit===loadedCore.manifest.coreCommit&&engine.bundleSha256===loadedCore.manifest.sha256&&engine.model===provider.model&&engine.serverHttpsProvider?.configurationSha256===provider.binding&&engine.serverHttpsProvider.utilitiesSha256===loadedCore.manifest.localProviderUtilities.sha256,'Offline model material does not match the original engine');return {serviceSpace:backup.core.lineage.spaceId,revision:backup.core.revision,platformIdentitySha256:b.platformIdentitySha256};
 }finally{v.signingKey.fill(0);}
}
