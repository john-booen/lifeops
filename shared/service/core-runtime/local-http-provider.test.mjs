import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,realpath,rm,cp,appendFile,readFile,writeFile,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join,resolve,dirname} from 'node:path';import {fileURLToPath} from 'node:url';
import {loadFictionalCore} from './host.mjs';
import {createLocalHttpProvider,localProviderConfiguration,assertFictionalModelHost} from './local-http-provider.mjs';

let bundle,core,ownsBundle=false;
before(async()=>{if(process.env.LIFEOPS_CORE_PREBUILT)bundle=await realpath(process.env.LIFEOPS_CORE_PREBUILT);else{ownsBundle=true;bundle=await realpath(await mkdtemp(join(tmpdir(),'lifeops-local-http-build-')));const {buildFictionalCore}=await import('./build.mjs');await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(dirname(fileURLToPath(import.meta.url)),'../../../../lifeops'),outdir:bundle});}core=(await loadFictionalCore(bundle)).core;});
after(()=>ownsBundle&&bundle?rm(bundle,{recursive:true,force:true}):undefined);
const answer=(content,tool_calls=[])=>({model:'fictional-local-http',choices:[{index:0,message:{role:'assistant',content,tool_calls},finish_reason:tool_calls.length?'tool_calls':'stop'}],usage:{prompt_tokens:11,completion_tokens:4,total_tokens:15}});
async function endpoint(t,respond){
 const rows=[],server=createServer(async(req,res)=>{if(req.url==='/health'){res.end('ok');return;}const chunks=[];for await(const chunk of req)chunks.push(chunk);const row={url:req.url,method:req.method,headers:req.headers,body:JSON.parse(Buffer.concat(chunks).toString())};rows.push(row);await respond(row,res);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 return{rows,origin:'http://127.0.0.1:'+server.address().port,config:{fixtureOnly:true,endpoint:'http://127.0.0.1:'+server.address().port+'/v1/chat/completions'}};
}
const messages=[{role:'user',content:'全虚构：整理青纸样片，先确认再保存。'}];
test('the original AI client sends real JSON tools through local HTTP without credentials or replacing global fetch',async t=>{
 const provider=await endpoint(t,(_row,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(answer('',[{id:'fictional-http-call',type:'function',function:{name:'create_task',arguments:JSON.stringify({title:'虚构青纸样片',date:'2026-11-28'})}}])));});
 const native=globalThis.fetch,audits=[],ai=createLocalHttpProvider(core,provider.config,{audit:row=>audits.push(row)}),text=[];
 const result=await ai.agentTurnStream(messages,value=>text.push(value),{tools:[{name:'create_task',description:'全虚构原任务工具',parameters:{type:'object',properties:{title:{type:'string'}}}}]});
 assert.equal(result.toolCalls[0].name,'create_task');assert.equal(result.toolCalls[0].arguments.title,'虚构青纸样片');assert.equal(provider.rows.length,1);assert.equal(provider.rows[0].body.model,'fictional-local-http');assert(provider.rows[0].body.messages.some(row=>row.content.includes('青纸')));assert.equal(provider.rows[0].headers.authorization,undefined);assert.equal(provider.rows[0].headers.cookie,undefined);assert(provider.rows[0].body.tools.some(row=>row.function.name==='create_task'));assert(audits.length>0);assert.equal(globalThis.fetch,native);assert.equal(await(await native(provider.origin+'/health')).text(),'ok');
});
test('real endpoints, credential options and non-fixture configurations are refused before any request',()=>{
 for(const config of[{fixtureOnly:false,endpoint:'http://127.0.0.1:1/v1/chat/completions'},...['https://example.com/v1/chat/completions','http://localhost:1234/v1/chat/completions','http://127.0.0.1:1234/v1/chat/completions?key=fictional','http://127.0.0.1:1234/other'].map(endpoint=>({fixtureOnly:true,endpoint})),{fixtureOnly:true,endpoint:'http://127.0.0.1:1234/v1/chat/completions',apiKey:'fictional-key'}])assert.throws(()=>localProviderConfiguration(config));
});
test('fictional channel guards accept the bound local port and refuse real keys, endpoints or a changed binding',()=>{
 const config={fixtureOnly:true,endpoint:'http://127.0.0.1:1234/v1/chat/completions'},provider=createLocalHttpProvider(core,config),settings=structuredClone(provider.settings),host={core,manifest:{fixtureOnly:true},store:{settings}},engine={model:provider.model,localHttpProvider:{configurationSha256:provider.binding,utilitiesSha256:core.localProviderUtilitiesSha256}};
 assert.doesNotThrow(()=>assertFictionalModelHost(host,engine));assert.throws(()=>assertFictionalModelHost(host,{...engine,localHttpProvider:{...engine.localHttpProvider,configurationSha256:'0'.repeat(64)}}));settings.ai.apiKey='fictional-not-accepted';assert.throws(()=>assertFictionalModelHost(host,engine));settings.ai.apiKey='';settings.ai.endpoint='https://fictional.invalid/v1/chat/completions';assert.throws(()=>assertFictionalModelHost(host,engine));
});
test('the client cannot dispatch outside the scoped fixture even when called directly',async t=>{
 const provider=await endpoint(t,(_row,res)=>res.end(JSON.stringify(answer('虚构回复')))),ai=createLocalHttpProvider(core,provider.config),unscoped=new core.localProviderUtilities.LifeOpsAi(ai.settings);
 await assert.rejects(unscoped.agentTurnStream(messages,()=>{}));assert.equal(provider.rows.length,0);
});
test('parallel original clients keep each audit in its own scoped vault sink',async t=>{
 const provider=await endpoint(t,(_row,res)=>{setTimeout(()=>res.end(JSON.stringify(answer('虚构并行回复'))),5);}),a=[],b=[],first=createLocalHttpProvider(core,provider.config,{audit:row=>a.push(row)}),second=createLocalHttpProvider(core,provider.config,{audit:row=>b.push(row)});
 await Promise.all([first.agentTurnStream([{role:'user',content:'全虚构甲'}],()=>{}),second.agentTurnStream([{role:'user',content:'全虚构乙'.repeat(40)}],()=>{})]);assert.equal(provider.rows.length,2);assert.equal(a.length,1);assert.equal(b.length,1);assert(a[0].requestBytes<b[0].requestBytes);assert.equal(a[0].contentLogged,false);assert.equal(b[0].contentLogged,false);
});
test('redirects are rejected on finite and streamed fallback paths without contacting the other endpoint',async t=>{
 const target=await endpoint(t,(_row,res)=>res.end(JSON.stringify(answer('不能被联系')))),provider=await endpoint(t,(_row,res)=>{res.writeHead(302,{location:target.config.endpoint});res.end();});
 await assert.rejects(createLocalHttpProvider(core,provider.config).agentTurnStream(messages,()=>{}));assert(provider.rows.length>0);assert.equal(target.rows.length,0);
});
test('oversized valid model JSON is refused instead of reaching the original parser',async t=>{
 const provider=await endpoint(t,(_row,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(answer('虚构'.repeat(600000))));});
 await assert.rejects(createLocalHttpProvider(core,provider.config).agentTurnStream(messages,()=>{}));assert(provider.rows.length>0);
});
test('cancellation stops the local request and does not begin another transport attempt',async t=>{
 let arrived;const seen=new Promise(resolve=>arrived=resolve),provider=await endpoint(t,()=>arrived()),controller=new AbortController();
 const pending=createLocalHttpProvider(core,provider.config).agentTurnStream(messages,()=>{},{signal:controller.signal});await seen;controller.abort();await assert.rejects(pending);assert.equal(provider.rows.length,1);
});
test('changed provider utilities are refused, while a bundle without the optional addon stays script-only',async t=>{
 const copy=await realpath(await mkdtemp(join(tmpdir(),'lifeops-local-http-tampered-')));t.after(()=>rm(copy,{recursive:true,force:true}));await cp(bundle,copy,{recursive:true});await appendFile(join(copy,'local-provider-utils.mjs'),'\n// fictional changed addon\n');await assert.rejects(loadFictionalCore(copy),/Local provider utility does not match/);
 const manifest=JSON.parse(await readFile(join(copy,'manifest.json'),'utf8'));delete manifest.localProviderUtilities;await writeFile(join(copy,'manifest.json'),JSON.stringify(manifest));await unlink(join(copy,'local-provider-utils.mjs'));const old=(await loadFictionalCore(copy)).core;assert(old.AgentLoop);assert.throws(()=>createLocalHttpProvider(old,{fixtureOnly:true,endpoint:'http://127.0.0.1:1234/v1/chat/completions'}),/缺少已验证/u);
});
