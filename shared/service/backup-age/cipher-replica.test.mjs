import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,mkdir,writeFile,readFile,readdir,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openFictionalCipherReplica,retrieveFictionalCipherReplica} from './cipher-replica.mjs';
import {ENCRYPTED_BACKUP_MARKER} from './retention.mjs';
import {ENCRYPTED_FORMAT} from './seal.mjs';
import {sha256} from './age-process.mjs';
import {pullFictionalWeeklyReplica} from './weekly-pull.mjs';

// Synthetic envelopes below exercise transport states, not age cryptography.
// The separate external-tool integration uses actual age and rclone binaries.
async function fixture(t,options={}){
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-cipher-replica-'))),source=join(root,'EncryptedBackups'),objects=new Map(),controllers=[];
  await mkdir(source);await writeFile(join(source,'FICTIONAL_ONLY'),ENCRYPTED_BACKUP_MARKER);
  let clock=new Date('2026-12-01T04:00:00+08:00'),puts=0;
  const transport={kind:'rclone-local-fictional',root:join(root,'Remote'),targetSha256:sha256('fictional replica target'),async get(key){return objects.has(key)?Buffer.from(objects.get(key)):null;},async putImmutable(key,path,{sha256:expected,bytes}){puts++;const b=await readFile(path);assert.equal(b.length,bytes);assert.equal(sha256(b),expected);if(objects.has(key))assert.equal(sha256(objects.get(key)),expected);else objects.set(key,b);},async deleteImmutable(key,{sha256:expected}){if(objects.has(key)){assert.equal(sha256(objects.get(key)),expected);objects.delete(key);}}};
  const open=async(extra={})=>{const c=await openFictionalCipherReplica({root:join(root,'Spool'),transport,create:!controllers.length,now:()=>clock,...extra});controllers.push(c);return c;};
  t.after(async()=>{for(const c of controllers)await c.close();await rm(root,{recursive:true,force:true});});
  async function archive(date='2026-11-28'){
    const directory=join(source,'backup-'+date+'-'+randomUUID());await mkdir(directory);
    const bytes=Buffer.from('age-encryption.org/v1\nfictional state machine '+date+' '+randomUUID()),manifest={format:ENCRYPTED_FORMAT,fixtureOnly:true,createdAt:date+'T04:00:00Z',file:'business-backup.age',bytes:bytes.length,sha256:sha256(bytes),ageVersion:'v1.3.2',ageToolSha256:'a'.repeat(64),recipientSha256:'b'.repeat(64)};
    await writeFile(join(directory,'business-backup.age'),bytes);await writeFile(join(directory,'manifest.json'),JSON.stringify(manifest));return {directory,bytes,manifest};
  }
  return {root,source,objects,transport,open,archive,get puts(){return puts;},advance(ms){clock=new Date(+clock+ms);},...options};
}

test('an empty outbox reports idle rather than claiming a verified replica',async t=>{
  const f=await fixture(t),c=await f.open(),status=await c.flush();assert.equal(status.phase,'idle');assert.equal(status.verified,0);assert(!Object.hasOwn(status,'lastReceipt'));assert.equal(f.puts,0);
});

test('the next daily audit repairs a missing same-key copy and reports corruption without overwriting it',async t=>{
  const f=await fixture(t),a=await f.archive(),c=await f.open();await c.stageArchive(a.directory);const first=(await c.flush()).lastReceipt;f.objects.delete(first.cipherKey);f.advance(24*60*60000);const repaired=await c.flush();assert.equal(repaired.phase,'verified');assert.equal(repaired.lastReceipt.cipherKey,first.cipherKey);assert.equal(f.objects.size,2);assert.deepEqual(f.objects.get(first.cipherKey),a.bytes);f.objects.set(first.cipherKey,Buffer.from('fictional changed remote object'));f.advance(24*60*60000);const failed=await c.flush();assert.equal(failed.phase,'pending');assert.equal(failed.pending,1);assert.equal(failed.verified,0);assert.equal((await c.exportReceipts()).verifiedReceipts.length,0);assert.equal(f.objects.get(first.cipherKey).toString(),'fictional changed remote object');assert.deepEqual(await readFile(join(f.root,'Spool','job-'+first.sha256,'business-backup.age')),a.bytes);
});

