const check=(value,message)=>{if(!value)throw Error(message);};
const fields=['fixtureOnly','dataDisclosureAccepted','credentialStorageAccepted','provider','endpoint','model','timeoutMs','loopbackCertificate'];
export function serverProviderConfiguration(input){
 check(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(key=>fields.includes(key))&&input.fixtureOnly===true&&input.dataDisclosureAccepted===true&&input.credentialStorageAccepted===true,'Server model requires explicit fictional-data disclosure and private credential storage; unknown options are refused');
 check(['openai-compatible','deepseek','minimax','qwen','custom'].includes(input.provider),'Unsupported original text provider');
 check(typeof input.model==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(input.model),'Invalid server model identifier');
 check(!['fictional-script-no-network','fictional-local-http'].includes(input.model),'Server model cannot use a reserved fixture engine identity');
 let endpoint;try{endpoint=new URL(input.endpoint);}catch{throw Error('Invalid server model endpoint');}
 check(endpoint.protocol==='https:'&&!endpoint.username&&!endpoint.password&&!endpoint.search&&!endpoint.hash&&['/v1/chat/completions','/chat/completions','/compatible-mode/v1/chat/completions'].includes(endpoint.pathname),'Server model requires a credential-free HTTPS chat endpoint');
 const timeoutMs=input.timeoutMs??30000,loopbackCertificate=input.loopbackCertificate??false;
 check(Number.isSafeInteger(timeoutMs)&&timeoutMs>=50&&timeoutMs<=30000&&typeof loopbackCertificate==='boolean','Invalid bounded server model timeout or certificate option');
 check(!loopbackCertificate||endpoint.hostname==='127.0.0.1'&&endpoint.port,'A fixture certificate is accepted only at an explicit loopback endpoint');
 return{fixtureOnly:true,dataDisclosureAccepted:true,credentialStorageAccepted:true,provider:input.provider,endpoint:endpoint.href,model:input.model,timeoutMs,loopbackCertificate};
}
export function serverModelApiKey(value){check(typeof value==='string'&&value.length>=16&&value.length<=8192&&/^[A-Za-z0-9._~+/-]+=*$/u.test(value),'Server model credential is invalid; its contents are not reported');return value;}
