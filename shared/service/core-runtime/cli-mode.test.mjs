import {test} from 'node:test';import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';import {mkdtemp,realpath,rm,writeFile,readFile,readdir,lstat} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,dirname,resolve} from 'node:path';import {fileURLToPath} from 'node:url';
import {FictionalSharedStore} from '../store.mjs';
import {startFictionalServer} from '../server.mjs';
const server=resolve(dirname(fileURLToPath(import.meta.url)),'../server.mjs');
const backupCli=resolve(dirname(fileURLToPath(import.meta.url)),'../backup-cli.mjs');
for(const old of [false,true])test(`library entry points cannot activate an implicit task engine (existing=${old})`,async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-library-mode-')));t.after(()=>rm(root,{recursive:true,force:true}));const folder=old?root:join(root,'untouched');
 if(old){await writeFile(join(root,'FICTIONAL_ONLY'),'LIFEOPS_FICTIONAL_SHARED_V1\n');await writeFile(join(root,'keep.txt'),'虚构旧记录');}
 const before=await readdir(root);
 for(const open of [()=>FictionalSharedStore.open(folder),()=>FictionalSharedStore.open(folder,{backend:{}}),()=>startFictionalServer({folder}),()=>startFictionalServer({folder,coreRuntime:{}})])await assert.rejects(open(),/必须明确提供对应的日用核心/);
 assert.deepEqual(await readdir(root),before);if(old){assert.equal(await readFile(join(root,'keep.txt'),'utf8'),'虚构旧记录');assert.equal(await readFile(join(root,'FICTIONAL_ONLY'),'utf8'),'LIFEOPS_FICTIONAL_SHARED_V1\n');}else await assert.rejects(lstat(folder),{code:'ENOENT'});
});
for(const mode of ['create','restore'])test(`backup CLI requires the canonical bundle before reading any ${mode} inputs`,async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-backup-cli-mode-')));t.after(()=>rm(root,{recursive:true,force:true}));const target=join(root,'must-not-exist'),missing=join(root,'must-not-read.json');
 const args=mode==='create'?['--origin','http://127.0.0.1:1','--settings',missing,'--output',target]:['--backup',missing,'--folder',target];
 assert.throws(()=>execFileSync(process.execPath,[backupCli,mode,'--fictional',...args],{encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe']}),error=>error.status===1&&/必须明确提供 --core-bundle/u.test(error.stderr)&&!error.stderr.includes('ENOENT'));
 assert.deepEqual(await readdir(root),[]);
});
for(const old of [false,true])test(`CLI refuses the old JSON default before touching files or TLS settings (existing=${old})`,async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-cli-mode-')));t.after(()=>rm(root,{recursive:true,force:true}));const folder=old?root:join(root,'new');
 if(old){await writeFile(join(folder,'FICTIONAL_ONLY'),'LIFEOPS_FICTIONAL_SHARED_V1\n');await writeFile(join(folder,'keep.txt'),'虚构旧行为原件');}
 let result;try{execFileSync(process.execPath,[server,'--fictional','--data-dir',folder,'--port','0','--tls-settings',join(root,'must-not-read-settings.json')],{encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe']});assert.fail('Old execution mode unexpectedly started');}catch(error){result=error;}
 assert.equal(result.status,1);assert.match(result.stderr,/必须明确提供 --core-bundle/);assert(!result.stderr.includes('ENOENT'));
 if(old){assert.equal(await readFile(join(folder,'keep.txt'),'utf8'),'虚构旧行为原件');assert.deepEqual((await readdir(folder)).sort(),['FICTIONAL_ONLY','keep.txt']);}else await assert.rejects(lstat(folder),{code:'ENOENT'});
});
