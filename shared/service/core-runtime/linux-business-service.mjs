import assert from 'node:assert/strict';
import {readFile,writeFile,open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {startFictionalServer} from '../server.mjs';
import {fixtureReply} from './host.mjs';

assert(process.platform==='linux'&&process.pid===1,'Owned Linux container PID 1 only');
assert(process.argv.length===4&&process.argv[2]==='--fictional'&&process.argv[3]==='/data/fixture','Explicit fictional volume required');
assert(process.env.LIFEOPS_CORE_PREBUILT==='/fixture/core','Explicit frozen fictional core required');
const folder=process.argv[3],checkpoint=join(folder,'CrashCheckpoint.json');let service,boot=0,models=0;
const facts=async()=>{
 const host=service.store.backend.host,tasks=(await host.store.readTaskDb({readOnly:true})).tasks;
 const ledger=await host.store.readJson(new host.core.OperationLedger(host.store).filePath,{records:[]});
 let bytes;try{bytes=await host.store.readPath(host.store.taskDbPath());}catch(error){if(error.code!=='ENOENT')throw error;}
 return{tasks,sharedTasks:service.store.snapshot().tasks,taskDbPath:host.store.taskDbPath(),ledgerPath:new host.core.OperationLedger(host.store).filePath,taskDbSha256:bytes===undefined?null:createHash('sha256').update(bytes).digest('hex'),
  verifiedCreations:ledger.records.filter(row=>row.status==='verified'&&['create_task','shared_confirm_create_batch'].includes(row.toolName)).map(row=>({id:row.operationId,name:row.toolName})),models};
};
try{
 service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory:process.env.LIFEOPS_CORE_PREBUILT,
  fixtureResponses:()=>{models++;console.log(JSON.stringify({fixtureOnly:true,event:'fixture-model',boot,models}));return[fixtureReply('',[{id:'fictional-linux-reminder',name:'create_task',arguments:{title:'虚构青纸容器恢复提醒',date:'2026-11-28',endTime:'15:15'}}]),fixtureReply('虚构：按原回执核对。')];},
  afterCanonical:async({command})=>{
   if(boot===1&&command.id==='fictional-linux-confirm'){
    const row={fixtureOnly:true,event:'canonical-saved-before-shared-receipt',facts:await facts()},file=await open(checkpoint,'wx');
    try{await file.writeFile(JSON.stringify(row)+'\n');await file.sync();}finally{await file.close();}
    console.log(JSON.stringify(row));await new Promise(()=>{});
   }
  }}});
 // Acquire the real writer lock before touching even the fixture boot counter.
 const bootPath=join(folder,'ContainerBoots');let prior=0;
 try{prior=Number(await readFile(bootPath,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
 assert(Number.isSafeInteger(prior)&&prior>=0&&prior<5,'Invalid fictional boot counter');boot=prior+1;
 await writeFile(bootPath,String(boot));
 const ready={fixtureOnly:true,ready:true,pid:process.pid,platform:process.platform,node:process.version,boot,origin:service.origin,facts:await facts()};
 await writeFile(join(folder,'ContainerReady.json'),JSON.stringify(ready)+'\n');console.log(JSON.stringify(ready));
 process.once('SIGTERM',async()=>{await service.close();process.exit(0);});
}catch(error){console.error(JSON.stringify({fixtureOnly:true,startupError:error.message}));process.exitCode=2;}
