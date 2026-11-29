import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,realpath,rm,cp,lstat,mkdir,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {verifyRecoveryKit} from './verify-kit.mjs';
const source=process.env.LIFEOPS_RECOVERY_KIT;
test('current complete recovery package refuses platform, changed code and occupied targets before taking private input',async t=>{
 assert(source,'Explicit packaged fictional kit required');const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-r47-kit-')));t.after(()=>rm(root,{recursive:true,force:true}));const kit=join(root,'Kit');await cp(source,kit,{recursive:true});const manifest=await verifyRecoveryKit(kit);assert(manifest.files.length>1200);await assert.rejects(verifyRecoveryKit(kit,{platform:process.platform==='linux'?'darwin':'linux'}));
 const core=join(kit,'Runtime/core/core.mjs'),bytes=await readFile(core);await writeFile(core,Buffer.concat([bytes,Buffer.from('\n// fictional altered package\n')]));
 const destination=join(root,'Unwritten'),child=spawn(process.execPath,[join(kit,'operations/offline-recovery/receiver-cli.mjs'),'--fictional',destination,'--core-bundle',join(kit,'Runtime/core')],{stdio:['pipe','pipe','pipe']});let stdout='';child.stdout.on('data',b=>stdout+=b);child.stderr.resume();const code=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('Changed-code receiver waited for private stdin'));},10000);child.once('error',reject);child.once('close',c=>{clearTimeout(timer);resolve(c);});});assert.equal(code,1);assert.equal(stdout,'');await assert.rejects(lstat(destination),{code:'ENOENT'});await writeFile(core,bytes);
 const runtime=join(kit,'Runtime'),builder=resolve('scripts/prepare-recovery-kit.mjs'),wrongTarget=join(root,'WrongManifest');assert.notEqual(spawnSync(process.execPath,[builder,'--fictional','--runtime',runtime,'--manifest-sha256','0'.repeat(64),'--out',wrongTarget],{stdio:'ignore'}).status,0);await assert.rejects(lstat(wrongTarget),{code:'ENOENT'});
 const occupied=join(root,'Occupied');await mkdir(occupied,{mode:0o700});await writeFile(join(occupied,'keep'),'fictional original');assert.notEqual(spawnSync(process.execPath,[builder,'--fictional','--runtime',runtime,'--manifest-sha256',manifest.runtimeManifestSha256,'--out',occupied],{stdio:'ignore'}).status,0);assert.deepEqual(await readdir(occupied),['keep']);assert.equal(await readFile(join(occupied,'keep'),'utf8'),'fictional original');
});
