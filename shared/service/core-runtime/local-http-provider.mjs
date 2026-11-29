import {createHash} from 'node:crypto';
import {localProviderConfiguration} from './local-provider-config.mjs';
import {assertServerHttpsProviderHost} from './server-https-provider.mjs';
export {localProviderConfiguration};
export const LOCAL_HTTP_MODEL='fictional-local-http';

/** Channels may use only a script or the same verified, bounded fixture port. */
export function assertFictionalModelHost(host,engine){
 const ai=host?.store?.settings?.ai;
 if(host?.serverProvider)return assertServerHttpsProviderHost(host,engine);
 if(host?.manifest.fixtureOnly!==true||!ai||ai.apiKey)throw Error('Only a credential-free fictional core is accepted');
 if(ai.model==='fictional-script-no-network'&&(!engine||engine.model===ai.model))return;
 const provider=createLocalHttpProvider(host.core,{fixtureOnly:true,endpoint:ai.endpoint});
 if(ai.model!==LOCAL_HTTP_MODEL||ai.fallbackProvider!=='off'||ai.fallbackApiKey||engine&&(engine.model!==LOCAL_HTTP_MODEL||engine.localHttpProvider?.configurationSha256!==provider.binding||engine.localHttpProvider?.utilitiesSha256!==host.core.localProviderUtilitiesSha256))throw Error('Only the verified bounded local-HTTP fictional core is accepted');
}

/** Reuses the original LifeOpsAi client. Only a local, credential-free fixture
 * endpoint is accepted; there is no real-provider configuration surface here. */
export function createLocalHttpProvider(core,config,{audit}={}){
 const selected=localProviderConfiguration(config),utilities=core.localProviderUtilities;
 if(!utilities?.LifeOpsAi||!utilities.withLocalProviderContext)throw Error('同核包缺少已验证的本机HTTP模型接线');
 const settings=structuredClone(core.DEFAULT_SETTINGS);
 settings.ai={...settings.ai,provider:'custom',endpoint:selected.endpoint,apiKey:'',model:LOCAL_HTTP_MODEL,
  fallbackProvider:'off',fallbackEndpoint:'',fallbackApiKey:'',fallbackModel:'',dataDisclosureAccepted:true};
 settings.privacy={...settings.privacy,plaintextCredentialStorageAccepted:true,excludedVaultPrefixes:[]};
 settings.embedding.provider='off';settings.voice.provider='off';settings.realtimeVoice.provider='off';settings.proactive.enabled=false;
 const client=new utilities.LifeOpsAi(settings),binding=createHash('sha256').update(JSON.stringify(selected)).digest('hex');
 return{fixtureOnly:true,model:LOCAL_HTTP_MODEL,binding,settings,
  agentTurnStream(messages,onText,options={}){return utilities.withLocalProviderContext(selected,{signal:options.signal,audit},()=>client.agentTurnStream(messages,onText,{...options,preferFinite:true}));}};
}
