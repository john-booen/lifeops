import {leaseProgram,context,image} from './linux-lease-fixture.mjs';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';import {execFileSync,spawnSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';import {setTimeout} from 'node:timers/promises';

assert(process.argv[2]==='--fictional'&&process.argv.length===4,'Explicit fictional output required');
const output=process.argv[3],sha=text=>createHash('sha256').update(text).digest('hex');
const docker=(...args)=>execFileSync('docker',['--context',context,...args],{encoding:'utf8',timeout:25000,maxBuffer:2*1024*1024}).trim();
const inspect=name=>JSON.parse(docker('inspect',name))[0],ready=name=>docker('logs',name).split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line)).filter(row=>row.fixtureOnly===true&&row.ready===true);
const current=await readFile(new URL('./writer-lock.mjs',import.meta.url),'utf8'),before=execFileSync('/opt/homebrew/bin/git',['show','d188bde:prototypes/shared-lifeops/core-runtime/writer-lock.mjs'],{encoding:'utf8',cwd:fileURLToPath(new URL('../../../',import.meta.url))});
const results=[];
async function phase(label,source,expectedRecovered){
  const suffix=randomUUID(),name='lifeops-lease-'+suffix,volume='lifeops-lease-'+suffix,containers=[name];let completed=false;
  docker('volume','create',volume);
  try{
    const program=leaseProgram(source);docker('create','--name',name,'--restart','on-failure:1','--network','none','--mount','type=volume,src='+volume+',dst=/data','--entrypoint','node',image,'--input-type=module','--eval',program);docker('start',name);
    const until=Date.now()+15000;while(!ready(name).length&&Date.now()<until)await setTimeout(150);const first=ready(name);assert.equal(first.length,1);assert.equal(first[0].pid,1);
    const secondName=name+'-second';containers.push(secondName);const second=spawnSync('docker',['--context',context,'run','--name',secondName,'--network','none','--mount','type=volume,src='+volume+',dst=/data','--entrypoint','node',image,'--input-type=module','--eval',program],{encoding:'utf8',timeout:15000,maxBuffer:128000});assert.equal(second.status,1,'A live owner must exclude the second container');
    const hostPid=inspect(name).State.Pid;assert(Number.isSafeInteger(hostPid)&&hostPid>1);execFileSync('colima',['--profile','lifeops-fictional','ssh','--','sudo','kill','-9',String(hostPid)],{encoding:'utf8',timeout:15000});
    const deadline=Date.now()+20000;let state,rows;
    do{await setTimeout(200);state=inspect(name);rows=ready(name);if(state.RestartCount>=1&&(rows.length===2||state.State.Status==='exited'))break;}while(Date.now()<deadline);
    assert.equal(state.RestartCount,1);const recovered=state.State.Running&&rows.length===2;assert.equal(recovered,expectedRecovered);assert(rows.every(row=>row.pid===1&&row.factsSha256===first[0].factsSha256));if(expectedRecovered)assert.equal(rows.at(-1).boot,2);
    const result={label,sourceSha256:sha(source),actualLinuxPid1:true,secondWriterBlocked:true,forcedHostSigkill:true,restartCount:state.RestartCount,recovered,originalFactsPreserved:true,ready:rows};results.push(result);completed=true;console.log(JSON.stringify(result));
  }finally{for(const name of containers)spawnSync('docker',['--context',context,'rm','-f',name],{stdio:'ignore',timeout:15000});if(completed)docker('volume','rm',volume);}
}
try{await phase('before-pid-reuse-fix',before,false);await phase('after-pid-reuse-fix',current,true);const result={fixtureOnly:true,image,context,systemdTested:false,canonicalBusinessModelTested:false,leaseOnly:true,completed:true,results};await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});}
catch(error){await writeFile(output,JSON.stringify({fixtureOnly:true,completed:false,error:error.message,results},null,2)+'\n',{flag:'wx',mode:0o600});throw error;}
