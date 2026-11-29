import assert from 'node:assert/strict';
import {readFile,readdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const repo=fileURLToPath(new URL('../',import.meta.url)),root=join(repo,'shared/service'),sha=b=>createHash('sha256').update(b).digest('hex');
const proof=JSON.parse(await readFile(join(root,'SOURCE-ORIGIN.json')));
assert.equal(proof.format,'lifeops-shared-source-export-v1');assert.equal(proof.fixtureOnly,true);assert.equal(proof.privateGitHistoryImported,false);assert.equal(proof.personalRecordsIncluded,false);
const paths=[];async function walk(dir,prefix=''){for(const name of await readdir(dir)){if(name==='node_modules')continue;const path=join(dir,name),relative=prefix+name,s=await lstat(path);assert(!s.isSymbolicLink());if(s.isDirectory())await walk(path,relative+'/');else{assert(s.isFile());if(relative!=='SOURCE-ORIGIN.json')paths.push(relative);}}}
await walk(root);assert.deepEqual(paths.sort(),proof.publicFiles.map(r=>r.path).sort());
for(const row of proof.publicFiles){assert(!row.path.startsWith('/')&&!row.path.split('/').includes('..'));const path=resolve(root,row.path);assert(path.startsWith(root+'/'));const bytes=await readFile(path);assert(!bytes.includes(0));assert.equal(bytes.length,row.bytes);assert.equal(sha(bytes),row.sha256);}
for(const row of proof.sourceFiles){const bytes=await readFile(join(repo,row.path));assert.equal(sha(bytes),row.publicSha256??row.sha256);if(row.publicSha256&&row.publicSha256!==row.sha256){const allowed={'shared/service/core-runtime/fact-bridge.test.mjs':'historical-fixture-transport-only','shared/service/core-runtime/fact-transfer-cli.integration.mjs':'historical-fixture-transport-only','shared/service/core-runtime/server-model-shared.test.mjs':'fictional-auth-header-construction-only'};assert.equal(row.change,allowed[row.path]);assert(allowed[row.path]);}}
const pins=JSON.parse(await readFile(join(root,'fixtures/desktop-cores/PINNED.json')));assert.equal(pins.format,'lifeops-desktop-core-text-fixtures-v1');let historical=0;
for(const row of pins.versions)for(const file of row.textFiles){const bytes=await readFile(join(root,'fixtures/desktop-cores',file.path));assert.equal(bytes.length,file.bytes);assert.equal(sha(bytes),file.sha256);historical++;}
assert.equal(historical,proof.historicalTextCoreFiles);console.log(JSON.stringify({verified:true,sourceFiles:proof.sourceFiles.length,publicTextFiles:proof.publicFiles.length,historicalCoreFiles:historical,privateHistoryImported:false}));
