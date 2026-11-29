import {mkdir,lstat,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {claimCoreWriter} from '../../shared/service/core-runtime/writer-lock.mjs';
import {privateDirectory,privateBytes,check,newPrivateFile,replacePrivateJson,syncDirectory} from './private-files.mjs';
import {readMorningDelivery,validDate} from './server-status.mjs';
import {checkRecoveryRuntime} from '../offline-recovery/kit-guard.mjs';
const run=promisify(execFile),marker='LIFEOPS_FICTIONAL_MORNING_WATCH_V1\n';
const uuid=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/.test(v),hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const safePath=p=>typeof p==='string'&&p.startsWith('/')&&p.length<=512&&!/[\r\n\0]/.test(p);
export function watchConfiguration(c){
 check(c&&Object.keys(c).filter(k=>k!=='sshConnection').sort().join(',')==='dataRoot,expectedPlatformIdentity,expectedSpace,fixtureOnly,helperPath,host,nodePath,notificationsEnabled,runAs,transport'&&c.fixtureOnly===true&&['local-fixture','ssh'].includes(c.transport)&&typeof c.notificationsEnabled==='boolean'&&uuid(c.expectedSpace)&&hex(c.expectedPlatformIdentity)&&[c.dataRoot,c.helperPath,c.nodePath].every(safePath),'Invalid private watch configuration');
 check(typeof c.host==='string'&&/^[a-z_][a-z0-9_-]{0,31}@[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(c.host)&&/^[a-z_][a-z0-9_-]{0,31}$/.test(c.runAs),'Invalid SSH account');
 if(c.sshConnection!==undefined){const x=c.sshConnection;check(c.transport==='ssh'&&x&&Object.keys(x).sort().join(',')==='identityFile,knownHostsFile,port'&&Number.isSafeInteger(x.port)&&x.port>=1&&x.port<=65535&&[x.identityFile,x.knownHostsFile].every(safePath),'Invalid explicit private SSH connection');}
 return structuredClone(c);
}
export async function prepareWatch(path,configuration){const c=watchConfiguration(configuration);path=resolve(path);await mkdir(path,{mode:0o700});const root=await privateDirectory(path);await newPrivateFile(join(root,'config.json'),c);await newPrivateFile(join(root,'FICTIONAL_ONLY'),marker);await syncDirectory(root);return root;}
async function load(path){const root=await privateDirectory(resolve(path));check((await privateBytes(join(root,'FICTIONAL_ONLY'),128)).toString()===marker,'Fictional watch required');return{root,configuration:watchConfiguration(JSON.parse(await privateBytes(join(root,'config.json'),16000)))};}
const quote=v=>"'"+v.replaceAll("'","'\\''")+"'";
const sshValue=v=>'"'+v.replaceAll('\\','\\\\').replaceAll('"','\\"')+'"';
export function sshArguments(c,date){
 watchConfiguration(c);check(validDate(date),'Valid date required');
 const command=['sudo','-n','-u',c.runAs,'--',c.nodePath,c.helperPath,'--fictional',c.dataRoot,'--date',date].map(quote).join(' ');
 const connection=c.sshConnection?['-F','/dev/null','-p',String(c.sshConnection.port),'-i',c.sshConnection.identityFile,'-o','IdentitiesOnly=yes','-o','UserKnownHostsFile='+sshValue(c.sshConnection.knownHostsFile),'-o','GlobalKnownHostsFile=/dev/null']:[];
 return [...connection,'-T','-o','BatchMode=yes','-o','PasswordAuthentication=no','-o','KbdInteractiveAuthentication=no','-o','StrictHostKeyChecking=yes','-o','ForwardAgent=no','-o','ConnectTimeout=5','-o','ServerAliveInterval=2','-o','ServerAliveCountMax=1','--',c.host,command];
}
export async function verifySshInputs(c){
 watchConfiguration(c);if(!c.sshConnection)return;
 for(const path of[c.sshConnection.identityFile,c.sshConnection.knownHostsFile]){const x=await lstat(path);check(x.isFile()&&!x.isSymbolicLink()&&x.nlink===1&&x.uid===process.getuid?.()&&(x.mode&0o077)===0&&x.size>0&&x.size<=65536&&await realpath(path)===path,'SSH identity and host keys must be private regular files');}
}

async function probe(c,date){
 if(c.transport==='local-fixture')return readMorningDelivery(c.dataRoot,date);
 await verifySshInputs(c);
 const {stdout}=await run('/usr/bin/ssh',sshArguments(c,date),{timeout:15000,maxBuffer:16384,encoding:'utf8'});
 return JSON.parse(stdout);
}
function parts(now){check(now instanceof Date&&Number.isFinite(+now),'Valid local clock required');const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(r=>[r.type,r.value]));return{date:p.year+'-'+p.month+'-'+p.day,minutes:Number(p.hour)*60+Number(p.minute)};}
function verifyStatus(s,c,date){
 check(s&&Object.keys(s).sort().join(',')==='date,fixtureOnly,generated,phase,platformAcknowledged,platformIdentitySha256,serviceSpace,sourceRevision,version'&&s.fixtureOnly===true&&s.version===1&&s.date===date&&s.serviceSpace===c.expectedSpace&&s.platformIdentitySha256===c.expectedPlatformIdentity&&Number.isSafeInteger(s.sourceRevision)&&s.sourceRevision>=0&&typeof s.generated==='boolean'&&typeof s.platformAcknowledged==='boolean'&&['not-queued','outbox','platform-acknowledged'].includes(s.phase)&&s.platformAcknowledged===(s.phase==='platform-acknowledged')&&(!s.platformAcknowledged||s.generated),'Morning identity or status mismatch');return s;
}
function validateState(state){
 check(state&&Object.keys(state).sort().join(',')==='days,fixtureOnly,version'&&state.fixtureOnly===true&&state.version===1&&state.days&&typeof state.days==='object'&&!Array.isArray(state.days)&&Object.keys(state.days).length<=3660,'Invalid retained morning check');
 for(const[date,row]of Object.entries(state.days)){check(validDate(date)&&row&&Object.keys(row).every(k=>['platformAcknowledged','checkedAt','sourceRevision','reason','notificationAttempted','notificationResult'].includes(k))&&typeof row.platformAcknowledged==='boolean'&&typeof row.checkedAt==='string'&&Number.isFinite(Date.parse(row.checkedAt))&&parts(new Date(row.checkedAt)).date===date,'Invalid retained morning day');if(row.sourceRevision!==undefined)check(Number.isSafeInteger(row.sourceRevision)&&row.sourceRevision>=0,'Invalid retained source revision');if(row.reason!==undefined)check(['unverified','outbox','not-queued'].includes(row.reason),'Invalid retained warning');if(row.notificationAttempted!==undefined)check(typeof row.notificationAttempted==='boolean'&&['unconfirmed','disabled','request-accepted','request-failed'].includes(row.notificationResult)&&row.notificationAttempted===(row.notificationResult!=='disabled'),'Invalid retained notification claim');else check(row.platformAcknowledged===true&&row.notificationResult===undefined,'Missing retained notification claim');}
 return state;
}
const reasons={unverified:'无法核对服务或原送达凭证',outbox:'晨报仍在排队，平台尚未确认送达','not-queued':'晨报尚未排入发送队列'};
export async function checkMorning(path,{now=new Date(),readStatus=probe,notify,afterClaim}={}){
 const time=parts(now),{root,configuration:c}=await load(path);
 if(time.minutes<450)return{fixtureOnly:true,date:time.date,outcome:'before-07:30'};
 const release=await claimCoreWriter(root);
 try{
  let state;try{state=JSON.parse(await privateBytes(join(root,'State.json')));}catch(e){if(e.code!=='ENOENT')throw e;state={fixtureOnly:true,version:1,days:{}};}
  validateState(state);
  const old=state.days[time.date];
  if(old?.platformAcknowledged===true)return{fixtureOnly:true,date:time.date,outcome:'already-verified'};
  let result,reason='unverified';try{result=verifyStatus(await readStatus(c,time.date),c,time.date);reason=result.phase;}catch{}
  if(result?.platformAcknowledged){state.days[time.date]={...old,platformAcknowledged:true,checkedAt:now.toISOString(),sourceRevision:result.sourceRevision};await replacePrivateJson(root,'State.json',state);return{fixtureOnly:true,date:time.date,outcome:'platform-acknowledged'};}
  const text=time.date+' 晨报尚未验证送达：'+reasons[reason]+'。请打开飞书核对；本检查不会补发晨报或修改任务。';
  const warnings=join(root,'Warnings');try{await mkdir(warnings,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}await privateDirectory(warnings);
  const warning=join(warnings,time.date+'.txt');try{await newPrivateFile(warning,text+'\n');await syncDirectory(warnings);}catch(e){if(e.code!=='EEXIST')throw e;await privateBytes(warning,2048);}
  if(old?.notificationAttempted)return{fixtureOnly:true,date:time.date,outcome:'warning-already-attempted',warningFile:warning};
  state.days[time.date]={platformAcknowledged:false,reason,checkedAt:now.toISOString(),notificationAttempted:c.notificationsEnabled,notificationResult:c.notificationsEnabled?'unconfirmed':'disabled'};
  await replacePrivateJson(root,'State.json',state);
  if(!c.notificationsEnabled)return{fixtureOnly:true,date:time.date,outcome:'warning-retained-not-notified',warningFile:warning};
  await afterClaim?.();
  try{check(typeof notify==='function','Explicit local notification sender required');await notify(text);state.days[time.date].notificationResult='request-accepted';}catch{state.days[time.date].notificationResult='request-failed';}
  await replacePrivateJson(root,'State.json',state);
  return{fixtureOnly:true,date:time.date,outcome:state.days[time.date].notificationResult,warningFile:warning};
 }finally{await release();}
}
export function launchAgentTemplate({nodePath,scriptPath,watchRoot,label='local.lifeops.fictional.morning-watch'}){check([nodePath,scriptPath,watchRoot].every(safePath)&&/^[a-z0-9.-]+$/.test(label),'Invalid explicit launch-agent paths');const xml=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>'+xml(label)+'</string><key>ProgramArguments</key><array>'+[nodePath,scriptPath,'check','--fictional',watchRoot].map(s=>'<string>'+xml(s)+'</string>').join('')+'</array><key>StartCalendarInterval</key><dict><key>Hour</key><integer>7</integer><key>Minute</key><integer>30</integer></dict><key>RunAtLoad</key><true/></dict></plist>\n';}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const a=process.argv.slice(2);
 try{check(a.length===3&&a[0]==='check'&&a[1]==='--fictional','Explicit check --fictional root required');await checkRecoveryRuntime(fileURLToPath(new URL('../../Runtime/core',import.meta.url)));const notify=async text=>{check(process.platform==='darwin','macOS notification transport required');await run('/usr/bin/osascript',['-e','display notification '+JSON.stringify(text)+' with title "LifeOps 晨报检查"'],{timeout:10000,maxBuffer:2048});};console.log(JSON.stringify(await checkMorning(a[2],{notify})));}catch{console.error(JSON.stringify({fixtureOnly:true,error:'晨报检查未完成，原记录保留；未修改业务资料。'}));process.exitCode=1;}
}
