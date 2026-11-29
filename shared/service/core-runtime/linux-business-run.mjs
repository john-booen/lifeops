import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {readFile,writeFile,mkdtemp,mkdir,cp,rm,realpath} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {resolve,dirname,join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildFictionalCore} from './build.mjs';
import {context,image} from './linux-lease-fixture.mjs';

assert(process.argv.length===4&&process.argv[2]==='--fictional'&&isAbsolute(process.argv[3]),'Explicit fictional output required');
const output=process.argv[3],here=dirname(fileURLToPath(import.meta.url)),repo=resolve(here,'../../..');
const coreRoot=process.env.LIFEOPS_CORE_SOURCE||resolve(repo,'../lifeops'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(...args)=>execFileSync('/opt/homebrew/bin/git',['-C',repo,...args],{encoding:'utf8'}).trim();
assert.equal(git('status','--porcelain'),'','Use committed prototype input');
const prototypeCommit=git('rev-parse','HEAD'),root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-linux-business-')));
const packageRoot=join(root,'package'),name='lifeops-core-business-'+randomUUID();await mkdir(packageRoot);
const docker=(...args)=>execFileSync('docker',['--context',context,...args],{encoding:'utf8',timeout:25000,maxBuffer:2*1024*1024}).trim();
const result={fixtureOnly:true,context,image,prototypeCommit,completed:false,realDevices:false,realProviders:false,forcedServiceProcessSigkill:false,containerRestarted:false,systemdBusinessRestartTested:false};
let created=false,completed=false;
try{
 const mounts=spawnSync('colima',['--profile','lifeops-fictional','ssh','--','sh','-c','findmnt -rn -t virtiofs,9p,fuse.sshfs -o TARGET,SOURCE || test $? -eq 1'],{encoding:'utf8',timeout:20000});
 assert.equal(mounts.status,0);assert.equal(mounts.stdout.trim(),'','Do not run a fictional fixture with host directory shares');
 const manifest=await buildFictionalCore({coreRoot,outdir:join(packageRoot,'core')});assert(manifest.fixtureOnly);
 Object.assign(result,{coreCommit:manifest.coreCommit,coreSha256:manifest.sha256,vmHostDirectoryShares:0});
 const archive=join(root,'prototype-source.tar');git('archive','--format=tar','--output='+archive,prototypeCommit,'prototypes/shared-lifeops');
 execFileSync('/usr/bin/tar',['-xf',archive,'-C',packageRoot]);result.prototypeArchiveSha256=sha(await readFile(archive));
 // The sole external runtime dependency is copied as reviewed JavaScript;
 // no host directories or credentials are mounted into the Linux container.
 const require=createRequire(join(coreRoot,'package.json')),wsRoot=dirname(require.resolve('ws/package.json'));
 await mkdir(join(packageRoot,'node_modules'));await cp(wsRoot,join(packageRoot,'node_modules/ws'),{recursive:true,dereference:true});
 result.wsVersion=JSON.parse(await readFile(join(wsRoot,'package.json'),'utf8')).version;
 const environment="import os from 'node:os'; process.stdout.write(JSON.stringify({fixtureEnvironment:true,platform:process.platform,arch:process.arch,node:process.version,kernel:os.release(),pid:process.pid})+'\\n');\n";
 await writeFile(join(packageRoot,'environment.mjs'),environment);result.environmentHookSha256=sha(environment);
 const entry="import './environment.mjs'; import {spawn} from 'node:child_process'; const child=spawn(process.execPath,['--import','/fixture/environment.mjs','--test','--test-reporter=tap','prototypes/shared-lifeops/core-runtime/reminder-clock-http.test.mjs','prototypes/shared-lifeops/core-runtime/business-crash-http.test.mjs'],{stdio:'inherit'}); const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);}); process.exitCode=code??1;\n";
 await writeFile(join(packageRoot,'runner.mjs'),entry);result.runnerEntrySha256=sha(entry);
 docker('create','--name',name,'--network','none','--memory','512m','--cpus','1','--env','LIFEOPS_CORE_PREBUILT=/fixture/core','--workdir','/fixture','--entrypoint','node',image,
  '/fixture/runner.mjs');created=true;
 docker('cp',packageRoot+'/.',name+':/fixture');
 const inspection=JSON.parse(docker('inspect',name))[0];assert.equal(inspection.HostConfig.NetworkMode,'none');assert.equal(inspection.Mounts.length,0);assert(!inspection.HostConfig.Binds?.length);
 const run=spawnSync('docker',['--context',context,'start','--attach',name],{encoding:'utf8',timeout:60000,maxBuffer:2*1024*1024});
 const log=(run.stdout??'')+(run.stderr??''),logPath=output.replace(/\.json$/u,'')+'.log';await writeFile(logPath,log,{flag:'wx',mode:0o600});
 Object.assign(result,{logPath,logSha256:sha(log),exitCode:run.status});assert.equal(run.status,0,log.slice(-3000));
 const environments=log.split('\n').flatMap(line=>{try{const value=JSON.parse(line.replace(/^# /u,''));return value.fixtureEnvironment?[value]:[];}catch{return [];}});
 assert(environments.length&&environments.every(row=>row.platform==='linux'));assert(environments.some(row=>row.pid===1));
 assert.match(log,/^# tests 3$/mu);assert.match(log,/^# pass 3$/mu);assert.match(log,/^# fail 0$/mu);assert.match(log,/^# skipped 0$/mu);
 Object.assign(result,{completed:true,actualLinuxBusinessTested:true,environments,networkMode:'none',containerMounts:0,passed:3,failed:0,skipped:0,forcedServiceProcessSigkill:true,restartScope:'owned service child after canonical save, before shared receipt',
  covers:['canonical reminder clock','two logical Mac readbacks','duplicate command deduplication','confirmation before task/mirror/ledger writes','independent full restore','cross-client confirmation','duplicate confirmation without another model call','service SIGKILL after canonical task save before shared receipt','restart and replay preserve task ID, task database hash and verified creation ledger','second concurrent writer refused after restart']});completed=true;
}catch(error){result.error=error.message;throw error;}
finally{
 if(created){const cleanup=spawnSync('docker',['--context',context,'rm','-f',name],{encoding:'utf8',timeout:15000});result.containerRemoved=cleanup.status===0;}
 await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});
 if(completed)await rm(root,{recursive:true,force:true});
 console.log(JSON.stringify({fixtureOnly:true,completed:result.completed,coreCommit:result.coreCommit,actualLinuxBusinessTested:!!result.actualLinuxBusinessTested,passed:result.passed,containerRemoved:result.containerRemoved,forcedServiceProcessSigkill:result.forcedServiceProcessSigkill,containerRestarted:false,systemdBusinessRestartTested:false}));
}
