import {createHash} from 'node:crypto';
import {serverProviderContext} from './server-provider-transport.mjs';
const providers=new WeakMap(),check=(value,message)=>{if(!value)throw Error(message);};
export function createServerHttpsProvider(core,input,{audit}={}){
 const selected=serverProviderContext(input),{configuration,apiKey,fixtureCa}=selected,utilities=core.localProviderUtilities;
 check(utilities?.LifeOpsAi&&utilities.withServerProviderContext&&utilities.SERVER_HTTPS_PROVIDER_API_VERSION===1,'Core bundle lacks the verified server HTTPS provider port');
 const settings=structuredClone(core.DEFAULT_SETTINGS);settings.ai={...settings.ai,provider:configuration.provider,endpoint:configuration.endpoint,apiKey,model:configuration.model,dataDisclosureAccepted:true,fallbackProvider:'off',fallbackEndpoint:'',fallbackApiKey:'',fallbackModel:''};
 settings.privacy={...settings.privacy,plaintextCredentialStorageAccepted:true,excludedVaultPrefixes:[]};settings.embedding.provider='off';settings.voice.provider='off';settings.realtimeVoice.provider='off';settings.proactive.enabled=false;
 const identity={...configuration,...(fixtureCa?{fixtureCaSha256:createHash('sha256').update(fixtureCa).digest('hex')}:{})},binding=createHash('sha256').update(JSON.stringify(identity)).digest('hex'),client=new utilities.LifeOpsAi(settings);
 const verify=(current,engine)=>{const ai=current?.ai;check(ai&&ai.provider===configuration.provider&&ai.endpoint===configuration.endpoint&&ai.model===configuration.model&&ai.apiKey===apiKey&&ai.dataDisclosureAccepted===true&&ai.fallbackProvider==='off'&&!ai.fallbackApiKey&&current.privacy?.plaintextCredentialStorageAccepted===true,'Server model settings changed outside their verified configuration');if(engine)check(engine.model===configuration.model&&engine.serverHttpsProvider?.configurationSha256===binding&&engine.serverHttpsProvider?.utilitiesSha256===core.localProviderUtilitiesSha256,'Server model engine binding changed');};
 const provider={fixtureOnly:true,kind:'server-https',model:configuration.model,binding,settings,
  async agentTurnStream(messages,onText,options={}){verify(settings);const text=[];const result=await utilities.withServerProviderContext(selected,{signal:options.signal,audit},()=>client.agentTurnStream(messages,value=>text.push(value),{...options,preferFinite:true}));
   check(!JSON.stringify(result).includes(apiKey)&&!text.join('').includes(apiKey),'Server model returned a credential; output and tools were rejected');for(const value of text)onText?.(value);return result;
  }};providers.set(provider,verify);return provider;
}
export function assertServerHttpsProviderHost(host,engine){check(host?.manifest?.fixtureOnly===true&&providers.has(host.serverProvider),'Only a verified fictional-data server provider host is accepted');providers.get(host.serverProvider)(host.store.settings,engine);}
