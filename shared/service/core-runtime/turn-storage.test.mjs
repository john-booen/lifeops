import{localFormatHistory}from'../helpers/local-format-history.mjs';const oldFormats=await localFormatHistory();
import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join,resolve,dirname} from 'node:path';import {fileURLToPath} from 'node:url';
import {buildFictionalCore} from './build.mjs';import {openFictionalCoreHost,fixtureReply} from './host.mjs';
import {openFictionalTurnMailbox} from './turn-mailbox.mjs';import {openTurnStorage,turnMailboxFromFiles,turnFile,TURN_INDEX} from './turn-storage.mjs';
import {historyDigest} from '../history.mjs';
const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-turn-storage-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
async function fixture(t){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-turn-storage-')));let host=await openFictionalCoreHost({folder:join(root,'core'),bundleDirectory,create:true});t.after(async()=>{await host.close();await rm(root,{recursive:true,force:true});});return{root,get host(){return host;},get vault(){return host.files.app.vault;},async reopen(){await host.close();host=await openFictionalCoreHost({folder:join(root,'core'),bundleDirectory});},async files(){return new Map((await host.files.snapshotFiles()).map(row=>[row.path,row.bytes]));}};}
const request=i=>({id:'fictional-history-'+i,client:'phone',conversationId:'fictional-thread-'+Math.floor(i/10),content:'虚构保留原话'+i,now:'2026-11-26T00:00:00.000Z',responses:[fixtureReply('虚构已记录。')]});
const job=i=>{const r=request(i);return{request:r,requestHash:historyDigest(r),status:'complete',calls:[],result:{text:'虚构历史回复'+i,receipts:[]}};};

test('the current separated v1 index passes 1000 turns and replays the next real core turn once without rewriting retained requests',async t=>{
 const f=await fixture(t),storage=await openTurnStorage(f.host);for(let i=0;i<1000;i++)await storage.add(job(i));const before=await f.files();assert.equal(JSON.parse(before.get(TURN_INDEX)).version,1);assert(!before.has('Runtime/fictional-turn-mailbox-v1-retained.json'));
 const mailbox=await openFictionalTurnMailbox(f.host),result=await mailbox.submit(request(1000));assert.equal(result.status,'complete');assert.equal(mailbox.snapshot().jobs.length,1001);assert.equal(result.result.text,'虚构已记录。');
 const files=await f.files();for(let i=0;i<1000;i++)assert.deepEqual(files.get(turnFile(request(i).id)),before.get(turnFile(request(i).id)));assert.deepEqual(turnMailboxFromFiles(files),mailbox.snapshot());
 await f.reopen();const reopened=await openFictionalTurnMailbox(f.host);assert.deepEqual(await reopened.submit(request(1000)),result);assert.equal(reopened.snapshot().jobs.length,1001);
});

test('1000 retained legacy turns migrate atomically and a new real core turn passes the former global limit without rewriting old requests',async t=>{
  const f=await fixture(t),old={fixtureOnly:true,version:1,jobs:Array.from({length:1000},(_,i)=>job(i))};await f.host.store.ensureFolder('Runtime');const raw=JSON.stringify(old,null,2)+'\n';await f.vault.create(TURN_INDEX,raw);
  const mailbox=await oldFormats.turnMailbox.openFictionalTurnMailbox(f.host),before=await f.files(),touched=[],process=f.vault.process;f.vault.process=async(file,update)=>{touched.push(file.path);return process(file,update);};
  const result=await mailbox.submit(request(1000));assert.equal(result.status,'complete');assert.equal(mailbox.snapshot().jobs.length,1001);assert.equal(result.result.text,'虚构已记录。');assert(touched.includes(TURN_INDEX));assert(touched.every(path=>path===TURN_INDEX||path===turnFile(request(1000).id)));
  const files=await f.files();for(let i=0;i<1000;i++)assert.deepEqual(files.get(turnFile(request(i).id)),before.get(turnFile(request(i).id)));assert.equal(files.get('Runtime/fictional-turn-mailbox-v1-retained.json').toString(),raw);
  assert.deepEqual(oldFormats.turnStorage.turnMailboxFromFiles(files),mailbox.snapshot());await f.reopen();const reopened=await oldFormats.turnMailbox.openFictionalTurnMailbox(f.host),again=await reopened.submit(request(1000));assert.deepEqual(again,result);assert.equal(reopened.snapshot().jobs.length,1001);
});

test('queued job durable before a failed index commit can resume without executing an unindexed request',async t=>{
  const f=await fixture(t),storage=await openTurnStorage(f.host),pending={...job(4),status:'queued'};delete pending.result;const process=f.vault.process;
  f.vault.process=(file,update)=>{if(file.path===TURN_INDEX)throw Error('Fictional index publication interrupted');return process(file,update);};
  await assert.rejects(storage.add(pending),/publication interrupted/);assert.equal(storage.document.jobs.length,0);assert.equal(JSON.parse((await f.files()).get(turnFile(pending.request.id))).job.status,'queued');
  await f.reopen();const mailbox=await openFictionalTurnMailbox(f.host),result=await mailbox.submit(request(4));assert.equal(result.status,'complete');assert.equal(mailbox.snapshot().jobs.length,1);assert.equal(result.result.text,'虚构已记录。');
});

test('a possibly dispatched unindexed turn is refused, preserving its original file',async t=>{
  const f=await fixture(t),storage=await openTurnStorage(f.host),pending={...job(8),status:'running'};delete pending.result;const raw=JSON.stringify({fixtureOnly:true,version:1,job:pending})+'\n';await f.vault.create(turnFile(pending.request.id),raw);
  await assert.rejects(storage.add({...pending,status:'queued'}),/already have executed/);assert.equal((await f.files()).get(turnFile(pending.request.id)).toString(),raw);assert.equal(storage.document.jobs.length,0);
});

test('separated request files cannot be missing, swapped across requests, or redirected outside the mailbox in a backup',async t=>{
  const f=await fixture(t),storage=await openTurnStorage(f.host);await storage.add(job(1));await storage.add(job(2));const files=await f.files();assert.equal(turnMailboxFromFiles(files).jobs.length,2);
  const missing=new Map(files);missing.delete(turnFile(request(1).id));assert.throws(()=>turnMailboxFromFiles(missing),/missing/);
  const swapped=new Map(files);swapped.set(turnFile(request(1).id),files.get(turnFile(request(2).id)));assert.throws(()=>turnMailboxFromFiles(swapped),/differs from its index/);
  const redirected=new Map(files),index=JSON.parse(files.get(TURN_INDEX));index.jobs[0].file='../foreign.json';redirected.set(TURN_INDEX,Buffer.from(JSON.stringify(index)));assert.throws(()=>turnMailboxFromFiles(redirected),/index target/);
});

test('an external request edit cannot be overwritten during a transition and the index stays unchanged',async t=>{
  const f=await fixture(t),storage=await openTurnStorage(f.host),j=job(3);await storage.add(j);const file=f.vault.getFileByPath(turnFile(j.request.id)),index=(await f.files()).get(TURN_INDEX);await f.vault.process(file,()=>'{"fictional":"foreign evidence"}\n');
  await assert.rejects(storage.update({...j,status:'reviewed',review:j.result}),/changed outside its writer/);assert.equal(await f.vault.read(file),'{"fictional":"foreign evidence"}\n');assert.deepEqual((await f.files()).get(TURN_INDEX),index);
});
