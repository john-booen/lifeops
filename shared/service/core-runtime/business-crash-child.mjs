import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {startFictionalServer} from '../server.mjs';
import {fixtureReply} from './host.mjs';
import {makeCoreFictionalBackup} from './backup.mjs';

assert(process.send&&process.argv.length===5,'Owned fictional child only');
const [folder,bundleDirectory,phase]=process.argv.slice(2);let service,models=0;
const facts=async()=>{
 const host=service.store.backend.host,tasks=(await host.store.readTaskDb({readOnly:true})).tasks;
 const ledger=await host.store.readJson(new host.core.OperationLedger(host.store).filePath,{records:[]});
 return{tasks,taskDbSha256:createHash('sha256').update(await host.store.readPath(host.store.taskDbPath())).digest('hex'),
  verifiedCreations:ledger.records.filter(row=>row.status==='verified'&&['create_task','shared_confirm_create_batch'].includes(row.toolName)).map(row=>({id:row.operationId,name:row.toolName})),models};
};
try{
 service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory,
  fixtureResponses:()=>{models++;return[fixtureReply('',[{id:'fictional-crash-reminder',name:'create_task',arguments:{title:'虚构青纸恢复提醒',date:'2026-11-28',endTime:'15:15'}}]),fixtureReply('虚构：按原回执核对。')];},
  afterCanonical:async({command})=>{
   if(phase==='before-crash'&&command.id==='fictional-crash-confirm'){
    process.send({event:'canonical-saved-before-shared-receipt',facts:await facts()});
    await new Promise(()=>{});
   }
  }}});
 process.send({event:'ready',origin:service.origin,pid:process.pid,platform:process.platform});
 process.on('message',async message=>{
  try{
   if(message.type==='facts')process.send({event:'facts',facts:await facts()});
   if(message.type==='backup')process.send({event:'backup',backup:await makeCoreFictionalBackup(service.store)});
  }catch(error){process.send({event:'error',error:error.message});}
 });
 process.once('SIGTERM',async()=>{await service.close();process.exit(0);});
}catch(error){process.send({event:'startup-error',error:error.message});process.exitCode=2;}
