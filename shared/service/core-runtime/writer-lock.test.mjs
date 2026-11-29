import {test} from 'node:test';import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';import{once}from'node:events';
import {mkdtemp,realpath,rm,readFile,symlink,writeFile} from 'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';
import{claimCoreWriter}from'./writer-lock.mjs';
import{buildFictionalCore}from'./build.mjs';
import{openFictionalCoreHost}from'./host.mjs';
import{fileURLToPath}from'node:url';

test('SIGKILL releases exclusion, stale owner metadata is recovered, and a second live writer stays blocked',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-core-writer-kill-')));let release;
  t.after(async()=>{await release?.();await rm(root,{recursive:true,force:true});});
  const source=`import{claimCoreWriter}from ${JSON.stringify(new URL('./writer-lock.mjs',import.meta.url).href)};await claimCoreWriter(process.argv[1]);console.log('locked');setInterval(()=>{},1000);`;
  const child=spawn(process.execPath,['--input-type=module','-e',source,root],{stdio:['ignore','pipe','pipe']});
  t.after(()=>{if(child.exitCode===null&&!child.killed)child.kill('SIGKILL');});
  await Promise.race([once(child.stdout,'data'),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Child lock not acquired')),5000);timer.unref();})]);
  await assert.rejects(claimCoreWriter(root),/exclusive/);const old=JSON.parse(await readFile(join(root,'.core-writer.lock'),'utf8'));
  child.kill('SIGKILL');await once(child,'exit');release=await claimCoreWriter(root);
  const current=JSON.parse(await readFile(join(root,'.core-writer.lock'),'utf8'));assert.notEqual(current.lockId,old.lockId);assert.equal(current.pid,process.pid);
  await assert.rejects(claimCoreWriter(root),/exclusive/);await release();release=await claimCoreWriter(root);
});
test('a stale recovery race has one winner and the loser cannot clear its metadata',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-core-writer-race-')));const releases=[];
  t.after(async()=>{for(const release of releases)await release();await rm(root,{recursive:true,force:true});});
  const settled=await Promise.allSettled([claimCoreWriter(root),claimCoreWriter(root)]);
  for(const row of settled)if(row.status==='fulfilled')releases.push(row.value);
  assert.equal(releases.length,1);assert.equal(settled.filter(row=>row.status==='rejected').length,1);assert.equal(JSON.parse(await readFile(join(root,'.core-writer.lock'),'utf8')).pid,process.pid);
});
test('a symbolic guard never alters its external target',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-core-writer-symlink-'))),outside=join(root,'outside');
  t.after(()=>rm(root,{recursive:true,force:true}));await writeFile(outside,'keep');await symlink(outside,join(root,'.core-writer.sqlite'));
  await assert.rejects(claimCoreWriter(root),/regular/);assert.equal(await readFile(outside,'utf8'),'keep');
});

test('a killed real core reopens without lock deletion, preserves its period/deadline and replays one actual receipt',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-core-kill-facts-'))),folder=join(root,'vault'),bundleDirectory=join(root,'build');let host;
  t.after(async()=>{await host?.close();await rm(root,{recursive:true,force:true});});
  await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||fileURLToPath(new URL('../../../../lifeops',import.meta.url)),outdir:bundleDirectory});
  const request={toolName:'create_task',arguments:{title:'虚构强退仍保留',date:'2026-11-25',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'},source:'system',callId:'fictional-kill-persisted-task'};
  const source=`import{openFictionalCoreHost}from ${JSON.stringify(new URL('./host.mjs',import.meta.url).href)};const h=await openFictionalCoreHost({folder:process.argv[1],bundleDirectory:process.argv[2],create:true});const result=await h.runtime.executeToolCall(${JSON.stringify(request)});if(!result.success)throw Error(result.output);console.log('committed');setInterval(()=>{},1000);`;
  const child=spawn(process.execPath,['--input-type=module','-e',source,folder,bundleDirectory],{stdio:['ignore','pipe','pipe']});
  t.after(()=>{if(child.exitCode===null&&!child.killed)child.kill('SIGKILL');});
  await Promise.race([once(child.stdout,'data'),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Core did not commit')),10000);timer.unref();})]);
  await assert.rejects(openFictionalCoreHost({folder,bundleDirectory}),{code:'EEXIST'});
  child.kill('SIGKILL');await once(child,'exit');host=await openFictionalCoreHost({folder,bundleDirectory});
  const before=(await host.store.readTaskDb({readOnly:true})).tasks;assert.equal(before.length,1);assert.equal(before[0].endDate,'2026-12-02');assert.equal(before[0].dueDate,'2026-12-03');assert.equal(before[0].dueTime,'17:30');
  const result=await host.runtime.executeToolCall(request);assert(result.success);assert.deepEqual((await host.store.readTaskDb({readOnly:true})).tasks,before);
  assert(await host.runtime.undoOperation(request.callId));assert.equal((await host.store.readTaskDb({readOnly:true})).tasks.length,0);
});
