import {build} from '../core-runtime/node_modules/esbuild/lib/main.js';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname,relative,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const folder=dirname(fileURLToPath(import.meta.url)),root=resolve(folder,'../../..');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const result=await build({absWorkingDir:root,entryPoints:[join(folder,'native-runtime.mjs')],bundle:true,platform:'node',format:'cjs',target:'node18',write:false,metafile:true,logLevel:'silent',define:{'import.meta.url':'__nativeImportMetaUrl'},banner:{js:'var __nativeImportMetaUrl = require("node:url").pathToFileURL(__filename).href;'}});
const bytes=result.outputFiles[0].contents,inputs=[];
for(const path of Object.keys(result.metafile.inputs).sort())inputs.push({path:relative(resolve(folder,'..'),resolve(root,path)),sha256:sha(await readFile(resolve(root,path)))});
const proof={fixtureOnly:true,format:1,kind:'lifeops-fictional-native-commonjs',esbuildVersion:'0.28.1',sha256:sha(bytes),bytes:bytes.length,inputs};
if(process.argv.includes('--check')){
  if(sha(await readFile(join(folder,'native-runtime.cjs')))!==proof.sha256||JSON.stringify(JSON.parse(await readFile(join(folder,'native-runtime-build.json'))))!==JSON.stringify(proof))throw Error('Native CommonJS bundle is stale; run build-native.mjs');
}else{
  await writeFile(join(folder,'native-runtime.cjs'),bytes);await writeFile(join(folder,'native-runtime-build.json'),JSON.stringify(proof,null,2)+'\n');
}
console.log(JSON.stringify({sha256:proof.sha256,bytes:proof.bytes,inputs:inputs.length,check:process.argv.includes('--check')}));