test('staging is durable before delivery; a source archive can disappear without losing the pending ciphertext',async t=>{
  const f=await fixture(t),a=await f.archive(),c=await f.open();await c.stageArchive(a.directory);assert.equal(f.puts,0);await rm(a.directory,{recursive:true});await c.close();const reopened=await f.open(),result=await reopened.flush();assert.equal(result.phase,'verified');assert.equal(result.verified,1);const receipt=result.lastReceipt,copy=await retrieveFictionalCipherReplica({receipt,transport:f.transport,destination:join(f.root,'MacCopy')});assert(copy.independentlyRetrieved);assert.deepEqual(await readFile(join(copy.destination,'business-backup.age')),a.bytes);assert.deepEqual(JSON.parse(await readFile(join(copy.destination,'manifest.json'),'utf8')),a.manifest);
});

test('a lost acknowledgement after actual publication replays the same keys after restart and preserves backoff',async t=>{
  const f=await fixture(t),a=await f.archive();let fail=true;const c=await f.open({afterPublish:()=>{if(fail){fail=false;throw Error('fictional lost ack');}}});await c.stageArchive(a.directory);const first=await c.flush();assert.equal(first.phase,'pending');assert.equal(first.retryWaiting,1);assert.equal(f.objects.size,2);await c.close();const next=await f.open();assert.equal((await next.flush()).retryWaiting,1);assert.equal(f.objects.size,2);f.advance(15*60000);const result=await next.flush();assert.equal(result.phase,'verified');assert.equal(f.objects.size,2);assert.equal((await next.stageArchive(a.directory)).verified,true);assert.equal((await next.exportReceipts()).verifiedReceipts.length,1);
});

test('a changed replica manifest or ciphertext cannot be retrieved under an earlier trusted receipt',async t=>{
  const f=await fixture(t),a=await f.archive(),c=await f.open();await c.stageArchive(a.directory);const r=(await c.flush()).lastReceipt,original=Buffer.from(f.objects.get(r.commitKey));f.objects.set(r.commitKey,Buffer.from('fictional replacement receipt'));
  await assert.rejects(retrieveFictionalCipherReplica({receipt:r,transport:f.transport,destination:join(f.root,'WrongManifest')}),/trusted source/u);assert(!((await readdir(f.root)).includes('WrongManifest')));f.objects.set(r.commitKey,original);f.objects.set(r.cipherKey,Buffer.from('fictional wrong cipher'));await assert.rejects(retrieveFictionalCipherReplica({receipt:r,transport:f.transport,destination:join(f.root,'WrongCipher')}),/original manifest/u);assert(!((await readdir(f.root)).includes('WrongCipher')));
});

test('plaintext, extra manifest fields and links refuse staging without invoking the transport',async t=>{
  const f=await fixture(t),c=await f.open(),a=await f.archive();await writeFile(join(a.directory,'business-backup.age'),'fictional plaintext');await assert.rejects(c.stageArchive(a.directory),/original manifest/u);
  await assert.rejects(openFictionalCipherReplica({root:join(f.root,'NoPrivate'),transport:f.transport,create:true,identityPath:'fictional-private-key'}),/private identity/u);assert(!(await readdir(f.root)).includes('NoPrivate'));
  await writeFile(join(a.directory,'business-backup.age'),a.bytes);await writeFile(join(a.directory,'manifest.json'),JSON.stringify({...a.manifest,privateIdentity:'fictional sentinel'}));await assert.rejects(c.stageArchive(a.directory),/manifest/u);await writeFile(join(a.directory,'manifest.json'),JSON.stringify(a.manifest));const link=join(f.source,'backup-2026-11-28-'+randomUUID());await symlink(a.directory,link);await assert.rejects(c.stageArchive(link),/marked original/u);assert.equal(f.puts,0);assert.equal((await readdir(join(f.root,'Spool'))).filter(x=>x.startsWith('job-')).length,0);
});

