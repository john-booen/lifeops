import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,realpath,rm,mkdir,readFile,writeFile,lstat} from 'node:fs/promises';
import {once} from 'node:events';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {CONFIGURED_APP_MARKER} from './app-settings.mjs';
import {startLoopbackSdkFixture} from './loopback-fixture.mjs';
import {loadFictionalCore} from '../core-runtime/host.mjs';
import {LAB_MARKER} from '../obsidian-lab/mirror.mjs';

const here=dirname(fileURLToPath(import.meta.url)),serverPath=resolve(here,'../server.mjs'),actorId='fictional-cli-owner',chatId='fictional-cli-chat';let bundleDirectory,ownsBundle=false,tool;
before(async()=>{
 assert(process.env.LIFEOPS_TEST_AGE_TOOL,'Explicit pinned age tool metadata is required for this integration');tool=JSON.parse(await readFile(process.env.LIFEOPS_TEST_AGE_TOOL,'utf8'));
 if(process.env.LIFEOPS_CORE_PREBUILT){bundleDirectory=await realpath(process.env.LIFEOPS_CORE_PREBUILT);await loadFictionalCore(bundleDirectory);}else{ownsBundle=true;bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-sdk-cli-core-')));const{buildFictionalCore}=await import('../core-runtime/build.mjs');await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});}
});
after(()=>ownsBundle&&bundleDirectory?rm(bundleDirectory,{recursive:true,force:true}):undefined);
const envelope=(id,type,event)=>({schema:'2.0',header:{event_id:id,event_type:type,app_id:'cli_1111111111111111',tenant_key:'fictional_tenant_cli'},event});
const message=id=>envelope(id,'im.message.receive_v1',{sender:{sender_type:'user',sender_id:{open_id:'ou_fictional_cli'}},message:{message_id:'om_fictional_cli_'+id,chat_id:'oc_fictional_cli',chat_type:'p2p',message_type:'text',content:JSON.stringify({text:'新建虚构命令行任务，11月28日至12月2日期间完成，12月3日17:30必须截止；先给卡，等我确认。'})}});
const callback=(id,value)=>envelope(id,'card.action.trigger',{operator:{open_id:'ou_fictional_cli'},action:{tag:'button',value},context:{open_message_id:'om_fixture_1',open_chat_id:'oc_fictional_cli'}});
async function until(check){for(let i=0;i<400;i++){const result=await check();if(result)return result;await delay(25);}throw Error('Fictional integration condition did not finish');}
async function startCli(args){
 const child=spawn(process.execPath,[serverPath,'--fictional',...args],{stdio:['ignore','pipe','pipe']});let output='',errors='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>errors+=chunk);const exited=once(child,'exit');
 const stopped=async signal=>{if(child.exitCode===null&&child.signalCode===null){child.kill(signal);const timer=setTimeout(()=>child.kill('SIGKILL'),7000);try{return await exited;}finally{clearTimeout(timer);}}return exited;};
 try{const ready=await until(()=>{if(child.exitCode!==null||child.signalCode!==null)throw Error('Fictional CLI exited before readiness');try{return JSON.parse(output.trim().split('\n')[0]);}catch{return false;}});return{child,ready,stopped,get output(){return output;},get errors(){return errors;}};}catch(error){await stopped('SIGTERM');throw error;}
}
test('actual configured-app CLI shares SDK and encrypted backup queue, survives SIGKILL after saving, and closes cleanly without credentials in output',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-sdk-cli-'))),wire=await startLoopbackSdkFixture({configuredApp:true}),key=randomBytes(32),children=[],requests=[];
 const provider=createServer(async(req,res)=>{let text='';for await(const chunk of req)text+=chunk;requests.push(JSON.parse(text));res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({model:'fictional-local-http',choices:[{index:0,message:{role:'assistant',content:'',tool_calls:[{id:'fictional-cli-tool',type:'function',function:{name:'create_task',arguments:JSON.stringify({title:'虚构命令行任务',date:'2026-11-28',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'})}}]},finish_reason:'tool_calls'}],usage:{prompt_tokens:17,completion_tokens:9,total_tokens:26}}));});await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{for(const child of children)await child.stopped('SIGTERM');await wire.close();provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));await rm(root,{recursive:true,force:true});});
 const settingsRoot=join(root,'Settings');await mkdir(settingsRoot,{mode:0o700});const settingsPath=join(settingsRoot,'app.json');
 await writeFile(join(settingsRoot,'FICTIONAL_ONLY'),CONFIGURED_APP_MARKER,{mode:0o600});await writeFile(join(settingsRoot,'signing.key'),key,{mode:0o600});await writeFile(settingsPath,JSON.stringify({fixtureOnly:true,enabled:true,transport:'loopback',origin:wire.origin,externalProcessingAccepted:false,appId:'cli_1111111111111111',tenantKey:'fictional_tenant_cli',pairs:[{actorId,chatId,client:'phone',openId:'ou_fictional_cli',openChatId:'oc_fictional_cli'}],monthlyApiBudget:10000}),{mode:0o600});
 await writeFile(join(settingsRoot,'env'),'FEISHU_APP_SECRET=fictional-cli-app-secret-20261128\n',{mode:0o600});
 const backupVault=join(root,'BackupSettings'),backupPlugin=join(backupVault,'.obsidian/plugins/lifeops-shared-fictional-lab');await mkdir(backupPlugin,{recursive:true,mode:0o700});await writeFile(join(backupVault,'FICTIONAL_LAB_ONLY'),LAB_MARKER,{mode:0o600});
 const identity=execFileSync(tool.keygen,[],{encoding:'utf8',stdio:['ignore','pipe','pipe']}),recipient=identity.match(/# public key: (age1[0-9a-z]+)/u)?.[1];assert(recipient);
 const backupSettings=join(backupPlugin,'data.json');await writeFile(backupSettings,JSON.stringify({encryptedBackups:{enabled:true,recipient,ageTool:{path:tool.age,version:tool.version,sha256:tool.binarySha256}}}),{mode:0o600});
 const args=['--core-bundle',bundleDirectory,'--data-dir',join(root,'Core'),'--port','0','--feishu-app-settings',settingsPath,'--backup-settings',backupSettings,'--local-http-provider','http://127.0.0.1:'+provider.address().port+'/v1/chat/completions'];
 const ownerVault=join(root,'Owner');let active=await startCli([...args,'--owner-vault',ownerVault]);children.push(active);assert.equal(active.ready.feishu.connection,'connected');assert.equal(active.ready.encryptedBackups.enabled,true);
 const owner=JSON.parse(await readFile(join(ownerVault,'.obsidian/plugins/lifeops-shared-fictional-lab/data.json'),'utf8'));
 const state=async()=>{const response=await fetch(active.ready.origin+'/api/state',{headers:{authorization:'Bearer '+owner.deviceToken}});assert.equal(response.status,200);return response.json();};
 const queue=async()=>JSON.parse(await readFile(join(root,'Queue/Queue.json'),'utf8'));
 await wire.send(message('cli-preview'));await until(async()=>wire.requests.find(row=>row.method==='POST'&&row.path.startsWith('/open-apis/im/')));assert.equal((await state()).tasks.length,0);assert.equal(requests.length,1);
 const card=JSON.parse(wire.requests.find(row=>row.method==='POST'&&row.path.startsWith('/open-apis/im/')).data.content),value=card.body.elements[1].columns[0].elements[0].behaviors[0].value;
 wire.failPatches=1;await wire.send(callback('cli-approve',value));await until(async()=>{const q=await queue();return q.events.at(-1)?.status==='outbox'&&wire.requests.some(row=>row.method==='PATCH');});assert.equal((await queue()).events[0].deliveryReceipt.messageId,'om_fixture_1');const saved=await state();assert.equal(saved.tasks.length,1);assert.equal(requests.length,1);
 const killedPid=active.child.pid;assert.deepEqual(await active.stopped('SIGKILL'),[null,'SIGKILL']);
 active=await startCli(args);children.push(active);assert.notEqual(active.child.pid,killedPid);await until(async()=>(await queue()).events.at(-1)?.status==='delivered');assert.deepEqual((await state()).tasks,saved.tasks);assert.equal(requests.length,1);
 await wire.send(callback('cli-repeat',value));await until(async()=>(await queue()).events.at(-1)?.status==='delivered');assert.deepEqual((await state()).tasks,saved.tasks);assert.equal(requests.length,1);
 const receiptPath=join(root,'EncryptedBackups/LAST_RESULT.json'),hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',hourCycle:'h23'}).format(new Date()));if(hour>=3)await until(async()=>{try{const receipt=JSON.parse(await readFile(receiptPath,'utf8'));return receipt.cleanupComplete===true;}catch{return false;}});else await assert.rejects(lstat(receiptPath),{code:'ENOENT'});assert.equal((await lstat(join(root,'Queue/SDK_BINDING.json'))).mode&0o077,0);
 assert.deepEqual(await active.stopped('SIGTERM'),[0,null]);active=await startCli(args);children.push(active);assert.deepEqual((await state()).tasks,saved.tasks);assert.equal(requests.length,1);assert.deepEqual(await active.stopped('SIGTERM'),[0,null]);
 for(const child of children)for(const secret of['fictional-cli-app-secret-20261128','fictional-configured-tenant-token',key.toString('hex'),key.toString('base64'),owner.deviceToken,identity.match(/AGE-SECRET-KEY-[A-Z0-9]+/u)?.[0]])assert(secret&&!child.output.includes(secret)&&!child.errors.includes(secret));
});
