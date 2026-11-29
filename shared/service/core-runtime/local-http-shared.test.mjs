import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,realpath,rm,readFile,lstat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadFictionalCore} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup,restoreCoreFictionalBackup} from './backup.mjs';
import {FictionalFeishuQueue} from '../feishu-fictional/queue.mjs';
import {makeFictionalChannelBackup,restoreFictionalChannelBackup} from '../feishu-fictional/backup.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory,ownsBundle=false;
before(async()=>{if(process.env.LIFEOPS_CORE_PREBUILT){bundleDirectory=await realpath(process.env.LIFEOPS_CORE_PREBUILT);await loadFictionalCore(bundleDirectory);return;}ownsBundle=true;bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-local-shared-build-')));const {buildFictionalCore}=await import('./build.mjs');await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>ownsBundle&&bundleDirectory?rm(bundleDirectory,{recursive:true,force:true}):undefined);
const answer=(content,calls=[])=>({model:'fictional-local-http',choices:[{index:0,message:{role:'assistant',content,tool_calls:calls.map(call=>({id:call.id,type:'function',function:{name:call.name,arguments:JSON.stringify(call.arguments)}}))},finish_reason:calls.length?'tool_calls':'stop'}],usage:{prompt_tokens:17,completion_tokens:9,total_tokens:26}});
const call=(id,title)=>({id,name:'create_task',arguments:{title,date:'2026-11-28',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}});
async function fixture(t,reply){
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-local-shared-'))),requests=[],resources=[];
 const provider=createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);requests.push({headers:req.headers,body:JSON.parse(Buffer.concat(chunks).toString())});res.setHeader('content-type','application/json');res.end(JSON.stringify(await reply(requests.at(-1),requests.length)));});
 await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
 const localHttpProvider={fixtureOnly:true,endpoint:'http://127.0.0.1:'+provider.address().port+'/v1/chat/completions'},coreRuntime={bundleDirectory,localHttpProvider};
 let service,activeFolder=join(root,'service');
 t.after(async()=>{for(const resource of resources)await resource.close();await service?.close();provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));await rm(root,{recursive:true,force:true});});
 const options=folder=>({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});
 service=await startFictionalServer(options(activeFolder));
 const send=async command=>{const r=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(command)});return{http:r.status,...await r.json()};};
 const first=await send({id:'local-capture',client:'phone',type:'capture',content:'全虚构手机灵感：给青纸样片建立索引，跨月继续整理。'});
 const facts=async()=>{const host=service.store.backend.host;return Promise.all([host.store.taskDbPath(),host.store.taskMirrorPath(),new host.core.OperationLedger(host.store).filePath].map(path=>host.store.readPath(path)));};
 return{root,coreRuntime,requests,send,facts,retain:resource=>resources.push(resource),thread:first.receipt.conversationId,get service(){return service;},async reopen(){await service.close();service=await startFictionalServer(options(activeFolder));},async restore(backup){await service.close();const folder=join(root,'independent');await restoreCoreFictionalBackup(folder,backup,coreRuntime);activeFolder=folder;service=await startFictionalServer(options(activeFolder));}};
}
test('real local HTTP creates an original held card; independent restore and cross-client confirmations save it exactly once',async t=>{
 const f=await fixture(t,()=>answer('',[call('local-held-tool','虚构青纸样片索引')])),before=await f.facts();
 const preview=await f.send({id:'local-preview',client:'mac-b',type:'chat',conversationId:f.thread,content:'根据刚才的虚构手机想法，新建虚构青纸样片索引，11月28日至12月2日期间完成，另有12月3日17:30必须截止。先给确认卡，等我确认后再保存。'});
 assert.equal(preview.http,200,preview.error);assert.equal(f.requests.length,1);assert.equal(preview.state.executionEngine.model,'fictional-local-http');assert.equal(preview.state.confirmations.length,1);assert.equal(preview.state.confirmations[0].support,'task-create');assert.equal(preview.state.tasks.length,0);assert.deepEqual(await f.facts(),before);
 assert(f.requests[0].body.messages.some(row=>row.role==='user'&&row.content.includes('全虚构手机灵感')));assert(f.requests[0].body.tools.some(row=>row.function.name==='create_task'));assert.equal(f.requests[0].headers.authorization,undefined);
 const host=f.service.store.backend.host,audit=await host.store.readPath(host.store.providerEgressAuditPath());assert(audit);assert(!audit.includes('青纸'));for(const line of audit.trim().split('\n'))assert.equal(JSON.parse(line).contentLogged,false);
 const backup=await makeCoreFictionalBackup(f.service.store);assert(!backup.stateJson.includes(f.coreRuntime.localHttpProvider.endpoint));
 const refused=join(f.root,'wrong-mode');await assert.rejects(restoreCoreFictionalBackup(refused,backup,{bundleDirectory}),/对应的模型模式/u);await assert.rejects(lstat(refused),{code:'ENOENT'});
 const backupFile=join(f.root,'held-backup.json'),cliFolder=join(f.root,'cli-restored');await writeFile(backupFile,JSON.stringify(backup));
 const cli=JSON.parse(execFileSync(process.execPath,[resolve(here,'../backup-cli.mjs'),'restore','--fictional','--core-bundle',bundleDirectory,'--local-http-provider',f.coreRuntime.localHttpProvider.endpoint,'--backup',backupFile,'--folder',cliFolder],{encoding:'utf8',timeout:15000}));assert.equal(cli.verified,true);
 await f.restore(backup);assert.deepEqual(await f.facts(),before);
 const card=f.service.store.snapshot().confirmations[0],command={id:'local-phone-confirm',client:'phone',type:'chat',conversationId:f.thread,content:'确定'},saved=await f.send(command);
 assert.equal(saved.http,200,saved.error);assert.equal(f.requests.length,1);assert.equal(saved.state.tasks.length,1);const task=saved.state.tasks[0];assert.equal(task.endDate,'2026-12-02');assert.equal(task.dueDate,'2026-12-03');assert.equal(task.dueTime,'17:30');
 const after=await f.facts();assert.notDeepEqual(after,before);
 for(const c of[command,{id:'local-repeat',client:'mac-a',type:'confirm',confirmationId:card.id}]){const repeated=await f.send(c);assert.equal(repeated.http,200,repeated.error);assert(repeated.receipt.replayed);assert.deepEqual(repeated.state.tasks,saved.state.tasks);assert.deepEqual(await f.facts(),after);}
 await f.reopen();assert.deepEqual(await f.facts(),after);assert.equal(f.requests.length,1);assert.equal(f.service.store.snapshot().confirmations[0].status,'saved');
});
test('channel backups restore the HTTP mode and pending original card without dispatching a model',async t=>{
 const f=await fixture(t,()=>answer('',[call('local-channel-tool','虚构青纸渠道恢复')]));
 await f.send({id:'local-channel-card',client:'mac-b',type:'chat',conversationId:f.thread,content:'给虚构青纸渠道恢复建一条待办，先给确认卡，等我确认再保存。'});assert.equal(f.requests.length,1);
 const queue=await FictionalFeishuQueue.open({folder:join(f.root,'Queue'),fixtureOnly:true,create:true,execute:async()=>{throw Error('Fictional unused worker');},push:async()=>{throw Error('Fictional unused push');}});f.retain(queue);
 const backup=await makeFictionalChannelBackup(f.service,queue),destination=join(f.root,'channel-independent');await restoreFictionalChannelBackup(destination,backup,f.coreRuntime);
 const restored=await startFictionalServer({folder:join(destination,'Core'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:f.coreRuntime});f.retain(restored);assert.equal(restored.store.snapshot().confirmations[0].status,'pending');assert.equal(restored.store.snapshot().tasks.length,0);
 await restored.store.submit({id:'local-channel-confirm',client:'phone',type:'confirm',confirmationId:restored.store.snapshot().confirmations[0].id});assert.equal(restored.store.snapshot().tasks.length,1);assert.equal(f.requests.length,1);
});
test('a legitimate direct request can save two original HTTP tools without a redundant confirmation',async t=>{
 const f=await fixture(t,(_row,n)=>n===1?answer('',[call('local-direct-a','虚构青纸第一步'),call('local-direct-b','虚构青纸第二步')]):answer('两项虚构待办已按原回执保存。'));
 const saved=await f.send({id:'local-direct',client:'mac-b',type:'chat',conversationId:f.thread,content:'请根据手机的虚构想法，将虚构青纸第一步和虚构青纸第二步直接存为两项待办。11月28日至12月2日期间完成，12月3日17:30必须截止。'});
 assert.equal(saved.http,200,saved.error);assert.equal(saved.state.tasks.length,2);assert.equal(saved.state.confirmations.length,0);assert.equal(saved.receipt.coreReceipts.length,2);assert(f.requests.length>=2);
 const count=f.requests.length,again=await f.send({id:'local-direct',client:'mac-b',type:'chat',conversationId:f.thread,content:'请根据手机的虚构想法，将虚构青纸第一步和虚构青纸第二步直接存为两项待办。11月28日至12月2日期间完成，12月3日17:30必须截止。'});assert(again.receipt.replayed);assert.equal(f.requests.length,count);assert.deepEqual(again.state.tasks,saved.state.tasks);
});
test('cancelling the HTTP-generated card preserves the original facts without another model request',async t=>{
 const f=await fixture(t,()=>answer('',[call('local-cancel-tool','虚构青纸取消')])),before=await f.facts();
 const p=await f.send({id:'local-cancel-preview',client:'mac-b',type:'chat',conversationId:f.thread,content:'新建虚构青纸取消，先给确认卡，等我确认后再保存。'});assert.equal(p.http,200,p.error);assert.equal(p.state.confirmations.length,1);
 const cancelled=await f.send({id:'local-cancel',client:'phone',type:'chat',conversationId:f.thread,content:'取消'});assert.equal(cancelled.http,200,cancelled.error);assert.equal(cancelled.state.confirmations[0].status,'cancelled');assert.equal(f.requests.length,1);assert.deepEqual(await f.facts(),before);
});
test('interruption after a real HTTP tool write reconciles its ledger on restart without another request or tool execution',async t=>{
 const f=await fixture(t,()=>answer('',[call('local-interrupted-tool','虚构青纸中断保存')])),host=f.service.store.backend.host,run=host.runTurn;let interrupt=true;
 host.runTurn=input=>run({...input,afterTool:async(c,r)=>{await input.afterTool?.(c,r);if(interrupt){interrupt=false;throw Error('Fictional interruption after original tool commit');}}});
 const command={id:'local-interrupted',client:'phone',type:'chat',conversationId:f.thread,content:'根据虚构想法，直接保存一项虚构青纸中断保存待办，11月28日至12月2日期间做，12月3日17:30必须截止。'};
 assert.equal((await f.send(command)).http,500);assert.equal((await host.store.readTaskDb({readOnly:true})).tasks.length,1);assert.equal(f.requests.length,1);const facts=await f.facts();
 await f.reopen();const recovered=await f.send(command);assert.equal(recovered.http,200,recovered.error);assert(recovered.receipt.replayed);assert.equal(recovered.state.tasks.length,1);assert.match(recovered.state.conversations[0].messages.at(-1).content,/未完整结束.*1 项已保存/u);assert.equal(f.requests.length,1);assert.deepEqual(await f.facts(),facts);
});
test('provider selection is explicit, immutable for an existing store and rejected before creating a new folder',async t=>{
 const f=await fixture(t,()=>answer('虚构收到。')),before=await f.facts();
 const target=join(f.root,'must-not-exist');await assert.rejects(startFictionalServer({folder:target,coreRuntime:{bundleDirectory,localHttpProvider:{fixtureOnly:true,endpoint:'https://fictional.invalid/v1/chat/completions'}}}));await assert.rejects(lstat(target),{code:'ENOENT'});
 await assert.rejects(startFictionalServer({folder:target,coreRuntime:{...f.coreRuntime,fixtureResponses:()=>[]}}),/不能混用/u);await assert.rejects(lstat(target),{code:'ENOENT'});
 await f.service.close();await assert.rejects(startFictionalServer({folder:join(f.root,'service'),coreRuntime:{bundleDirectory}}),/核心版本或数据协议不匹配/u);await f.reopen();assert.deepEqual(await f.facts(),before);assert.equal(f.requests.length,0);
});
test('the actual CLI accepts the local fixture flag before the bundle flag and sends through the original AI client',async t=>{
 const f=await fixture(t,()=>answer('虚构HTTP接线收到手机灵感。')),folder=join(f.root,'cli-service'),ownerVault=join(f.root,'cli-owner');
 const child=spawn(process.execPath,[resolve(here,'../server.mjs'),'--fictional','--local-http-provider',f.coreRuntime.localHttpProvider.endpoint,'--core-bundle',bundleDirectory,'--data-dir',folder,'--port','0','--owner-vault',ownerVault],{stdio:['ignore','pipe','pipe']});let output='',errors='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>errors+=chunk);
 const exited=once(child,'exit');t.after(async()=>{if(child.exitCode===null){child.kill('SIGTERM');await exited;}});
 const ready=await new Promise((resolve,reject)=>{const deadline=setTimeout(()=>reject(Error('Fictional CLI did not start: '+errors)),15000);const check=()=>{try{const value=JSON.parse(output.trim().split('\n')[0]);clearTimeout(deadline);child.stdout.off('data',check);resolve(value);}catch{}};child.stdout.on('data',check);child.once('exit',()=>{clearTimeout(deadline);reject(Error('CLI exited: '+errors));});check();});
 const settings=JSON.parse(await readFile(join(ownerVault,'.obsidian/plugins/lifeops-shared-fictional-lab/data.json'),'utf8'));
 const response=await fetch(ready.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+settings.deviceToken},body:JSON.stringify({id:'local-cli-chat',client:'mac-a',type:'startChat',content:'全虚构：青纸索引还有什么可以讨论？'})}),saved=await response.json();assert.equal(response.status,200,saved.error);assert.equal(saved.state.executionEngine.model,'fictional-local-http');assert(saved.state.conversations[0].messages.at(-1).content.includes('HTTP接线'));assert.equal(f.requests.length,1);
 child.kill('SIGTERM');const[code]=await exited;assert.equal(code,0,errors);
});

