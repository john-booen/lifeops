import {fictionalServiceOrigin,fictionalListenHost} from './obsidian-lab/service-endpoint.mjs';
import {CORE_AUTH_MARKER,CORE_TLS_MARKER} from './core-markers.mjs';
import {createServer} from 'node:http';import {createServer as createHttpsServer} from 'node:https';
import {fictionalTlsOptions,assertTransportPolicy,retainHttpsPolicy,loadFictionalTlsSettings} from './secure-transport.mjs';import {readFile,mkdtemp,realpath,open} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join,dirname,resolve} from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';
import {FictionalSharedStore,CommandError} from './store.mjs';
import {FictionalAccess,AccessError} from './access.mjs';
import {sharedNotesSnapshot} from './notes.mjs';
const root=dirname(fileURLToPath(import.meta.url));
const assets=new Map([['/',['index.html','text/html; charset=utf-8']],...['task-drafts','idea-task-command','entity-editor-ui','entity-drafts','entity-commands','activity-commands','activity-drafts','activities-client','task-schedule-web','task-editor','task-editor-ui','task-move-ui','task-confirmation-ui','chat-drafts','chat-draft-ui','capture-drafts','capture-draft-ui','task-display','client','transport','access-client','access-activity','note-client','source-reference-client','source-reference-view','client-backup','client-backup-ui','client-recovery','client-history','recovery-proof'].map(name=>['/'+name+'.mjs',[name+'.mjs','text/javascript; charset=utf-8']]),['/styles.css',['styles.css','text/css; charset=utf-8']],['/sw.js',['sw.js','text/javascript; charset=utf-8']]]);
const exports=new Set(['State.json','Tasks.md','Captures.md','Conversations.md','MorningBriefings.md']);
function json(response,status,value){response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});response.end(JSON.stringify(value));}
async function body(request,limit=32768){
  if(!request.headers['content-type']?.startsWith('application/json'))throw new CommandError('请提交JSON操作',415);
  let size=0;const chunks=[];for await(const chunk of request){size+=chunk.length;if(size>limit)throw new CommandError('操作内容过长',413);chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new CommandError('JSON格式无效');}
}
function stateForClients(store){const state=store.snapshot();delete state.operations;return state;}
function headers(response){
  response.setHeader('X-Content-Type-Options','nosniff');response.setHeader('Referrer-Policy','no-referrer');
  response.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; worker-src 'self'; frame-ancestors 'self' app: obsidian:; base-uri 'none'; form-action 'self'");
}
export async function startFictionalServer({folder,port=0,host='127.0.0.1',accessMode='required',accessNow,morningNow=()=>new Date(),morningIntervalMs=60000,tls,coreRuntime,serviceOrigin}={}){
  fictionalListenHost(host);
  const endpoint=serviceOrigin===undefined?undefined:fictionalServiceOrigin(serviceOrigin);
  if((host!=='127.0.0.1'||endpoint)&&(!tls||accessMode!=='required'||endpoint?.protocol==='http:'))throw new CommandError('固定或私网虚构入口必须启用HTTPS和设备接入验证');
  const tlsOptions=fictionalTlsOptions(tls,endpoint?.hostname??host);if(tlsOptions&&accessMode!=='required')throw new CommandError('HTTPS虚构服务必须启用设备接入验证');
  if(typeof coreRuntime?.bundleDirectory!=='string'||!coreRuntime.bundleDirectory.trim())throw new CommandError('必须明确提供对应的日用核心构建 coreRuntime.bundleDirectory，不启用旧JSON任务模式');
  folder??=await realpath(await mkdtemp(join(tmpdir(),'lifeops-three-client-fictional-')));
  if(!['required','fixture-open'].includes(accessMode))throw new CommandError('接入模式无效');
  await assertTransportPolicy(folder,!!tlsOptions);
  const backend=await (await import('./core-runtime/shared-backend.mjs')).createFictionalCoreBackend(coreRuntime);
  const store=await FictionalSharedStore.open(folder,{backend}),streams=new Set();let origin,access;
  try{await assertTransportPolicy(store.folder,!!tlsOptions);if(tlsOptions)await retainHttpsPolicy(store.folder);if(accessMode==='fixture-open'){if([CORE_AUTH_MARKER,CORE_TLS_MARKER].includes(await readFile(join(store.folder,'FICTIONAL_ONLY'),'utf8')))throw new AccessError('受控虚构库不能关闭设备接入验证',403);}else access=await FictionalAccess.open(store.folder,accessNow?{now:accessNow}:{});}
  catch(error){await store.close();throw error;}
  const cookieName=client=>(tlsOptions?'__Host-lo_':'lo_')+access.realmId.replaceAll('-','')+'_'+client.replaceAll('-','_');
  const actorFor=(request,url)=>{
    const hint=request.headers['x-lifeops-client']??url.searchParams.get('client');let token;
    if(request.headers.authorization){const match=/^Bearer ([A-Za-z0-9_-]{43})$/u.exec(request.headers.authorization);if(!match)throw new AccessError('接入凭证格式无效');token=match[1];}
    else{
      const pairs=(request.headers.cookie??'').split(';').map(pair=>pair.trim().split('='));const names=hint?[hint]:['mac-a','mac-b','phone'];
      for(const client of names){if(!['mac-a','mac-b','phone'].includes(client))throw new AccessError('入口无效',400);const matches=pairs.filter(([name])=>name===cookieName(client));if(matches.length>1)throw new AccessError('重复的接入凭证');if(matches[0])try{return access.authenticate(matches[0][1],hint);}catch(error){if(hint)throw error;}}
      throw new AccessError('请先接入此设备');
    }
    return access.authenticate(token,hint);
  };
  const sessionCookie=(device,token)=>cookieName(device.client)+'='+token+'; HttpOnly; SameSite=Strict; Path=/; '+(tlsOptions?'Secure; ':'')+'Max-Age='+Math.max(0,Math.floor((device.expiresAt-access.now())/1000));
  const invalidateStream=entry=>{if(entry.response.destroyed||entry.response.writableEnded)return;entry.response.write('event: access-revoked\ndata: {}\n\n');entry.response.end();};
  const unsubscribe=access?.subscribeRevocations(id=>{for(const entry of streams)if(entry.actor.deviceId===id)invalidateStream(entry);});
  const scope=()=>({serviceSpace:store.lineage.spaceId,serviceHistory:store.historyAt(),...(access?{serviceRealm:access.realmId}:{})});
  const clientState=()=>({...stateForClients(store),...scope()});
  const broadcast=()=>{for(const entry of streams){if(access&&!access.isActive(entry.actor))invalidateStream(entry);else entry.response.write('event: change\ndata: '+JSON.stringify({revision:store.snapshot().revision})+'\n\n');}};
  let morningTimer;const tickMorning=async()=>{const result=await store.publishMorning(morningNow());if(result.delivered)broadcast();return result;};
  const tickEvening=async()=>{const result=await store.publishEvening(morningNow());if(result.delivered)broadcast();return result;};
  const create=listener=>tlsOptions?createHttpsServer(tlsOptions,listener):createServer(listener);
  const server=create(async(request,response)=>{
    let url,submittedCommand;
    headers(response);
    try{
      if(request.headers.host!==new URL(origin).host)throw new CommandError('服务地址不匹配',403);
      if(request.headers.origin&&request.headers.origin!==origin)throw new CommandError('来源不属于此虚构服务',403);
      url=new URL(request.url,origin);
      if(request.method==='GET'&&url.pathname==='/health')return json(response,200,{fixtureOnly:true,authentication:access?'required':'fixture-open',...(!access?{revision:store.snapshot().revision}:{})});
      if(request.method==='GET'&&assets.has(url.pathname)){
        const [file,type]=assets.get(url.pathname),contents=await readFile(join(root,file));response.writeHead(200,{'Content-Type':type,'Cache-Control':'no-cache',...(file==='sw.js'?{'Service-Worker-Allowed':'/'}:{})});response.end(contents);return;
      }
      if(request.method==='POST'&&['/api/access/enroll','/api/access/enroll-native'].includes(url.pathname)){
        if(!access)throw new CommandError('此夹具没有设备接入层',404);
        if(url.pathname.endsWith('-native')&&request.headers.origin)throw new AccessError('原生接入仅供桌面宿主完成',403);
        const enrolled=await access.enroll(await body(request));
        if(!url.pathname.endsWith('-native'))response.setHeader('Set-Cookie',sessionCookie(enrolled.device,enrolled.token));
        return json(response,200,{fixtureOnly:true,device:enrolled.device,replayed:enrolled.replayed,...(url.pathname.endsWith('-native')?{deviceToken:enrolled.token}:{})});
      }
      const actor=access?actorFor(request,url):null;
      if(access&&request.method==='POST'&&!request.headers.authorization&&request.headers.origin!==origin)throw new AccessError('请从当前入口提交操作',403);
      const guarded=task=>access?access.withSession(actor,task):task(null);
      const guardedRead=task=>guarded(()=>store.withSnapshot(()=>task()));
      if(request.method==='GET'&&url.pathname==='/api/access/session')return json(response,200,{fixtureOnly:true,authentication:access?'required':'fixture-open',...(access?await guarded(device=>({device,realmId:access.realmId,renewalRecommended:device.expiresAt-access.now()<=7*86400000})):{device:null})});
      if(access&&request.method==='POST'&&url.pathname==='/api/access/renew'){
        const result=await access.renew(actor,await body(request));
        if(!request.headers.authorization){const name=cookieName(result.device.client),token=(request.headers.cookie??'').split(';').map(pair=>pair.trim().split('=')).find(([key])=>key===name)?.[1];response.setHeader('Set-Cookie',sessionCookie(result.device,token));}
        return json(response,200,{fixtureOnly:true,...result});
      }
      if(access&&request.method==='GET'&&url.pathname==='/api/access/devices')return json(response,200,{fixtureOnly:true,devices:await access.list(actor)});
      if(access&&request.method==='POST'&&url.pathname==='/api/access/invite')return json(response,200,{fixtureOnly:true,invite:await access.invite(actor,await body(request))});
      if(access&&request.method==='POST'&&url.pathname==='/api/access/revoke'){const input=await body(request);return json(response,200,{fixtureOnly:true,...await access.revoke(actor,input.deviceId)});}
      if(access&&request.method==='POST'&&url.pathname==='/api/access/logout'){const result=await access.logout(actor);response.setHeader('Set-Cookie',cookieName(result.device.client)+'=; HttpOnly; SameSite=Strict; Path=/; '+(tlsOptions?'Secure; ':'')+'Max-Age=0');return json(response,200,{fixtureOnly:true,...result});}
      if(request.method==='GET'&&url.pathname==='/api/state')return json(response,200,await guardedRead(clientState));
      if(request.method==='GET'&&url.pathname==='/api/operation')return json(response,200,await guardedRead(()=>{const id=url.searchParams.get('id');if(!/^[A-Za-z0-9-]{1,80}$/u.test(id??''))throw new CommandError('原操作编号无效',400);const state=store.snapshot();if(!Object.hasOwn(state.operations,id))throw new CommandError('没有查到这份已保存操作，原输入保留',404);const row=state.operations[id];return{fixtureOnly:true,operationId:id,commandSha256:row.digest,receipt:row.receipt,sourceRevision:state.revision,...scope()};}));
      if(request.method==='GET'&&url.pathname==='/api/undo-details')return json(response,200,await guardedRead(async()=>({...await backend.readUndoDetails(store.snapshot(),url.searchParams.get('operationId')),...scope()})));
      if(request.method==='GET'&&url.pathname==='/api/activity-details')return json(response,200,await guardedRead(async()=>({...await backend.readActivityDetails(url.searchParams.get('kind'),url.searchParams.get('id'),url.searchParams.get('date')),...scope()})));
      if(request.method==='GET'&&url.pathname==='/api/activities')return json(response,200,await guardedRead(async()=>({...await backend.readActivities(url.searchParams.get('date'),store.snapshot().revision),...scope()})));
      if(request.method==='GET'&&url.pathname==='/api/export')return json(response,200,await guardedRead(()=>store.exportBundle()));
      if(request.method==='GET'&&url.pathname==='/api/notes')return json(response,200,await guardedRead(()=>({...sharedNotesSnapshot(store.snapshot()),...scope()})));
      if(request.method==='GET'&&url.pathname==='/api/recovery'){
        const text=url.searchParams.get('revision');if(typeof text!=='string'||!/^\d{1,10}$/u.test(text))throw new CommandError('恢复核对需要本机已保存的历史版本');return json(response,200,await guardedRead(()=>({fixtureOnly:true,...scope(),revision:store.snapshot().revision,historyAt:store.historyAt(Number(text)),notes:sharedNotesSnapshot(store.snapshot()),state:clientState()})));
      }
      if(request.method==='GET'&&url.pathname==='/api/backup'){
        response.setHeader('Content-Disposition','attachment; filename="lifeops-fictional-backup-'+store.snapshot().revision+'.json"');return json(response,200,await guarded(async()=>(await import('./core-runtime/backup.mjs')).makeCoreFictionalBackup(store)));
      }
      if(request.method==='POST'&&url.pathname==='/api/commands'){
        const command=await body(request,512*1024);if(['completeReminderTask','submitReminderForm'].includes(command.type))throw new CommandError('提醒按钮须通过已签名的回调入口',403);const result=await guarded(async device=>{if(device&&command.client!==device.client)throw new AccessError('不能用此凭证冒充其他入口',403);if(request.headers['x-lifeops-space']&&request.headers['x-lifeops-space']!==store.lineage.spaceId||request.headers['x-lifeops-realm']&&request.headers['x-lifeops-realm']!==access?.realmId)throw Object.assign(new CommandError('服务范围已变化，原请求保留，请先核对恢复',409),{code:'SERVICE_SCOPE_CHANGED'});if(command.type==='configureMorning'&&access&&device.role!=='owner')throw new AccessError('共享晨报由设备管理入口设置',403);submittedCommand=command;const receipt=await store.submit(command);await tickMorning();return {receipt,state:clientState()};});broadcast();return json(response,200,result);
      }
      if(request.method==='GET'&&url.pathname==='/api/events'){
        await guardedRead(()=>{response.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'keep-alive'});const entry={response,actor};streams.add(entry);response.write('event: change\ndata: '+JSON.stringify({revision:store.snapshot().revision})+'\n\n');const timer=setInterval(()=>{if(access&&!access.isActive(actor))invalidateStream(entry);else response.write(': keepalive\n\n');},15000);timer.unref();request.once('close',()=>{clearInterval(timer);streams.delete(entry);});});return;
      }
      if(request.method==='GET'&&url.pathname.startsWith('/exports/')){
        const name=url.pathname.slice('/exports/'.length);if(!exports.has(name))throw new CommandError('导出不存在',404);
        if(!store.exportDirectory)throw new CommandError('尚无已保存的共享资料',404);
        const contents=await guardedRead(()=>{const contents=store.exportBundle().files[name];if(contents===undefined)throw new CommandError('尚无对应的共享导出',404);return contents;});response.writeHead(200,{'Content-Type':name.endsWith('.json')?'application/json; charset=utf-8':'text/markdown; charset=utf-8','Cache-Control':'no-store','Content-Disposition':`attachment; filename="${name}"`});response.end(contents);return;
      }
      throw new CommandError('入口不存在',404);
    }catch(error){if(response.headersSent){response.destroy();return;}const known=error instanceof CommandError||error instanceof AccessError;let pendingHint;
      if(known&&error.code==='CORE_PENDING_ORIGINAL'&&url?.pathname==='/api/state'){
        const revision=url.searchParams.get('knownRevision');
        if(/^\d{1,10}$/u.test(revision??''))try{pendingHint={pendingOriginal:error.pendingOriginal,pendingSource:{serviceSpace:store.lineage.spaceId,serviceRealm:access?.realmId??null,historyAt:store.historyAt(Number(revision))}};}catch{}
      }
      const originalPending=backend.pending,uncertain=known&&error.status<500&&url?.pathname==='/api/commands'&&submittedCommand&&originalPending&&backend.canonicalOutcomePending&&JSON.stringify(originalPending.command)===JSON.stringify(submittedCommand);if(uncertain)return json(response,503,{fixtureOnly:true,code:'CORE_PENDING_ORIGINAL',error:'原请求的保存结果仍待核对，原编号与输入已保留'});
      json(response,known?error.status:500,{error:known?error.message:'虚构服务暂未完成本次请求',...(known&&error.code?{code:error.code}:{}),...pendingHint,fixtureOnly:true});}
  });
  server.requestTimeout=10000;server.headersTimeout=10000;
  try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});}
  catch(error){await access?.close();await store.close();throw error;}
  origin=endpoint?.origin??(tlsOptions?'https':'http')+'://'+host+':'+server.address().port;
  try{await tickMorning();}catch(error){await new Promise(resolve=>server.close(resolve));await access?.close();await store.close();throw error;}if(morningIntervalMs>0){morningTimer=setInterval(()=>void tickMorning().catch(()=>{}),morningIntervalMs);morningTimer.unref();}
  let closing;return {origin,listenOrigin:(tlsOptions?'https':'http')+'://'+host+':'+server.address().port,folder,store,access,tickMorning,tickEvening,close(){return closing??=(async()=>{clearInterval(morningTimer);unsubscribe?.();for(const entry of streams)entry.response.end();await new Promise((resolve,reject)=>{server.close(error=>error?reject(error):resolve());server.closeIdleConnections();});await access?.close();await store.close();})();}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const args=process.argv.slice(2);if(args.shift()!=='--fictional')throw new Error('启动时必须明确提供 --fictional');
  const options={};let ownerVault,ownerRecovery=false,ownerClient='mac-a',tlsSettings,backupSettings,backups,localProviderEndpoint,feishuSettings,feishu,channelSettings,modelSettings,appSettings;
  for(let i=0;i<args.length;i+=2){
    if(args[i]==='--origin')options.serviceOrigin=args[i+1];else if(args[i]==='--host')options.host=args[i+1];
    else if(args[i]==='--data-dir')options.folder=resolve(args[i+1]);else if(args[i]==='--port')options.port=Number(args[i+1]);
    else if(args[i]==='--core-bundle')options.coreRuntime={bundleDirectory:resolve(args[i+1])};else if(args[i]==='--tls-settings')tlsSettings=resolve(args[i+1]);
    else if(args[i]==='--backup-settings')backupSettings=resolve(args[i+1]);
    else if(args[i]==='--feishu-settings')feishuSettings=resolve(args[i+1]);
    else if(args[i]==='--feishu-app-settings')appSettings=resolve(args[i+1]);
    else if(args[i]==='--local-http-provider')localProviderEndpoint=args[i+1];
    else if(args[i]==='--model-settings')modelSettings=resolve(args[i+1]);
    else if(['--owner-vault','--recover-owner-vault'].includes(args[i])){if(ownerVault)throw Error('管理员入口仅选一种');ownerVault=resolve(args[i+1]);ownerRecovery=args[i]==='--recover-owner-vault';}
    else if(args[i]==='--owner-client')ownerClient=args[i+1];else throw new Error('未知启动参数');
  }
  if(!options.coreRuntime)throw Error('旧JSON虚构执行模式已停用；启动必须明确提供 --core-bundle，对应原LifeOps核心。原目录未改动。');
  if(appSettings&&feishuSettings)throw Error('Only one Feishu transport may be selected');
  if(modelSettings&&localProviderEndpoint!==undefined)throw Error('Only one explicit model transport may be selected');
  if(modelSettings){const {loadFictionalServerModelSettings}=await import('./core-runtime/server-provider-settings.mjs');options.coreRuntime.serverProvider=await loadFictionalServerModelSettings(modelSettings);}
  if(feishuSettings){const {loadFictionalSdkSettings}=await import('./feishu-sdk/runtime-settings.mjs');channelSettings=await loadFictionalSdkSettings(feishuSettings);}
  if(appSettings){const{loadConfiguredAppSettings}=await import('./feishu-sdk/app-settings.mjs');channelSettings=await loadConfiguredAppSettings(appSettings);}
  if(localProviderEndpoint!==undefined)options.coreRuntime.localHttpProvider={fixtureOnly:true,endpoint:localProviderEndpoint};
  if(tlsSettings)options.tls=await loadFictionalTlsSettings(tlsSettings,options.serviceOrigin?fictionalServiceOrigin(options.serviceOrigin).hostname:options.host??'127.0.0.1');
  const service=await startFictionalServer(options);
  try{if(ownerVault){
    const {prepareFictionalLab}=await import('./obsidian-lab/prepare-lab.mjs'),spec={client:ownerClient,label:'虚构设备管理入口'};
    const prepareCredential=async owner=>{
      const lab=await prepareFictionalLab({folder:ownerVault,origin:service.origin,client:ownerClient,deviceToken:owner.token});
      const plugin=join(lab.folder,'.obsidian/plugins/lifeops-shared-fictional-lab');
      for(const path of [join(plugin,'data.json'),plugin,dirname(plugin),dirname(dirname(plugin)),lab.folder,dirname(lab.folder)]){
        const file=await open(path,'r');try{await file.sync();}finally{await file.close();}
      }
    };
    if(ownerRecovery)await service.access.recoverLocalOwner(spec,{reason:'虚构管理员接入丢失，服务器本地恢复',prepareCredential});
    else await prepareCredential(await service.access.createOwner(spec));
  }
  if(channelSettings){try{if(appSettings){const{startConfiguredFeishuRuntime}=await import('./feishu-sdk/app-runtime.mjs');feishu=await startConfiguredFeishuRuntime(service,channelSettings.configuration,{signingKey:channelSettings.signingKey,appSecret:channelSettings.appSecret});}else{const{startFictionalSdkRuntime}=await import('./feishu-sdk/runtime.mjs');feishu=await startFictionalSdkRuntime(service,channelSettings.configuration,{signingKey:channelSettings.signingKey});}}finally{channelSettings.signingKey.fill(0);}}
  if(backupSettings){const runtime=await import('./backup-age/runtime.mjs');backups=await runtime.startFictionalBackupRuntime(service,await runtime.loadFictionalBackupSettings(backupSettings),{...(feishu?{queue:feishu.queue}:{})});}
  }catch(error){channelSettings?.signingKey.fill(0);await backups?.close();await feishu?.close();await service.close();throw error;}
  console.log(JSON.stringify({fixtureOnly:true,origin:service.origin,listenOrigin:service.listenOrigin,folder:service.folder,pid:process.pid,authentication:'required',...(ownerVault?{ownerVault}:{}),...(feishu?{feishu:feishu.status()}:{}),...(backups?{encryptedBackups:{enabled:true,root:backups.root,statusFile:join(backups.root,'LAST_RESULT.json'),dailyAfter:'03:00 Asia/Shanghai',...(backups.replicaStatusFile?{replicaStatusFile:backups.replicaStatusFile}:{}),...(backups.replicaTransportStatusFile?{replicaTransportStatusFile:backups.replicaTransportStatusFile}:{})}}:{})}));
  let closing=false;const close=async()=>{if(closing)return;closing=true;await backups?.close();await feishu?.close();await service.close();};process.once('SIGTERM',close);process.once('SIGINT',close);
}
