import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:https';
import {mkdtemp,realpath,rm,mkdir,writeFile,readFile,chmod,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join,resolve,dirname} from 'node:path';import {fileURLToPath} from 'node:url';
import {createTlsFixture} from '../helpers/tls-fixture.mjs';
import {loadFictionalCore} from './host.mjs';
import {serverProviderConfiguration} from './server-provider-config.mjs';
import {loadFictionalServerModelSettings,SERVER_MODEL_SETTINGS_MARKER} from './server-provider-settings.mjs';
import {createServerHttpsProvider} from './server-https-provider.mjs';

const here=dirname(fileURLToPath(import.meta.url)),key='fictional-server-credential-sentinel-20261128',model='fictional-server-model';let bundle,core,ownsBundle=false;
before(async()=>{if(process.env.LIFEOPS_CORE_PREBUILT)bundle=await realpath(process.env.LIFEOPS_CORE_PREBUILT);else{ownsBundle=true;bundle=await realpath(await mkdtemp(join(tmpdir(),'lifeops-server-provider-core-')));const{buildFictionalCore}=await import('./build.mjs');await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundle});}({core}=await loadFictionalCore(bundle));});
after(()=>ownsBundle&&bundle?rm(bundle,{recursive:true,force:true}):undefined);
const config=(endpoint,extra={})=>({fixtureOnly:true,dataDisclosureAccepted:true,credentialStorageAccepted:true,provider:'custom',endpoint,model,loopbackCertificate:true,...extra});
const answer=(content,toolCalls=[])=>({model,choices:[{index:0,message:{role:'assistant',content,tool_calls:toolCalls},finish_reason:toolCalls.length?'tool_calls':'stop'}],usage:{prompt_tokens:17,completion_tokens:9,total_tokens:26}});
async function endpoint(t,reply){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-server-provider-'))),tls=await createTlsFixture(root),requests=[];const server=createServer(tls.tls,async(req,res)=>{let text='';for await(const chunk of req)text+=chunk;requests.push({headers:req.headers,body:JSON.parse(text),tls:req.socket.authorized,protocol:req.socket.getProtocol()});await reply(requests.at(-1),res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});});const configuration=config('https://127.0.0.1:'+server.address().port+'/v1/chat/completions');return{root,requests,configuration,input:{configuration,apiKey:key,fixtureCa:tls.tls.cert},cert:tls.tls.cert};}
test('server model configuration accepts the original HTTPS provider contract and refuses implicit disclosure, HTTP or credential options',()=>{
 const selected=config('https://model.example.invalid/v1/chat/completions',{loopbackCertificate:false});assert.equal(serverProviderConfiguration(selected).model,model);
 for(const change of[{fixtureOnly:false},{dataDisclosureAccepted:false},{credentialStorageAccepted:false},{apiKey:key},{endpoint:'http://127.0.0.1:1/v1/chat/completions'},{endpoint:'https://model.example.invalid/v1/chat/completions?key=x'},{loopbackCertificate:true},{model:'fictional-local-http'}])assert.throws(()=>serverProviderConfiguration({...selected,...change}));
});
test('private model.json and literal env load credentials without mutating the process environment',async t=>{
 const f=await endpoint(t,()=>{}),folder=join(f.root,'Settings');await mkdir(folder,{mode:0o700});await writeFile(join(folder,'FICTIONAL_ONLY'),SERVER_MODEL_SETTINGS_MARKER,{mode:0o600});const path=join(folder,'model.json');await writeFile(path,JSON.stringify(f.configuration),{mode:0o600});await writeFile(join(folder,'env'),'LIFEOPS_MODEL_API_KEY='+key+'\n',{mode:0o600});await writeFile(join(folder,'fixture-ca.pem'),f.cert,{mode:0o600});const before=process.env.LIFEOPS_MODEL_API_KEY,loaded=await loadFictionalServerModelSettings(path);assert.equal(loaded.apiKey,key);assert.equal(process.env.LIFEOPS_MODEL_API_KEY,before);assert(!JSON.stringify(loaded.configuration).includes(key));
 await chmod(join(folder,'env'),0o644);await assert.rejects(loadFictionalServerModelSettings(path),/not private/);await chmod(join(folder,'env'),0o600);await writeFile(join(folder,'env'),'LIFEOPS_MODEL_API_KEY=$(fictional-never-execute)\n');await assert.rejects(loadFictionalServerModelSettings(path),error=>!error.message.includes('never-execute'));
 await rm(join(folder,'env'));await writeFile(join(folder,'other'),key,{mode:0o600});await symlink(join(folder,'other'),join(folder,'env'));await assert.rejects(loadFictionalServerModelSettings(path),/not private/);
});
test('the unchanged original AI client sends an authenticated, verified TLS request with real tools and usage',async t=>{
 const f=await endpoint(t,(_row,res)=>res.end(JSON.stringify(answer('',[{id:'fictional-server-tool',type:'function',function:{name:'create_task',arguments:JSON.stringify({title:'虚构HTTPS索引'})}}])))),audit=[],native=globalThis.fetch,provider=createServerHttpsProvider(core,f.input,{audit:row=>audit.push(row)}),result=await provider.agentTurnStream([{role:'user',content:'虚构：创建HTTPS索引，先等我确认。'}],()=>{},{tools:[{name:'create_task',description:'原任务工具',parameters:{type:'object',properties:{title:{type:'string'}}}}]});
 assert.equal(f.requests.length,1);assert.equal(f.requests[0].headers.authorization,'Bearer '+key);assert.equal(f.requests[0].body.model,model);assert(f.requests[0].body.tools.some(row=>row.function.name==='create_task'));assert.match(f.requests[0].protocol,/TLSv1\.[23]/);assert.equal(result.toolCalls[0].arguments.title,'虚构HTTPS索引');assert(result.responseUsage);assert.equal(globalThis.fetch,native);assert(audit.length);assert(!JSON.stringify(audit).includes(key));
});
test('an unscoped original AI client cannot bypass the selected server endpoint or credential',async t=>{
 const f=await endpoint(t,(_row,res)=>res.end(JSON.stringify(answer('虚构回复')))),provider=createServerHttpsProvider(core,f.input),unscoped=new core.localProviderUtilities.LifeOpsAi(provider.settings);await assert.rejects(unscoped.agentTurnStream([{role:'user',content:'虚构未授权直调'}],()=>{}));assert.equal(f.requests.length,0);
});
test('TLS peer verification is never disabled when a fixture certificate is missing or wrong',async t=>{
 const f=await endpoint(t,(_row,res)=>res.end(JSON.stringify(answer('不应收到'))));assert.throws(()=>createServerHttpsProvider(core,{...f.input,fixtureCa:undefined}));
 const other=await createTlsFixture(f.root,{label:'other-ca'});await assert.rejects(createServerHttpsProvider(core,{...f.input,fixtureCa:other.tls.cert}).agentTurnStream([{role:'user',content:'虚构证书不匹配'}],()=>{}));assert.equal(f.requests.length,0);
});
test('redirects never send the credential to a second TLS endpoint',async t=>{
 const target=await endpoint(t,(_row,res)=>res.end(JSON.stringify(answer('不应收到')))),f=await endpoint(t,(_row,res)=>{res.writeHead(302,{location:target.configuration.endpoint});res.end();});await assert.rejects(createServerHttpsProvider(core,f.input).agentTurnStream([{role:'user',content:'虚构禁止改道'}],()=>{}));assert(f.requests.length>0);assert.equal(target.requests.length,0);
});
test('raw and escaped credential echoes are rejected before streaming or returning tools',async t=>{
 for(const escaped of[false,true]){const f=await endpoint(t,(_row,res)=>{let text=JSON.stringify(answer(key,[{id:'fictional-leak',type:'function',function:{name:'create_task',arguments:JSON.stringify({title:key})}}]));if(escaped)text=text.replaceAll(key,[...key].map(char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0')).join(''));res.end(text);}),texts=[];await assert.rejects(createServerHttpsProvider(core,f.input).agentTurnStream([{role:'user',content:'虚构凭证回显'}],value=>texts.push(value)));assert.equal(texts.length,0);}
});
test('cancellation stops the actual TLS request without another model attempt',async t=>{
 let seen;const arrived=new Promise(resolve=>seen=resolve),f=await endpoint(t,()=>seen()),controller=new AbortController(),pending=createServerHttpsProvider(core,f.input).agentTurnStream([{role:'user',content:'虚构取消请求'}],()=>{},{signal:controller.signal});await arrived;controller.abort();await assert.rejects(pending);assert.equal(f.requests.length,1);
});
test('oversized TLS responses and bounded timeouts cannot reach the original tool parser',async t=>{
 const large=await endpoint(t,(_row,res)=>res.end(JSON.stringify(answer('虚构'.repeat(600000)))));await assert.rejects(createServerHttpsProvider(core,large.input).agentTurnStream([{role:'user',content:'虚构大响应'}],()=>{}));assert(large.requests.length>0);
 const slow=await endpoint(t,()=>{});await assert.rejects(createServerHttpsProvider(core,{...slow.input,configuration:{...slow.configuration,timeoutMs:100}}).agentTurnStream([{role:'user',content:'虚构超时'}],()=>{}));assert(slow.requests.length>0);
});
