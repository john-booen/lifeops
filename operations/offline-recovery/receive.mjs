import {mkdir,rename,rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {loadFictionalCore} from '../../shared/service/core-runtime/host.mjs';
import {restoreFictionalChannelBackup} from '../../shared/service/feishu-fictional/backup.mjs';
import {CONFIGURED_APP_MARKER,loadConfiguredAppSettings} from '../../shared/service/feishu-sdk/app-settings.mjs';
import {SERVER_MODEL_SETTINGS_MARKER,loadFictionalServerModelSettings} from '../../shared/service/core-runtime/server-provider-settings.mjs';
import {publishNewDirectory,newPrivateFile,syncDirectory} from './files.mjs';
import {STREAM_FORMAT,check,exact,sha256,validateMaterial,materialMatchesBackup} from './material.mjs';
/** Receiver accepts no owner identity or age tool. It restores to a new target only. */
export async function receiveRecoveryStream(stream,{destination,bundleDirectory,afterConfigurationWritten}={}){
 check(exact(stream,['format','fixtureOnly','businessCipherSha256','business','configuration'])&&stream.format===STREAM_FORMAT&&stream.fixtureOnly===true&&stream.configuration?.businessCipherSha256===stream.businessCipherSha256,'Invalid private recovery stream');
 const core=await loadFictionalCore(bundleDirectory),proof=materialMatchesBackup(stream.configuration,stream.business,core),material=validateMaterial(stream.configuration);let final;
 try{final=await publishNewDirectory(destination,async stage=>{
  for(const name of['Feishu','Model'])await mkdir(join(stage,name),{mode:0o700});
  await newPrivateFile(join(stage,'Feishu/FICTIONAL_ONLY'),CONFIGURED_APP_MARKER);await newPrivateFile(join(stage,'Feishu/app.json'),JSON.stringify(material.appConfiguration)+'\n');await newPrivateFile(join(stage,'Feishu/env'),'FEISHU_APP_SECRET='+stream.configuration.app.appSecret+'\n');await newPrivateFile(join(stage,'Feishu/signing.key'),material.signingKey);
  await newPrivateFile(join(stage,'Model/FICTIONAL_ONLY'),SERVER_MODEL_SETTINGS_MARKER);await newPrivateFile(join(stage,'Model/model.json'),JSON.stringify(material.serverProvider.configuration)+'\n');await newPrivateFile(join(stage,'Model/env'),'LIFEOPS_MODEL_API_KEY='+stream.configuration.model.apiKey+'\n');await newPrivateFile(join(stage,'Model/fixture-ca.pem'),stream.configuration.model.fixtureCa);for(const name of['Feishu','Model'])await syncDirectory(join(stage,name));
  const app=await loadConfiguredAppSettings(join(stage,'Feishu/app.json'));check(sha256(app.signingKey)===stream.business.sdkBinding.signingKeySha256,'Restored signing key differs');app.signingKey.fill(0);const serverProvider=await loadFictionalServerModelSettings(join(stage,'Model/model.json'));await afterConfigurationWritten?.();
  const business=join(stage,'OriginalBusiness');await restoreFictionalChannelBackup(business,stream.business,{bundleDirectory,serverProvider});for(const name of['Core','Queue'])await rename(join(business,name),join(stage,name));await rmdir(business);
  await newPrivateFile(join(stage,'RECOVERY_RECEIPT.json'),{fixtureOnly:true,format:STREAM_FORMAT,serviceSpace:proof.serviceSpace,revision:proof.revision,platformIdentitySha256:proof.platformIdentitySha256,businessCipherSha256:stream.businessCipherSha256,privateIdentityReceived:false,deviceCredentialsRestored:false,configurationRestored:true});
 });}finally{material.signingKey.fill(0);}
 return{fixtureOnly:true,directory:final,revision:proof.revision,serviceSpace:proof.serviceSpace,appSettings:join(final,'Feishu/app.json'),modelSettings:join(final,'Model/model.json'),privateIdentityReceived:false,deviceCredentialsRestored:false,restored:true};
}
