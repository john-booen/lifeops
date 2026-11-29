import assert from 'node:assert/strict';
import {readFile,readdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

export async function verifyRuntime(root,{platform=process.platform,arch=process.arch}={}){
 root=resolve(root);const manifest=JSON.parse(await readFile(join(root,'DISTRIBUTION.json')));
 assert.equal(manifest.format,'lifeops-fictional-service-distribution-v1');assert.equal(manifest.fixtureOnly,true);
 assert.equal(manifest.platform,platform,'Distribution platform mismatch');assert.equal(manifest.arch,arch,'Distribution architecture mismatch');
 assert.equal(manifest.personalRecordsIncluded,false);assert.equal(manifest.credentialsIncluded,false);
 assert(Array.isArray(manifest.files)&&manifest.files.length>0);
 const actual=[];
 async function walk(folder,prefix=''){for(const name of await readdir(folder)){const path=join(folder,name),relative=prefix+name,s=await lstat(path);assert(!s.isSymbolicLink(),'Runtime symlinks are not allowed');if(s.isDirectory())await walk(path,relative+'/');else{assert(s.isFile()&&s.nlink===1);if(relative!=='DISTRIBUTION.json')actual.push(relative);}}}
 await walk(root);assert.deepEqual(actual.sort(),manifest.files.map(r=>r.path).sort());
 for(const row of manifest.files){assert(typeof row.path==='string'&&row.path&&!row.path.startsWith('/')&&!row.path.split('/').some(p=>p==='.'||p==='..'||p===''));const path=resolve(root,row.path);assert(path.startsWith(root+'/'));const bytes=await readFile(path);assert.equal(bytes.length,row.bytes,row.path);assert.equal(createHash('sha256').update(bytes).digest('hex'),row.sha256,row.path);}
 for(const row of manifest.sourceFiles){const file=manifest.files.find(f=>f.path===row.path);assert(file&&file.sha256===row.sha256);}
 return manifest;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const m=await verifyRuntime(dirname(fileURLToPath(import.meta.url)));
 console.log(JSON.stringify({verified:true,fixtureOnly:true,platform:m.platform,arch:m.arch,files:m.files.length,serviceSource:m.serviceSource,newCoreBuilds:0}));
}
