import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile,writeFile,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';import {once} from 'node:events';
import {claimCoreWriter} from './writer-lock.mjs';

async function fixture(t){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-writer-identity-')));t.after(()=>rm(root,{recursive:true,force:true}));return root;}
async function owner(t,root,pid){
  const child=spawn(process.execPath,[fileURLToPath(new URL('./identity-lock-child.mjs',import.meta.url)),root,String(pid)],{stdio:['ignore','pipe','pipe']});let stopped=false;
  const exited=once(child,'exit').then(()=>{stopped=true;});t.after(async()=>{if(!stopped)child.kill('SIGKILL');await exited;});
  const ready=await new Promise((resolve,reject)=>{
    let text='';const timeout=setTimeout(()=>reject(Error('Fictional owner did not become ready')),5000);
    child.once('error',reject);child.once('exit',()=>{clearTimeout(timeout);if(!text.includes('ready'))reject(Error('Fictional owner exited before acquiring the lock'));});
    child.stdout.on('data',chunk=>{text+=chunk;if(text.includes('\n')){clearTimeout(timeout);try{resolve(JSON.parse(text.split('\n')[0]));}catch(error){reject(error);}}});
  });
  assert.equal(ready.actualPid,child.pid);assert.equal(ready.reportedPid,pid);return{async kill(){child.kill('SIGKILL');await exited;}};
}

test('a killed owner reporting PID 1 reopens under the released kernel lock while a live owner still excludes a second writer',async t=>{
  const root=await fixture(t),child=await owner(t,root,1);await assert.rejects(claimCoreWriter(root));await child.kill();const release=await claimCoreWriter(root);await release();
});
test('reused live PID metadata from a killed owner cannot permanently block a new lease',async t=>{
  const root=await fixture(t),child=await owner(t,root,process.pid);await child.kill();const release=await claimCoreWriter(root);await release();
});
test('unknown legacy metadata pointing at a live process is preserved instead of claiming that process is dead',async t=>{
  const root=await fixture(t),raw=JSON.stringify({fixtureOnly:true,pid:process.pid,lockId:'fictional-legacy-live-owner'});await writeFile(join(root,'.core-writer.lock'),raw);
  await assert.rejects(claimCoreWriter(root));assert.equal(await readFile(join(root,'.core-writer.lock'),'utf8'),raw);
});
test('replacing the guard database cannot impersonate a released lease while its recorded process is still alive',async t=>{
  const root=await fixture(t),child=await owner(t,root,process.pid);await child.kill();const raw=await readFile(join(root,'.core-writer.lock'),'utf8');await unlink(join(root,'.core-writer.sqlite'));await writeFile(join(root,'.core-writer.sqlite'),'');
  await assert.rejects(claimCoreWriter(root));assert.equal(await readFile(join(root,'.core-writer.lock'),'utf8'),raw);
});
