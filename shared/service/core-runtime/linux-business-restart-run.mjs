import assert from 'node:assert/strict';
import {execFileSync,spawnSync,spawn} from 'node:child_process';
import {readFile,writeFile,mkdtemp,mkdir,cp,rm,realpath} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {resolve,dirname,join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout} from 'node:timers/promises';
import {buildFictionalCore} from './build.mjs';
import {context,image} from './linux-lease-fixture.mjs';

assert(process.argv.length===4&&process.argv[2]==='--fictional'&&isAbsolute(process.argv[3]),'Explicit new fictional report required');
const output=process.argv[3],here=dirname(fileURLToPath(import.meta.url)),repo=resolve(here,'../../..');
const coreRoot=process.env.LIFEOPS_CORE_SOURCE||resolve(repo,'../lifeops'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(...args)=>execFileSync('/opt/homebrew/bin/git',['-C',repo,...args],{encoding:'utf8'}).trim();
assert.equal(git('status','--porcelain'),'','Use committed prototype input');
const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-linux-business-restart-'))),packageRoot=join(root,'package');await mkdir(packageRoot);
const suffix=randomUUID(),name='lifeops-core-restart-'+suffix,volume=name,second=name+'-second',prototypeCommit=git('rev-parse','HEAD');
const docker=(...args)=>execFileSync('docker',['--context',context,...args],{encoding:'utf8',timeout:25000,maxBuffer:2*1024*1024}).trim();
const vm=(...args)=>execFileSync('colima',['--profile','lifeops-fictional','ssh','--',...args],{encoding:'utf8',timeout:20000}).trim();
const inspect=()=>JSON.parse(docker('inspect',name))[0];
const logs=container=>{const result=spawnSync('docker',['--context',context,'logs',container],{encoding:'utf8',timeout:15000,maxBuffer:2*1024*1024});assert.equal(result.status,0);return(result.stdout??'')+(result.stderr??'');};
const lines=()=>logs(name).split('\n').flatMap(line=>{try{return[JSON.parse(line)];}catch{return[];}});
const clientArgs=command=>['--context',context,'exec',name,'node','prototypes/shared-lifeops/core-runtime/linux-business-client.mjs','--fictional',JSON.stringify(command)];
const command=input=>JSON.parse(execFileSync('docker',clientArgs(input),{encoding:'utf8',timeout:15000,maxBuffer:512000}));
const wait=async(check,ms=20000)=>{const deadline=Date.now()+ms;while(Date.now()<deadline){const value=check();if(value)return value;await setTimeout(200);}throw Error('Fictional container condition timed out');};
const result={fixtureOnly:true,context,image,prototypeCommit,completed:false,realDevices:false,realProviders:false,systemdBusinessRestartTested:false};
let created=false,secondCreated=false,volumeCreated=false,completed=false,pending;
try{
 const mounts=spawnSync('colima',['--profile','lifeops-fictional','ssh','--','sh','-c','findmnt -rn -t virtiofs,9p,fuse.sshfs -o TARGET,SOURCE || test $? -eq 1'],{encoding:'utf8',timeout:20000});
 assert.equal(mounts.status,0);assert.equal(mounts.stdout.trim(),'','Do not run with host directory shares');
 const manifest=await buildFictionalCore({coreRoot,outdir:join(packageRoot,'core')});
 Object.assign(result,{coreCommit:manifest.coreCommit,coreSha256:manifest.sha256,vmHostDirectoryShares:0});
 const archive=join(root,'prototype-source.tar');git('archive','--format=tar','--output='+archive,prototypeCommit,'prototypes/shared-lifeops');
 execFileSync('/usr/bin/tar',['-xf',archive,'-C',packageRoot]);result.prototypeArchiveSha256=sha(await readFile(archive));
 const require=createRequire(join(coreRoot,'package.json')),wsRoot=dirname(require.resolve('ws/package.json'));
 await mkdir(join(packageRoot,'node_modules'));await cp(wsRoot,join(packageRoot,'node_modules/ws'),{recursive:true,dereference:true});
 docker('volume','create',volume);volumeCreated=true;
 const create=container=>docker('create','--name',container,'--restart',container===name?'on-failure:1':'no','--network','none','--memory','512m','--cpus','1',
  '--mount','type=volume,src='+volume+',dst=/data','--env','LIFEOPS_CORE_PREBUILT=/fixture/core','--workdir','/fixture','--entrypoint','node',image,
  'prototypes/shared-lifeops/core-runtime/linux-business-service.mjs','--fictional','/data/fixture');
 create(name);created=true;docker('cp',packageRoot+'/.',name+':/fixture');docker('start',name);
 const first=await wait(()=>lines().find(row=>row.ready));assert.equal(first.pid,1);assert.equal(first.boot,1);assert.equal(first.facts.tasks.length,0);
 const state=inspect();assert.equal(state.HostConfig.NetworkMode,'none');assert.equal(state.Mounts.length,1);assert.equal(state.Mounts[0].Type,'volume');assert(!state.HostConfig.Binds?.length);
 const preview=command({id:'fictional-linux-preview',client:'phone',type:'startChat',content:'2026-11-28 15:15，提醒虚构青纸容器恢复提醒。先给我确认卡，等我确认后再保存。'});
 assert.equal(preview.state.tasks.length,0);assert.equal(preview.state.confirmations.length,1);
 const confirm={id:'fictional-linux-confirm',client:'mac-b',type:'confirm',confirmationId:preview.state.confirmations[0].id};
 const child=spawn('docker',clientArgs(confirm),{stdio:['ignore','pipe','pipe']});let pendingLog='';child.stdout.on('data',bytes=>{pendingLog+=bytes;});child.stderr.on('data',bytes=>{pendingLog+=bytes;});
 pending=new Promise(resolve=>{child.once('error',error=>resolve({error:error.message}));child.once('exit',(code,signal)=>resolve({code,signal}));});
 const saved=await wait(()=>lines().find(row=>row.event==='canonical-saved-before-shared-receipt'));assert.equal(saved.facts.tasks.length,1);
 const task=saved.facts.tasks[0];assert.equal(task.time,'15:15');assert.equal(task.endTime??'','');assert.equal(task.date,'2026-11-28');assert(saved.facts.verifiedCreations.length>0);
 const hostPid=inspect().State.Pid;assert(Number.isSafeInteger(hostPid)&&hostPid>1);
 vm('sudo','kill','-9',String(hostPid));
 const recovered=await wait(()=>{const state=inspect(),rows=lines().filter(row=>row.ready);return state.RestartCount===1&&state.State.Running&&rows.length===2?rows[1]:null;});
 assert.equal(recovered.pid,1);assert.equal(recovered.boot,2);assert.equal(recovered.facts.models,0);assert.equal(recovered.facts.taskDbSha256,saved.facts.taskDbSha256);assert.deepEqual(recovered.facts.tasks,saved.facts.tasks);assert.deepEqual(recovered.facts.verifiedCreations,saved.facts.verifiedCreations);
 const interrupted=await pending;assert.notEqual(interrupted.code,0,'Unacknowledged command must be interrupted by actual PID 1 death');
 const replay=command(confirm);assert(replay.receipt.replayed);assert.equal(replay.state.tasks.length,1);assert.equal(replay.state.tasks[0].id,task.id);assert.deepEqual(replay.state.tasks,recovered.facts.sharedTasks);
 const crossClient=command({...confirm,id:'fictional-linux-other-confirm',client:'mac-a'});assert(crossClient.receipt.replayed);assert.deepEqual(crossClient.state.tasks,replay.state.tasks);
 const readback=command({readState:true});assert.deepEqual(readback.tasks,replay.state.tasks);
 const canonical=command({readCanonical:true});assert.equal(canonical.taskDbSha256,saved.facts.taskDbSha256);assert.deepEqual(canonical.tasks,saved.facts.tasks);assert.deepEqual(canonical.verifiedCreations,saved.facts.verifiedCreations);
 assert.equal(lines().filter(row=>row.event==='fixture-model'&&row.boot===2).length,0);
 create(second);secondCreated=true;docker('cp',packageRoot+'/.',second+':/fixture');docker('start',second);assert.equal(docker('wait',second),'2');
 assert.match(logs(second),/已有共享服务处理此虚构库/u);assert(inspect().State.Running);
 const log=lines(),logPath=output.replace(/\.json$/u,'')+'.log';await writeFile(logPath,log.map(row=>JSON.stringify(row)).join('\n')+'\n',{flag:'wx',mode:0o600});
 Object.assign(result,{completed:true,canonicalBusinessModelTested:true,actualLinuxPid1:true,forcedHostSigkill:true,containerRestarted:true,dockerRestartPolicy:'on-failure:1',dockerRestarts:inspect().RestartCount,
  confirmationBeforeWrite:true,unacknowledgedCommandInterrupted:true,pendingResult:interrupted,pendingLogSha256:sha(pendingLog),originalTaskAndCreationLedgerPreserved:true,duplicateConfirmationReplayed:true,secondWriterBlocked:true,readbackTaskId:task.id,
  first,recovered,logPath,logSha256:sha(await readFile(logPath)),networkMode:'none',hostBindMounts:0,fixtureNamedVolumes:1});completed=true;
}catch(error){result.error=error.message;throw error;}
finally{
 if(created&&!completed){
  const logs=spawnSync('docker',['--context',context,'logs',name],{encoding:'utf8',timeout:15000,maxBuffer:2*1024*1024}),raw=(logs.stdout??'')+(logs.stderr??''),logPath=output.replace(/\.json$/u,'')+'.log';
  await writeFile(logPath,raw,{flag:'wx',mode:0o600});result.logPath=logPath;result.logSha256=sha(raw);
  try{const state=inspect();result.failedContainer={status:state.State.Status,restarts:state.RestartCount,exitCode:state.State.ExitCode};}catch{}
 }
 if(secondCreated)spawnSync('docker',['--context',context,'rm','-f',second],{stdio:'ignore',timeout:15000});
 if(created){const cleanup=spawnSync('docker',['--context',context,'rm','-f',name],{stdio:'ignore',timeout:15000});result.containerRemoved=cleanup.status===0;}
 if(volumeCreated&&completed){const cleanup=spawnSync('docker',['--context',context,'volume','rm',volume],{stdio:'ignore',timeout:15000});result.volumeRemoved=cleanup.status===0;}else if(volumeCreated)result.retainedFictionalVolume=volume;
 await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});if(completed)await rm(root,{recursive:true,force:true});
 console.log(JSON.stringify({fixtureOnly:true,completed:result.completed,coreCommit:result.coreCommit,containerRestarted:result.containerRestarted,dockerRestarts:result.dockerRestarts,systemdBusinessRestartTested:false,containerRemoved:result.containerRemoved,volumeRemoved:result.volumeRemoved}));
}
