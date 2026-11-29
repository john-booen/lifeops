import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepareSharedClientFixture} from '../src/features/sharedClient/prepare-vault.mjs';
export {prepareSharedClientFixture};

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2),options={};
  for(let n=0;n<args.length;n+=2){if(!['--destination','--package','--client'].includes(args[n])||!args[n+1])throw Error('Usage: --destination NEW_VAULT --package PLUGIN_PACKAGE --client mac-a|mac-b');options[args[n].slice(2)]=args[n+1];}
  if(!options.destination||!options.package||!options.client)throw Error('A new fictional destination, package and client are required');
  console.log(JSON.stringify(await prepareSharedClientFixture({destination:options.destination,packageDirectory:options.package,client:options.client})));
}