test('a quoted cross-week range from the actual HTTP model reads only the original interval and keeps task facts and all earlier write records intact',async t=>{
 const f=await fixture(t,(_row,n)=>n===1?answer('',[{id:'quoted-calendar-range',name:'get_stats',arguments:{domain:'tasks',range:JSON.stringify('2026-10-26..2026-11-08')}}]):answer('虚构：按指定两周范围读回统计。'));
 for(const [i,date]of ['2026-10-25','2026-10-26','2026-11-08','2026-11-09'].entries())assert.equal((await f.send({id:'quoted-seed-'+i,client:'mac-a',type:'createManualTask',input:{title:'虚构范围边界'+i,date}})).http,200);
 const before=await f.facts(),tasks=f.service.store.snapshot().tasks;
 const result=await f.send({id:'quoted-stat-read',client:'phone',type:'chat',conversationId:f.thread,content:'只统计2026年10月26日至11月8日的虚构任务，不保存也不修改。'});
 assert.equal(result.http,200,result.error);assert.equal(f.requests.length,2);const after=await f.facts();assert.deepEqual(after.slice(0,2),before.slice(0,2));assert.deepEqual(result.state.tasks,tasks);assert.equal(result.state.confirmations.length,0);assert.equal(result.receipt.coreReceipts.length,0);
 const oldRecords=JSON.parse(before[2]).records,newRecords=JSON.parse(after[2]).records;assert.deepEqual(newRecords.slice(0,oldRecords.length),oldRecords);const reads=newRecords.slice(oldRecords.length);assert.equal(reads.length,1);assert.equal(reads[0].toolName,'get_stats');assert.equal(reads[0].status,'verified');assert.equal(reads[0].result.undo,undefined);
 const messages=f.requests[1].body.messages.filter(row=>row.role==='tool');assert.equal(messages.length,1);const stats=JSON.parse(messages[0].content);assert.deepEqual(stats.range,{from:'2026-10-26',to:'2026-11-08'});assert.equal(stats.plannedCount,2);
});
