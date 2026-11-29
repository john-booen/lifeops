import assert from 'node:assert/strict';
import {readFile,readdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const sha=b=>createHash('sha256').update(b).digest('hex');
export async function verifyRecoveryKit(root,{platform=process.platform,arch=process.arch}={}){
 root=resolve(root);const m=JSON.parse(await readFile(join(root,'RECOVERY-KIT.json')));assert.equal(m.format,'lifeops-fictional-owner-recovery-kit-v1');assert.equal(m.fixtureOnly,true);assert.equal(m.platform,platform);assert.equal(m.arch,arch);assert.equal(m.credentialsIncluded,false);assert.equal(m.ownerIdentityIncluded,false);
 const paths=[];async function walk(p,prefix=''){for(const n of await readdir(p)){const file=join(p,n),rel=prefix+n,s=await lstat(file);assert(!s.isSymbolicLink());if(s.isDirectory())await walk(file,rel+'/');else{assert(s.isFile()&&s.nlink===1);if(rel!=='RECOVERY-KIT.json')paths.push(rel);}}}await walk(root);assert.deepEqual(paths.sort(),m.files.map(r=>r.path).sort());
 for(const r of m.files){assert(r.path&&!r.path.startsWith('/')&&!r.path.split('/').some(s=>s==='..'||s==='.'||s===''));const b=await readFile(join(root,r.path));assert.equal(b.length,r.bytes,r.path);assert.equal(sha(b),r.sha256,r.path);}
 assert.equal(sha(await readFile(join(root,'Runtime/DISTRIBUTION.json'))),m.runtimeManifestSha256);const {verifyRuntime}=await import(pathToFileURL(join(root,'Runtime/verify-runtime.mjs')));const runtime=await verifyRuntime(join(root,'Runtime'),{platform,arch});assert.equal(runtime.coreSource,m.fingerprints.coreSource);assert.equal(runtime.coreSha256,m.fingerprints.coreSha256);
 const core=JSON.parse(await readFile(join(root,'Runtime/core/manifest.json')));assert.equal(sha(await readFile(join(root,'Runtime/core/manifest.json'))),m.fingerprints.coreManifestSha256);assert.equal(core.localProviderUtilities.sha256,m.fingerprints.providerUtilitiesSha256);assert.equal(core.migrationUtilities.sha256,m.fingerprints.migrationUtilitiesSha256);return m;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){const m=await verifyRecoveryKit(dirname(fileURLToPath(import.meta.url)));console.log(JSON.stringify({verified:true,fixtureOnly:true,platform:m.platform,arch:m.arch,files:m.files.length,ownerIdentityIncluded:false}));}
