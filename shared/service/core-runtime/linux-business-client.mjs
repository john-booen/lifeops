import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

assert(process.platform==='linux'&&process.argv.length===4&&process.argv[2]==='--fictional','Owned fictional container client only');
const ready=JSON.parse(await readFile('/data/fixture/ContainerReady.json','utf8'));
assert(ready.fixtureOnly&&ready.ready&&ready.platform==='linux');
const command=JSON.parse(process.argv[3]);
if(command.readCanonical){
 const taskBytes=await readFile(join('/data/fixture/CoreVault',ready.facts.taskDbPath)),ledger=JSON.parse(await readFile(join('/data/fixture/CoreVault',ready.facts.ledgerPath),'utf8'));
 console.log(JSON.stringify({tasks:JSON.parse(taskBytes).tasks,taskDbSha256:createHash('sha256').update(taskBytes).digest('hex'),verifiedCreations:ledger.records.filter(row=>row.status==='verified'&&['create_task','shared_confirm_create_batch'].includes(row.toolName)).map(row=>({id:row.operationId,name:row.toolName}))}));
 process.exit(0);
}
const url=ready.origin+(command.readState?'/api/state':'/api/commands');
const response=await fetch(url,command.readState?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(command)});
const body=await response.json();console.log(JSON.stringify({http:response.status,...body}));
assert.equal(response.status,200,body.error);
