import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
const here=dirname(fileURLToPath(import.meta.url)),root=join(here,'shared-native-runtime');
export async function verifySharedNativeRuntime(){
 const proof=JSON.parse(await readFile(join(root,'PROVENANCE.json'),'utf8'));
 assert.equal(proof.fixtureOnly,true);assert.equal(proof.sourceArchiveSha256,'b839306b86e9775d003eb68638cfe10bfa5ff29554d9f9a3bebef0569a9c97af');
 for(const row of proof.files){assert(!row.path.startsWith('/')&&!row.path.split('/').includes('..'));const bytes=await readFile(join(root,row.path));assert.equal(bytes.length,row.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),row.sha256);}
 return{fixtureOnly:true,files:proof.files.length,coreSha256:proof.coreSha256,prototypeSource:proof.prototypeSource};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const proof=await verifySharedNativeRuntime(),folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-native-runtime-check-')));
 const {startFictionalServer}=await import('./shared-native-runtime/prototypes/shared-lifeops/server.mjs');
 let service;try{service=await startFictionalServer({folder:join(folder,'service'),accessMode:'required',morningIntervalMs:0,coreRuntime:{bundleDirectory:join(root,'core')}});
 assert.equal(service.store.snapshot().executionEngine.kind,'lifeops-core');const owner=await service.access.createOwner({client:'mac-a',label:'虚构原生隔离预检'});const response=await fetch(service.origin+'/api/state',{headers:{Authorization:'Bearer '+owner.token,'X-LifeOps-Client':'mac-a'}});assert.equal(response.status,200);assert.equal((await response.json()).fixtureOnly,true);console.log(JSON.stringify({...proof,actualServerStarted:true,realProviderCalls:0}));}
 finally{if(service)await service.close();await rm(folder,{recursive:true,force:true});}
}