test('weekly retrieval keeps the latest four closed weeks, defers the current week and repeats without new copies',async t=>{
  const f=await fixture(t),c=await f.open();for(const date of ['2026-11-01','2026-11-08','2026-11-15','2026-11-22','2026-11-29','2026-12-01'])await c.stageArchive((await f.archive(date)).directory);await c.flush();const receiptList=await c.exportReceipts(),root=join(f.root,'MacWeekly'),options={root,transport:f.transport,receiptList,now:new Date('2026-12-01T04:00:00+08:00')};const first=await pullFictionalWeeklyReplica({...options,create:true});assert.equal(first.retrieved,4);assert(first.currentWeekDeferred);assert.deepEqual(first.entries.map(e=>e.week).sort(),['2026-11-02','2026-11-09','2026-11-16','2026-11-23']);assert.deepEqual(first.missingClosedWeeks,[]);const index=await readFile(join(root,'WEEKLY.json')),second=await pullFictionalWeeklyReplica(options);assert.equal(second.retrieved,0);assert.equal(second.replayed,4);assert.deepEqual(await readFile(join(root,'WEEKLY.json')),index);assert.equal((await readdir(root)).filter(n=>n.startsWith('week-')).length,4);
});

test('a weekly file saved before its index survives restart, while a changed local copy is never overwritten',async t=>{
  const f=await fixture(t),c=await f.open();await c.stageArchive((await f.archive()).directory);await c.flush();const options={root:join(f.root,'MacWeekly'),transport:f.transport,receiptList:await c.exportReceipts(),now:new Date('2026-12-01T04:00:00+08:00')},first=await pullFictionalWeeklyReplica({...options,create:true}),indexPath=join(options.root,'WEEKLY.json'),index=JSON.parse(await readFile(indexPath,'utf8'));index.entries=[];await writeFile(indexPath,JSON.stringify(index));const second=await pullFictionalWeeklyReplica(options);assert.equal(second.retrieved,1);assert.equal((await readdir(options.root)).filter(n=>n.startsWith('week-')).length,1);const path=join(options.root,first.entries[0].directory,'business-backup.age');await writeFile(path,'fictional local corruption');await assert.rejects(pullFictionalWeeklyReplica(options),/copy changed/u);assert.equal(await readFile(path,'utf8'),'fictional local corruption');
});

test('weekly retrieval does not invent missing weeks or prune the last good copy when a newer retrieval fails',async t=>{
  const f=await fixture(t),c=await f.open();await c.stageArchive((await f.archive('2026-11-15')).directory);await c.flush();const options={root:join(f.root,'MacWeekly'),transport:f.transport,receiptList:await c.exportReceipts(),now:new Date('2026-12-01T04:00:00+08:00')},first=await pullFictionalWeeklyReplica({...options,create:true});assert.equal(first.entries.length,1);assert.equal(first.missingClosedWeeks.length,3);await c.stageArchive((await f.archive('2026-11-29')).directory);await c.flush();const list=await c.exportReceipts(),newest=list.verifiedReceipts.find(r=>r.date==='2026-11-29');f.objects.delete(newest.cipherKey);const before=await readFile(join(options.root,'WEEKLY.json'));await assert.rejects(pullFictionalWeeklyReplica({...options,receiptList:list}),/ciphertext is missing/u);assert.deepEqual(await readFile(join(options.root,'WEEKLY.json')),before);assert.equal((await readdir(options.root)).filter(n=>n.startsWith('week-')).length,1);
});

test('an existing retrieval directory and a different target never overwrite prior local files',async t=>{
  const f=await fixture(t),a=await f.archive(),c=await f.open();await c.stageArchive(a.directory);const r=(await c.flush()).lastReceipt,dest=join(f.root,'Existing');await mkdir(dest);await writeFile(join(dest,'keep'),'fictional original');await assert.rejects(retrieveFictionalCipherReplica({receipt:r,transport:f.transport,destination:dest}),{code:'EEXIST'});assert.equal(await readFile(join(dest,'keep'),'utf8'),'fictional original');await c.close();await assert.rejects(f.open({transport:{...f.transport,targetSha256:'c'.repeat(64)}}),/destination changed/u);
});

