import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';import {execFileSync,spawnSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';import {setTimeout} from 'node:timers/promises';
import {leaseProgram,context,image} from './linux-lease-fixture.mjs';

assert(process.argv[2]==='--fictional'&&process.argv.length===4,'Explicit fictional output required');
const output=process.argv[3],suffix=randomUUID(),name='lifeops-systemd-'+suffix,volume=name,unit=name+'.service',unitPath='/etc/systemd/system/'+unit;
const sha=text=>createHash('sha256').update(text).digest('hex'),source=await readFile(new URL('./writer-lock.mjs',import.meta.url),'utf8');
const docker=(...args)=>execFileSync('docker',['--context',context,...args],{encoding:'utf8',timeout:25000,maxBuffer:512000}).trim();
const vm=(args,input)=>execFileSync('colima',['--profile','lifeops-fictional','ssh','--',...args],{encoding:'utf8',input,timeout:20000,maxBuffer:512000}).trim();
const ready=()=>docker('logs',name).split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line)).filter(row=>row.fixtureOnly&&row.ready);
const property=key=>vm(['systemctl','show',unit,'--property='+key,'--value']);
const unitText='[Unit]\nDescription=LifeOps fictional restart acceptance\nAfter=docker.service\nRequires=docker.service\nStartLimitIntervalSec=30\nStartLimitBurst=3\n\n[Service]\nType=simple\nExecStart=/usr/bin/docker start -a '+name+'\nExecStopPost=-/usr/bin/docker kill --signal KILL '+name+'\nRestart=on-failure\nRestartSec=0.5\nTimeoutStopSec=10\nKillMode=process\n';
let created=false,completed=false,first=[],last=[],before;
try{
  assert.equal(vm(['cat','/proc/1/comm']),'systemd');vm(['test','!','-e',unitPath]);docker('volume','create',volume);
  docker('create','--name',name,'--restart','no','--network','none','--mount','type=volume,src='+volume+',dst=/data','--entrypoint','node',image,'--input-type=module','--eval',leaseProgram(source));created=true;
  vm(['sudo','tee',unitPath],unitText);vm(['sudo','systemctl','daemon-reload']);vm(['sudo','systemctl','start',unit]);
  let deadline=Date.now()+15000;while(!ready().length&&Date.now()<deadline)await setTimeout(200);first=ready();assert.equal(first.length,1);assert.equal(first[0].pid,1);
  before={mainPid:Number(property('MainPID')),restarts:Number(property('NRestarts')),active:property('ActiveState')};assert(before.mainPid>1&&before.restarts===0&&before.active==='active');
  // Kill the actual service controller. ExecStopPost also kills the owned PID 1;
  // systemd alone restarts it, with Docker's restart policy explicitly disabled.
  vm(['sudo','systemctl','kill','--kill-whom=main','--signal=SIGKILL',unit]);
  deadline=Date.now()+20000;let restarts=0,active;
  do{await setTimeout(200);last=ready();restarts=Number(property('NRestarts'));active=property('ActiveState');if(restarts===1&&active==='active'&&last.length===2)break;}while(Date.now()<deadline);
  assert.equal(restarts,1);assert.equal(active,'active');assert.equal(last.length,2);assert(last.every(row=>row.pid===1&&row.factsSha256===first[0].factsSha256));assert.equal(last.at(-1).boot,2);
  const state=JSON.parse(docker('inspect',name))[0];assert.equal(state.HostConfig.RestartPolicy.Name,'no');assert.equal(state.RestartCount,0);assert.notEqual(Number(property('MainPID')),before.mainPid);
  const result={fixtureOnly:true,completed:true,context,image,systemdTested:true,leaseOnly:true,canonicalBusinessModelTested:false,sourceSha256:sha(source),unitText,unitSha256:sha(unitText),before,after:{mainPid:Number(property('MainPID')),restarts,active},dockerRestartPolicy:'no',dockerRestarts:0,forcedControllerSigkill:true,forcedContainerSigkillViaStopPost:true,originalFactsPreserved:true,ready:last};
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});completed=true;console.log(JSON.stringify({systemdTested:true,restarts:1,dockerRestarts:0,pid1:true,originalFactsPreserved:true}));
}catch(error){await writeFile(output,JSON.stringify({fixtureOnly:true,completed:false,error:error.message,sourceSha256:sha(source),unitText,before,readyBefore:first,readyAfter:last},null,2)+'\n',{flag:'wx',mode:0o600});throw error;}
finally{
  spawnSync('colima',['--profile','lifeops-fictional','ssh','--','sudo','systemctl','stop',unit],{stdio:'ignore',timeout:15000});
  spawnSync('colima',['--profile','lifeops-fictional','ssh','--','sudo','rm','-f',unitPath],{stdio:'ignore',timeout:15000});spawnSync('colima',['--profile','lifeops-fictional','ssh','--','sudo','systemctl','daemon-reload'],{stdio:'ignore',timeout:15000});
  if(created)spawnSync('docker',['--context',context,'rm','-f',name],{stdio:'ignore',timeout:15000});if(completed)docker('volume','rm',volume);
}
