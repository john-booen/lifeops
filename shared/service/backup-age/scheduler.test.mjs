import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFictionalBackupSchedule,createFictionalEncryptedBackupScheduler} from './scheduler.mjs';
import {ENCRYPTED_BACKUP_MARKER} from './retention.mjs';

async function fixture(t){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-backup-schedule-'))),controllers=[];t.after(async()=>{for(const c of controllers)await c.stop();await rm(root,{recursive:true,force:true});});return{root,controllers};}
const receipt=(date,at,status='encrypted')=>({fixtureOnly:true,date,at,status,archive:'backup-'+date+'-fictional',sha256:'a'.repeat(64),cleanupComplete:status==='encrypted'});
test('starts after 03:00 Shanghai, makes only the current date and deduplicates across a scheduler restart',async t=>{
 const f=await fixture(t);let clock=new Date('2026-11-27T02:59:59+08:00'),calls=0;
 const open=()=>{const c=createFictionalBackupSchedule({fixtureOnly:true,root:f.root,now:()=>clock,execute:async now=>{calls++;const r=receipt('2026-11-27',now.toISOString());await writeFile(join(f.root,'LAST_RESULT.json'),JSON.stringify(r));return r;}});f.controllers.push(c);return c;};
 let c=open();assert.equal((await c.tick()).phase,'waiting-for-daily-time');assert.equal(calls,0);clock=new Date('2026-11-27T03:00:00+08:00');assert.equal((await c.tick()).phase,'completed');assert.equal((await c.tick()).phase,'up-to-date');await c.stop();c=open();assert.equal((await c.tick()).phase,'up-to-date');assert.equal(calls,1);
});
test('a missed week triggers one current-day backup, with no invented historical copies',async t=>{
 const f=await fixture(t),dates=[];await writeFile(join(f.root,'LAST_RESULT.json'),JSON.stringify(receipt('2026-11-20','2026-11-19T19:00:00Z')));
 const c=createFictionalBackupSchedule({fixtureOnly:true,root:f.root,now:()=>new Date('2026-11-28T10:00:00+08:00'),execute:async now=>{dates.push(now.toISOString());return receipt('2026-11-28',now.toISOString());}});f.controllers.push(c);
 assert.equal((await c.tick()).phase,'completed');assert.deepEqual(dates,['2026-11-28T02:00:00.000Z']);
});
test('failed encryption backs off after restart, then retries without changing older archive evidence',async t=>{
 const f=await fixture(t),old='fictional-old-ciphertext';await writeFile(join(f.root,'keep.age'),old);let clock=new Date('2026-11-28T03:00:00+08:00'),calls=0;
 const open=()=>{const c=createFictionalBackupSchedule({fixtureOnly:true,root:f.root,now:()=>clock,execute:async now=>{calls++;if(calls===1){await writeFile(join(f.root,'LAST_RESULT.json'),JSON.stringify(receipt('2026-11-28',now.toISOString(),'failed')));throw Error('fictional failure');}return receipt('2026-11-28',now.toISOString());}});f.controllers.push(c);return c;};
 let c=open();await assert.rejects(c.tick(),/fictional failure/);assert.equal(c.status().phase,'failed');await c.stop();c=open();clock=new Date('2026-11-28T03:14:59+08:00');assert.equal((await c.tick()).phase,'retry-wait');assert.equal(calls,1);clock=new Date('2026-11-28T03:15:00+08:00');assert.equal((await c.tick()).phase,'completed');assert.equal(calls,2);assert.equal(await readFile(join(f.root,'keep.age'),'utf8'),old);
});
test('concurrent ticks share one in-flight encryption and stop waits for that operation',async t=>{
 const f=await fixture(t);let finish,entered;const started=new Promise(resolve=>entered=resolve),release=new Promise(resolve=>finish=resolve);let calls=0;
 const c=createFictionalBackupSchedule({fixtureOnly:true,root:f.root,now:()=>new Date('2026-11-28T04:00:00+08:00'),execute:async now=>{calls++;entered();await release;return receipt('2026-11-28',now.toISOString());}});f.controllers.push(c);
 const first=c.tick(),second=c.tick();assert.equal(first,second);await started;let stopped=false;const stop=c.stop().then(()=>stopped=true);await new Promise(resolve=>setImmediate(resolve));assert(!stopped);finish();await Promise.all([first,second,stop]);assert.equal(calls,1);await c.tick();assert.equal(calls,1);
});
test('the running timer is explicit, performs one due operation and stops without new work',async t=>{
 const f=await fixture(t);let enter;const executed=new Promise(resolve=>enter=resolve);let calls=0;
 const c=createFictionalBackupSchedule({fixtureOnly:true,root:f.root,pollMs:10,now:()=>new Date('2026-11-28T04:00:00+08:00'),execute:async now=>{calls++;const r=receipt('2026-11-28',now.toISOString());await writeFile(join(f.root,'LAST_RESULT.json'),JSON.stringify(r));enter();return r;}});f.controllers.push(c);
 assert.equal(calls,0);c.start();await executed;await c.stop();assert.equal(calls,1);assert.throws(()=>c.start(),/already stopped/);
});
test('future or invalid receipts fail closed and private identity configuration is rejected before work',async t=>{
 const f=await fixture(t);let calls=0;await writeFile(join(f.root,'LAST_RESULT.json'),JSON.stringify(receipt('2026-12-01','2026-11-30T19:00:00Z')));
 const c=createFictionalBackupSchedule({fixtureOnly:true,root:f.root,now:()=>new Date('2026-11-28T04:00:00+08:00'),execute:()=>calls++});f.controllers.push(c);await assert.rejects(c.tick(),/precedes/);assert.equal(calls,0);
 await writeFile(join(f.root,'LAST_RESULT.json'),JSON.stringify(receipt('2026-11-31','2026-11-27T19:00:00Z')));await assert.rejects(c.tick(),/Invalid backup receipt/);assert.equal(calls,0);
 assert.throws(()=>createFictionalEncryptedBackupScheduler(null,null,{fixtureOnly:true,root:f.root,recipient:'fictional-public-key',ageTool:{path:'fictional'},identityPath:'fictional-private-key'}),/no private identity/);
});
test('a success receipt without its ciphertext never becomes an up-to-date encrypted backup',async t=>{
 const f=await fixture(t),r={...receipt('2026-11-28','2026-11-27T20:00:00Z'),archive:'backup-2026-11-28-11111111-1111-4111-8111-111111111111'};
 await writeFile(join(f.root,'FICTIONAL_ONLY'),ENCRYPTED_BACKUP_MARKER);await writeFile(join(f.root,'LAST_RESULT.json'),JSON.stringify(r));
 const c=createFictionalEncryptedBackupScheduler(null,null,{fixtureOnly:true,root:f.root,recipient:'fictional-public-key',ageTool:{path:'fictional'},now:()=>new Date('2026-11-28T04:00:00+08:00')});f.controllers.push(c);
 await assert.rejects(c.tick(),{code:'ENOENT'});assert.equal(c.status().phase,'failed');assert.deepEqual(JSON.parse(await readFile(join(f.root,'LAST_RESULT.json'),'utf8')),r);
});
