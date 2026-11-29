/** Exact packaged existing-plugin sample, actual Obsidian processes, fictional GitHub runner only. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {openSync,closeSync} from 'node:fs';
import {mkdtemp,mkdir,readFile,writeFile,readdir,rm,realpath,stat} from 'node:fs/promises';
import {createHash,randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {verifySharedNativeRuntime} from './verify-shared-native-runtime.mjs';
assert(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_OS==='macOS','Native windows are allowed only on ephemeral GitHub macOS runners');
const candidate=process.env.LIFEOPS_QA_PACKAGE,source=process.env.LIFEOPS_QA_SOURCE,nativeApp=process.env.LIFEOPS_NATIVE_APP,expected=process.env.LIFEOPS_QA_EXPECTED_SHA;
assert(candidate&&source&&nativeApp&&/^[a-f0-9]{64}$/u.test(expected??''));
assert.equal(createHash('sha256').update(await readFile(join(candidate,'main.js'))).digest('hex'),expected);
const require=createRequire(process.env.LIFEOPS_QA_AUTOMATION_PACKAGE),{chromium}=require('playwright');
const here=dirname(fileURLToPath(import.meta.url)),runtime=join(here,'shared-native-runtime');await verifySharedNativeRuntime();
const {startFictionalServer}=await import('./shared-native-runtime/prototypes/shared-lifeops/server.mjs');
const {fixtureReply}=await import('./shared-native-runtime/prototypes/shared-lifeops/core-runtime/host.mjs');
const {prepareSharedClientFixture}=await import(pathToFileURL(join(source,'scripts/prepare-shared-client-fixture.mjs')).href);
const root=await realpath(await mkdtemp(join(process.env.RUNNER_TEMP,'native-shared-client-'))),hosts=[];let modelCalls=0,service,serviceOptions,serviceOrigin;
const result={fixtureOnly:true,githubRunnerOnly:true,nativeVersion:process.env.LIFEOPS_QA_NATIVE_VERSION,candidateSha256:expected,checks:{},exits:[],strongExits:[],realProviderCalls:0,realAccounts:false,completed:false};
async function until(check,label,timeout=40000){const start=Date.now();let lastError;while(Date.now()-start<timeout){try{const value=await check();if(value)return value;}catch(error){lastError=error;}await wait(150);}throw Error('Timed out: '+label+(lastError?' · '+String(lastError):''));}
async function save(){await writeFile(join(root,'result.json'),JSON.stringify(result,null,2)+'\n');}
function checked(name,value=true){assert(value,name);result.checks[name]=true;}
async function createHost(name,vault){
 const profile=join(root,'profile-'+name);await mkdir(profile);
 await writeFile(join(profile,'obsidian.json'),JSON.stringify({vaults:{[randomBytes(8).toString('hex')]:{path:vault,ts:Date.now(),open:true}},updateDisabled:true}));
 const host={name,vault,profile};hosts.push(host);await launch(host);return host;
}
async function launch(host){
 await rm(join(host.profile,'DevToolsActivePort'),{force:true});
 const out=openSync(join(root,host.name+'-stdout.log'),'a',0o600),err=openSync(join(root,host.name+'-stderr.log'),'a',0o600);
 host.proc=spawn(join(nativeApp,'Contents/MacOS/Obsidian'),['--remote-debugging-port=0','--user-data-dir='+host.profile,'--no-first-run','--no-sandbox'],{stdio:['ignore',out,err]});closeSync(out);closeSync(err);
 host.exit=new Promise((resolve,reject)=>{host.proc.once('error',reject);host.proc.once('exit',(code,signal)=>resolve({pid:host.proc.pid,code,signal}));});
 await until(async()=>{assert.equal(host.proc.exitCode,null);const port=(await readFile(join(host.profile,'DevToolsActivePort'),'utf8')).split('\n')[0];host.browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{noDefaults:true,timeout:1000});host.page=host.browser.contexts()[0].pages()[0];return!!host.page;},host.name+' CDP',35000);
 const page=host.page;page.setDefaultTimeout(30000);page.on('dialog',dialog=>void dialog.dismiss());
 page.on('pageerror',error=>{(result.rendererErrors??=[]).push({host:host.name,message:error.message.slice(0,1000)});});
 page.on('console',message=>{if(message.type()==='error')(result.rendererConsoleErrors??=[]).push({host:host.name,message:message.text().replace(/[A-Za-z0-9_-]{43}/gu,'[redacted]').slice(0,2000)});});
 await page.waitForFunction(v=>typeof app!=='undefined'&&app.vault?.adapter?.getBasePath?.()===v&&(app.plugins?.getPlugin?.('lifeops-assistant')?.sharedClientMode===true||/信任仓库作者并启用插件|Trust author and enable plugins/.test(document.body.innerText)),host.vault);
 const trust=page.getByText(/^(?:信任仓库作者并启用插件|Trust author and enable plugins)$/u);if(await trust.count())await trust.click();
 // Trust opens Obsidian's own plugin settings on the old supported app. Close it through the normal UI before using the sample.
 if(await page.locator('.modal-container').count())await page.keyboard.press('Escape');
 await page.waitForFunction(()=>app.plugins?.getPlugin?.('lifeops-assistant')?.sharedClientMode===true&&!!app.plugins.getPlugin('lifeops-assistant').sharedClient&&app.workspace.layoutReady);
 const info=await page.evaluate(()=>{const p=app.plugins.getPlugin('lifeops-assistant');return{pid:globalThis.electron.remote.getGlobal('process').pid,store:!!p.store,ai:!!p.ai,devices:!!p.devices,inbox:!!p.phoneInbox,shared:p.sharedClientMode};});
 assert.equal(info.pid,host.proc.pid);assert.equal(info.shared,true);for(const key of ['store','ai','devices','inbox'])assert.equal(info[key],false,key);
 (result.mainPids??=[]).push({host:host.name,pid:info.pid});checked(host.name+'-no-local-writer-model-index-or-inbox');
 await page.evaluate(()=>app.plugins.getPlugin('lifeops-assistant').activateView(true));
}
async function frame(host,{connect=false,code,held=false}={}){
 const trustSettings=host.page.locator('.modal-container').filter({hasText:'Restricted mode'});
 if(await trustSettings.count())await trustSettings.locator('.modal-close-button').click();
 if(connect){await host.page.getByPlaceholder('本机或私网 HTTPS 虚构服务地址').fill(serviceOrigin);await host.page.getByRole('button',{name:'连接虚构服务',exact:true}).click();}
 const found=await until(()=>host.page.frames().find(f=>f.url().startsWith(serviceOrigin+'/?client=')),host.name+' shared iframe');
 await found.waitForSelector('#access-status');
 if(code){await found.locator('#access-code').fill(code);await found.locator('#access-connect').click();if(held){await until(async()=>await found.locator('#access-code').inputValue()===''&&await found.locator('#access-connect').isEnabled(),'restored enrollment retained');}else await found.locator('#access-status').filter({hasText:'此入口已接入'}).waitFor();}
 host.frame=found;return found;
}
async function quit(host){
 if(!host.proc||host.proc.exitCode!==null||host.proc.signalCode!==null)return;
 await host.page.evaluate(()=>globalThis.electron.remote.app.quit()).catch(error=>{if(!/closed|destroyed/iu.test(error.message))throw error;});
 const exit=await Promise.race([host.exit,wait(35000).then(()=>{throw Error('Native quit did not complete: '+host.name);})]);
 assert.equal(exit.code,0);assert.equal(exit.signal,null);result.exits.push({host:host.name,...exit});host.proc=null;
}
try{
 serviceOptions={folder:join(root,'service'),accessMode:'required',morningIntervalMs:0,coreRuntime:{bundleDirectory:join(runtime,'core'),fixtureResponses:({command})=>{modelCalls++;if(command.content?.includes('撤销'))return[fixtureReply('',[{id:'native-undo-latest',name:'undo_latest_operation',arguments:{}}]),fixtureReply('已按原账本撤销这份虚构新建。')];return[fixtureReply('',[{id:'native-held-period-create',name:'create_task',arguments:{title:'虚构原生期间任务',date:'2026-11-29',endDate:'2026-12-06',scheduleMode:'window',dueDate:'2026-12-07',dueTime:'17:30'}}])];}}};
 service=await startFictionalServer(serviceOptions);serviceOrigin=service.origin;const port=new URL(serviceOrigin).port;
 const grants={a:await service.access.createLocalOwnerGrant({client:'mac-a',label:'虚构原生Mac A'}),b:await service.access.createLocalOwnerGrant({client:'mac-b',label:'虚构原生Mac B'})};
 const vaultA=join(root,'Fictional-Mac-A'),vaultB=join(root,'Fictional-Mac-B');
 await prepareSharedClientFixture({destination:vaultA,packageDirectory:candidate,client:'mac-a'});await prepareSharedClientFixture({destination:vaultB,packageDirectory:candidate,client:'mac-b'});
 const a=await createHost('mac-a',vaultA),b=await createHost('mac-b',vaultB);await frame(a,{connect:true,code:grants.a.code});await frame(b,{connect:true,code:grants.b.code});checked('two-native-entries-enrolled-through-visible-ui');
 await a.frame.locator('#capture-input').fill('虚构原生共享灵感：整理纸鹤资料');await a.frame.getByRole('button',{name:'存下灵感',exact:true}).click();
 await until(()=>service.store.snapshot().captures.length===1,'native capture saved');await b.frame.locator('#sync').click();await b.frame.locator('#captures').filter({hasText:'虚构原生共享灵感'}).waitFor();checked('other-native-mac-reads-the-same-capture');
 const business=service.store.backend.host,ledger=new business.core.OperationLedger(business.store),facts=()=>Promise.all([business.store.taskDbPath(),business.store.taskMirrorPath(),ledger.filePath].map(p=>business.store.readPath(p)));
 const before=await facts();await a.frame.locator('#chat-input').fill('请创建虚构原生期间任务，11月29日至12月6日期间做，12月7日17:30必须截止；先给确认卡，等我确认再保存。');await a.frame.locator('#chat-input').press('Enter');
 await until(()=>service.store.snapshot().confirmations.length===1,'visible pending card');await a.frame.locator('#confirmations').getByRole('button',{name:'确认新建任务',exact:true}).waitFor();assert.deepEqual(await facts(),before);assert.equal(service.store.snapshot().tasks.length,0);checked('visible-card-before-task-mirror-and-ledger-write');
 await b.frame.locator('#sync').click();await b.frame.locator('#confirmations').getByRole('button',{name:'确认新建任务',exact:true}).click();await until(()=>service.store.snapshot().tasks.length===1,'other Mac approval');
 const task=service.store.snapshot().tasks[0];assert.equal(task.endDate,'2026-12-06');assert.equal(task.dueDate,'2026-12-07');assert.equal(task.dueTime,'17:30');checked('other-native-mac-confirms-original-period-and-hard-deadline');
 await a.frame.locator('#sync').click();await a.frame.locator('#chat-input').fill('确定');await a.frame.locator('#chat-input').press('Enter');await a.frame.locator('#messages').filter({hasText:'确定'}).waitFor();await until(()=>service.store.snapshot().conversations[0].messages.some(m=>m.role==='user'&&m.content==='确定'),'duplicate approval saved');assert.equal(service.store.snapshot().tasks.length,1);checked('duplicate-visible-confirmation-does-not-create-twice');
 await a.page.screenshot({path:join(root,'shared-confirmed.png'),fullPage:true});
 await a.frame.locator('#chat-input').fill('撤销上一步的这份新建任务');await a.frame.locator('#chat-input').press('Enter');await until(()=>service.store.snapshot().tasks.length===0,'visible chat original undo');await b.frame.locator('#sync').click();await b.frame.locator('#tasks').filter({hasText:'可从一条灵感'}).waitFor();checked('visible-chat-undo-read-back-on-other-native-mac');
 await service.close();service=null;
 const draft='  虚构原生离线原话\n末尾空格保留  \n';await writeFile(join(vaultA,'共享笔记/离线纸鹤.md'),draft);
 const queuePath=join(vaultA,'.obsidian/plugins/lifeops-shared-fictional-lab/file-sync/State.json');
 const pending=await until(async()=>{const s=JSON.parse(await readFile(queuePath,'utf8'));return s.pending.find(r=>r.command.path==='离线纸鹤.md');},'native pending persisted offline');const originalId=pending.command.id;
 await a.page.evaluate(()=>app.commands.executeCommandById('lifeops-assistant:backup-fictional-working-copy'));
 const backup=await until(async()=>{const dir=join(vaultA,'LifeOps虚构工作副本备份'),names=await readdir(dir);return names.find(n=>n.endsWith('.json'))?join(dir,names.find(n=>n.endsWith('.json'))):null;},'native working backup exported');
 await a.page.evaluate(()=>app.commands.executeCommandById('lifeops-assistant:restore-fictional-working-copy'));
 const modal=a.page.locator('.modal-container .modal').last(),inputs=modal.locator('input[type=text]'),restored=join(root,'Fictional-Restored');await inputs.nth(0).fill(backup);await inputs.nth(1).fill(restored);await modal.getByRole('button',{name:'预览备份',exact:true}).click();await modal.getByRole('button',{name:'恢复到这个新目录',exact:true}).click();await modal.getByText(/已恢复到/).waitFor();assert.equal(await readFile(join(restored,'共享笔记/离线纸鹤.md'),'utf8'),draft);checked('actual-native-backup-preview-and-restore-into-new-existing-plugin-vault');await a.page.screenshot({path:join(root,'shared-restored.png'),fullPage:true});
 const nativeUserData=await a.page.evaluate(()=>globalThis.electron.remote.app.getPath('userData'));const settingFile=join(nativeUserData,'lifeops-shared-client',createHash('sha256').update(vaultA).digest('hex')+'.json');assert.equal((await stat(settingFile)).mode&0o777,0o600);checked('native-device-settings-are-durable-outside-the-vault');const killedPid=a.proc.pid;a.proc.kill('SIGKILL');const killed=await a.exit;assert.equal(killed.signal,'SIGKILL');result.strongExits.push({host:a.name,...killed});await wait(600);await launch(a);await frame(a);const after=JSON.parse(await readFile(queuePath,'utf8'));assert.equal(after.pending.find(r=>r.command.path==='离线纸鹤.md').command.id,originalId);checked('actual-native-main-sigkill-reopen-keeps-original-pending-id');
 service=await startFictionalServer({...serviceOptions,port:Number(port)});await until(()=>service.store.snapshot().notes?.some(n=>n.path==='离线纸鹤.md'),'original pending acknowledged after service restart',45000);assert.equal(service.store.snapshot().notes.find(n=>n.path==='离线纸鹤.md').version,1);checked('native-offline-original-delivered-once-after-restart');
 const c=await createHost('restored',restored),freshGrant=await service.access.createLocalOwnerGrant({client:'mac-a',label:'虚构恢复新接入'});await frame(c,{connect:true,code:freshGrant.code,held:true});await c.frame.locator('#recovery-open').click();await c.frame.getByText('查看待发原话与草稿',{exact:true}).click();await c.frame.locator('#recovery-originals').filter({hasText:'虚构原生离线原话'}).waitFor();await c.frame.locator('#recovery-confirm').click();await c.frame.locator('#connection').filter({hasText:'已连接'}).waitFor();
 const restoredQueue=join(restored,'.obsidian/plugins/lifeops-shared-fictional-lab/file-sync/State.json');await until(async()=>{const s=JSON.parse(await readFile(restoredQueue,'utf8'));return s.restoreReview?.status==='accepted'&&!s.pending.length&&s.receipts.some(r=>r.command.id===originalId);},'restored original reviewed receipt');assert.equal(service.store.snapshot().notes.find(n=>n.path==='离线纸鹤.md').version,1);checked('native-restored-copy-enrolls-new-device-and-reviews-before-original-replay');
 for(const h of [c,b,a])await quit(h);result.modelCalls=modelCalls;result.completed=true;await save();
}catch(error){result.error=String(error.stack??error).replace(/[A-Za-z0-9_-]{43}/gu,'[redacted]').slice(0,12000);for(const h of hosts)try{if(h.page&&!h.page.isClosed()){await h.page.screenshot({path:join(root,'failure-'+h.name+'.png'),fullPage:true});(result.failureViews??=[]).push({host:h.name,frames:await Promise.all(h.page.frames().map(async f=>({url:f.url(),body:await f.locator('body').innerText({timeout:1500}).then(v=>v.slice(0,4000)).catch(()=>null)}))),body:(await h.page.locator('body').innerText()).slice(0,6000)});}}catch{}await save();throw error;}
finally{for(const h of hosts){if(h.proc&&h.proc.exitCode===null&&h.proc.signalCode===null){h.proc.kill('SIGKILL');result.forcedCleanup=true;await h.exit.catch(()=>{});}}if(service)await service.close();await save();}
console.log(JSON.stringify({fixtureOnly:true,root,checks:Object.keys(result.checks).length,normalExits:result.exits.length,strongExits:result.strongExits.length,completed:result.completed}));