test('concurrent stage and flush calls serialize inside the same owner instead of stranding the encryption hook',async t=>{
  const f=await fixture(t),a=await f.archive(),b=await f.archive('2026-11-29'),c=await f.open();await Promise.all([c.stageArchive(a.directory),c.flush(),c.stageArchive(b.directory),c.flush()]);await c.flush();assert.equal((await c.exportReceipts()).verifiedReceipts.length,2);assert.equal(f.objects.size,4);
});

test('seven daily and four weekly verified copies retire together while an older unverified original is kept',async t=>{
  const f=await fixture(t),c=await f.open(),pending=await f.archive('2026-10-31');await c.stageArchive(pending.directory);const originalPut=f.transport.putImmutable;f.transport.putImmutable=async(key,...rest)=>{if(key.includes(pending.manifest.sha256))throw Error('fictional offline object');return originalPut(key,...rest);};
  for(let day=1;day<=22;day++){const a=await f.archive('2026-11-'+String(day).padStart(2,'0'));await c.stageArchive(a.directory);await c.flush();}
  const receipts=(await c.exportReceipts()).verifiedReceipts,dates=receipts.map(r=>r.date).sort();assert.deepEqual(dates,['2026-11-01','2026-11-08','2026-11-15','2026-11-16','2026-11-17','2026-11-18','2026-11-19','2026-11-20','2026-11-21','2026-11-22']);assert.equal(f.objects.size,20);assert((await readdir(join(f.root,'Spool'))).includes('job-'+pending.manifest.sha256));assert.equal((await c.flush()).pending,1);
});

test('interrupted remote retirement resumes under the original receipt without re-uploading or deleting newer copies',async t=>{
  const f=await fixture(t),c=await f.open();for(let day=1;day<=8;day++){const a=await f.archive('2026-11-'+String(day).padStart(2,'0'));await c.stageArchive(a.directory);await c.flush();}
  const before=(await c.exportReceipts()).verifiedReceipts,first=before.find(r=>r.date==='2026-11-02'),remove=f.transport.deleteImmutable;let failed=false;
  f.transport.deleteImmutable=async(key,...args)=>{await remove(key,...args);if(!failed&&key===first.commitKey){failed=true;throw Error('fictional retirement ack lost');}};
  const next=await f.archive('2026-11-09');await c.stageArchive(next.directory);const interrupted=await c.flush();assert.equal(interrupted.phase,'cleanup-pending');assert.equal(interrupted.cleanupPending,1);assert(failed);await c.close();const reopen=await f.open();await reopen.flush();const dates=(await reopen.exportReceipts()).verifiedReceipts.map(r=>r.date);assert(!dates.includes('2026-11-02'));assert(dates.includes('2026-11-09'));assert(!f.objects.has(first.commitKey));assert(!f.objects.has(first.cipherKey));assert(!(await readdir(join(f.root,'Spool'))).some(n=>n.startsWith('.retired-')));
});

test('a changed obsolete object is retained for attention while new daily replicas still complete',async t=>{
  const f=await fixture(t),c=await f.open();for(let day=1;day<=8;day++){await c.stageArchive((await f.archive('2026-11-'+String(day).padStart(2,'0'))).directory);await c.flush();}const old=(await c.exportReceipts()).verifiedReceipts.find(r=>r.date==='2026-11-02');f.objects.set(old.cipherKey,Buffer.from('fictional changed old object'));await c.stageArchive((await f.archive('2026-11-09')).directory);const first=await c.flush();assert.equal(first.phase,'cleanup-pending');assert.equal(first.lastReceipt.date,'2026-11-09');assert.equal(first.pending,0);await c.stageArchive((await f.archive('2026-11-10')).directory);const next=await c.flush();assert.equal(next.lastReceipt.date,'2026-11-10');assert.equal(next.pending,0);assert.equal(f.objects.get(old.cipherKey).toString(),'fictional changed old object');assert((await readdir(join(f.root,'Spool'))).includes('.retired-job-'+old.sha256));
});
