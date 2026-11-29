import {join} from 'node:path';
import {startFictionalServer} from '../server.mjs';
import {FictionalFeishuQueue} from './queue.mjs';
import {fictionalCoreExecutor} from './ingress.mjs';

// Process-death fixture, never a public or real-provider entry point.
if(process.argv[2]!=='--fictional'||!process.send)throw Error('Explicit fictional IPC fixture required');
const [folder,bundleDirectory]=process.argv.slice(3);
const service=await startFictionalServer({folder:join(folder,'Core'),accessMode:'fixture-open',morningIntervalMs:0,
  coreRuntime:{bundleDirectory,fixtureResponses:()=>{throw Error('A restored confirmation must not invoke a model');}}});
const execute=fictionalCoreExecutor(service),queue=await FictionalFeishuQueue.open({folder:join(folder,'Queue'),fixtureOnly:true,
  execute:async(event,conversation)=>{
    const result=await execute(event,conversation);
    if(event.eventId==='kill-approval'){process.send({fixtureOnly:true,checkpoint:'canonical-commit-before-queue-receipt'});await new Promise(()=>{});}
    return result;
  },push:async()=>{throw Error('The kill checkpoint must precede the push');}});
await queue.drain();
