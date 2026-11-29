import {readFile} from 'node:fs/promises';
import {restoreOfflineRecoveryPair,restoreOfflineRecoveryOverSsh} from './owner.mjs';
import {privateBytes} from '../morning-watch/private-files.mjs';
import {checkRecoveryRuntime} from './kit-guard.mjs';
try{
 const args=process.argv.slice(2),names=['--pair','--identity','--destination','--core-bundle','--age-tool'],values={};
 if(args.shift()!=='--fictional'||![names.length*2,(names.length+1)*2].includes(args.length))throw Error();
 while(args.length){const key=args.shift(),value=args.shift();if(![...names,'--ssh-settings'].includes(key)||values[key]||!value?.startsWith('/'))throw Error();values[key]=value;}
 if(names.some(n=>!values[n]))throw Error();
 await checkRecoveryRuntime(values['--core-bundle']);
 const descriptor=JSON.parse(await readFile(values['--age-tool']));
 if(descriptor.githubDigestVerified!==true)throw Error();
 const sshSettings=values['--ssh-settings']?JSON.parse(await privateBytes(values['--ssh-settings'])):undefined;
 const restore=sshSettings?restoreOfflineRecoveryOverSsh:restoreOfflineRecoveryPair;
 const result=await restore({pairDirectory:values['--pair'],identityPath:values['--identity'],destination:values['--destination'],bundleDirectory:values['--core-bundle'],ageTool:{path:descriptor.age,version:descriptor.version,sha256:descriptor.binarySha256},sshSettings});
 process.stdout.write(JSON.stringify(result)+'\n');
}catch{process.stderr.write('虚构离线恢复未完成；原目录未被指定为覆盖目标，不显示资料或凭证摘录。\n');process.exitCode=1;}
