import assert from 'node:assert/strict';
import {mkdtemp,realpath,readdir,lstat,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {performance} from 'node:perf_hooks';
import {buildFictionalCore} from '../core-runtime/build.mjs';import {fixtureReply} from '../core-runtime/host.mjs';
import {startFictionalServer} from '../server.mjs';import {makeCoreFictionalBackup,restoreCoreFictionalBackup} from '../core-runtime/backup.mjs';

const args=process.argv.slice(2);assert(args.shift()==='--fictional','Explicit fictional benchmark scope required');
const options=Object.fromEntries(Array.from({length:args.length/2},(_,i)=>[args[i*2],args[i*2+1]]));assert(args.length%2===0&&Object.keys(options).every(key=>['--operations','--core-source'].includes(key)));
const count=Number(options['--operations']??3000);assert(Number.isSafeInteger(count)&&count>=100&&count<=10000);assert(options['--core-source'],'Explicit clean core source required');
const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-core-growth-'))),bundleDirectory=join(root,'bundle'),folder=join(root,'service');let service,restored,models=0;
async function disk(path){let bytes=0,allocatedBytes=0,files=0;for(const entry of await readdir(path,{withFileTypes:true})){const full=join(path,entry.name),stat=await lstat(full);assert(!stat.isSymbolicLink());if(entry.isDirectory()){const child=await disk(full);bytes+=child.bytes;allocatedBytes+=child.allocatedBytes;files+=child.files;}else{assert(stat.isFile());bytes+=stat.size;allocatedBytes+=stat.blocks*512;files++;}}return{bytes,allocatedBytes,files};}
const percentile=(values,p)=>[...values].sort((a,b)=>a-b)[Math.min(values.length-1,Math.floor(values.length*p))];
try{
  const build=await buildFictionalCore({coreRoot:resolve(options['--core-source']),outdir:bundleDirectory});
  const coreRuntime={bundleDirectory,fixtureResponses:()=>{models++;return[fixtureReply('虚构：原话已保留，接着整理这份归档想法。')];}};
  const open=()=>startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});service=await open();
  const body='今天想到一个虚构的归档办法，先记下来，晚上再整理成任务。'.repeat(2),commands=[],marks=[],window=[];let conversationId;
  for(let i=0;i<count;i++){
    const command=i%10===0?{id:'cap-'+i,client:'phone',type:'capture',content:body+i}:{id:'chat-'+i,client:i%2?'mac-a':'mac-b',type:'chat',conversationId,content:body+i};commands.push(command);
    const start=performance.now(),receipt=await service.store.submit(command);window.push(performance.now()-start);if(i%10===0)conversationId=receipt.conversationId;
    if((i+1)%100===0){const usage=await disk(folder),generations=(await readdir(folder)).filter(name=>name.startsWith('generation-')).length,mark={ops:i+1,...usage,generations,last100MedianMs:+percentile(window,.5).toFixed(2),last100P95Ms:+percentile(window,.95).toFixed(2)};marks.push(mark);window.length=0;console.log(JSON.stringify({progress:mark}));}
  }
  const before=service.store.snapshot(),history=service.store.historyAt(1),modelCount=models,backup=await makeCoreFictionalBackup(service.store);assert.equal(before.revision,count);assert.equal(Object.keys(before.operations).length,count);assert.equal(before.conversations.length,Math.ceil(count/10));assert.equal(models,count-Math.ceil(count/10));assert.equal(before.tasks.length,0);
  await service.close();service=await open();assert.deepEqual(service.store.snapshot(),before);assert.deepEqual(service.store.historyAt(1),history);for(const command of [commands[0],commands[1],commands.at(-1)])assert((await service.store.submit(command)).replayed);assert.equal(models,modelCount);
  await restoreCoreFictionalBackup(join(root,'independent'),backup,{bundleDirectory});restored=await startFictionalServer({folder:join(root,'independent'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});assert.deepEqual(restored.store.snapshot(),before);assert.deepEqual(restored.store.historyAt(1),history);for(const command of [commands[0],commands[1],commands.at(-1)])assert((await restored.store.submit(command)).replayed);assert.equal(models,modelCount);
  console.log(JSON.stringify({fixtureOnly:true,mode:'canonical-core',source:build.coreCommit,operations:count,scriptedTurns:models,originalMessages:before.conversations.reduce((n,t)=>n+t.messages.length,0),marks,backupBytes:Buffer.byteLength(JSON.stringify(backup)),reopen:true,independentRestore:true,oldestAndLatestReplayed:true,noScriptedTurnReplay:true,completed:true}));
}catch(error){console.error(JSON.stringify({fixtureOnly:true,completed:false,error:error.message,retainedFolder:root}));throw error;}
finally{await restored?.close();await service?.close();}
await rm(root,{recursive:true,force:true});
