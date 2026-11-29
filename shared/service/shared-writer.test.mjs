import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {claimSharedWriter} from './shared-writer.mjs';

async function fixture(t){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-shared-writer-'))),cleanup=[];t.after(async()=>{for(const run of cleanup.reverse())await run();await rm(root,{recursive:true,force:true});});return{root,cleanup};}
test('live shared writer excludes a second and releases for a clean reopen',async t=>{
 const f=await fixture(t),{root}=f;let release=await claimSharedWriter(root);f.cleanup.push(()=>release?.());
 const before=await readFile(join(root,'WRITER.json'),'utf8');await assert.rejects(claimSharedWriter(root),/已有共享服务/u);
 assert.equal(await readFile(join(root,'WRITER.json'),'utf8'),before);await release();release=await claimSharedWriter(root);assert.notEqual(await readFile(join(root,'WRITER.json'),'utf8'),before);
});
test('stale shared metadata with reused PID 1 recovers only after its actual owner is killed',async t=>{
 const f=await fixture(t),{root}=f,source=`import {claimSharedWriter} from ${JSON.stringify(new URL('./shared-writer.mjs',import.meta.url).href)};Object.defineProperty(process,'pid',{value:1});await claimSharedWriter(process.argv[1]);console.log('ready');setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,['--input-type=module','--eval',source,root],{stdio:['ignore','pipe','pipe']});
 f.cleanup.push(async()=>{if(child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGKILL');await exited;}});
 await Promise.race([once(child.stdout,'data'),new Promise((_,reject)=>{const timeout=setTimeout(()=>reject(Error('Fictional lock missing')),5000);timeout.unref();})]);
 const old=JSON.parse(await readFile(join(root,'WRITER.json'),'utf8'));assert.equal(old.pid,1);
 await assert.rejects(claimSharedWriter(root),/已有共享服务/u);
 const exited=once(child,'exit');child.kill('SIGKILL');await exited;
 const release=await claimSharedWriter(root);f.cleanup.push(release);const current=JSON.parse(await readFile(join(root,'WRITER.json'),'utf8'));
 assert.equal(current.guardId,old.guardId);assert.notEqual(current.token,old.token);assert.equal(current.pid,process.pid);
});
test('an unknown live legacy PID 1 is preserved rather than treated as a recoverable current lease',async t=>{
 const {root}=await fixture(t),before=JSON.stringify({pid:1,token:'fictional-legacy-owner'});await writeFile(join(root,'WRITER.json'),before);
 await assert.rejects(claimSharedWriter(root),/已有共享服务/u);assert.equal(await readFile(join(root,'WRITER.json'),'utf8'),before);
});
test('two simultaneous shared recoveries have only one writer',async t=>{
 const f=await fixture(t),{root}=f,rows=await Promise.allSettled([claimSharedWriter(root),claimSharedWriter(root)]);
 assert.equal(rows.filter(row=>row.status==='fulfilled').length,1);assert.equal(rows.filter(row=>row.status==='rejected').length,1);
 for(const row of rows)if(row.status==='fulfilled')f.cleanup.push(row.value);
});
test('shared metadata symbolic links are rejected without changing their target',async t=>{
 const {root}=await fixture(t),outside=join(root,'Outside.json'),before=JSON.stringify({pid:999999,token:'fictional-keep'});await writeFile(outside,before);await symlink(outside,join(root,'WRITER.json'));
 await assert.rejects(claimSharedWriter(root),/处理端锁无效/u);assert.equal(await readFile(outside,'utf8'),before);
});
