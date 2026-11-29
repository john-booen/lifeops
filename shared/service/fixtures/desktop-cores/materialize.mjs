import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile,rm,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url)),sha=b=>createHash('sha256').update(b).digest('hex');
/** Recreate only reviewed historical code modules; never restores user data. */
export async function materializePinnedCore(pin,destination){
 assert(/^0\.5\.(133|135|137(?:-r(?:15|18))?)$/u.test(pin.version));
 assert(Array.isArray(pin.textFiles)&&pin.textFiles.length===7);
 const files=new Map();
 for(const row of pin.textFiles){
  assert(/^[a-z0-9.-]+$/u.test(row.name)&&row.path==='text/'+pin.version+'/'+row.name&&!files.has(row.name));
  const path=join(root,row.path),stat=await lstat(path);assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1);
  const bytes=await readFile(path);assert.equal(bytes.length,row.bytes);assert.equal(sha(bytes),row.sha256);files.set(row.name,bytes);
 }
 assert.equal(sha(files.get('core.mjs')),pin.coreSha256);assert.equal(sha(files.get('migration-utils.mjs')),pin.migrationSha256);assert.equal(sha(files.get('task-form-utils.mjs')),pin.formSha256);
 destination=resolve(destination);await mkdir(destination);
 try{for(const[name,bytes]of files)await writeFile(join(destination,name),bytes,{flag:'wx'});}catch(error){await rm(destination,{recursive:true,force:true});throw error;}
 return destination;
}
