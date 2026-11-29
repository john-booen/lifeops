import {lstat,open} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {boundedFile,check} from './age-process.mjs';
import {createFictionalRcloneReplica} from './rclone-local.mjs';
import {openFictionalCipherReplica} from './cipher-replica.mjs';
import {stageRetainedFictionalEncryptedArchives} from './retention.mjs';
import {pullFictionalWeeklyReplica} from './weekly-pull.mjs';

export async function runFictionalReplicaCommand(args){
  const [action,...rest]=args,allowed={init:['remote-root','tool'],deliver:['remote-root','tool','archive-root','spool-root','receipts-out'], 'weekly-pull':['remote-root','tool','receipts','local-root','fixture-time']}[action];
  check(allowed,'Choose init, deliver or weekly-pull');const options={};let fictional=false;
  for(let i=0;i<rest.length;i++){if(rest[i]==='--fictional'){check(!fictional,'Repeated fictional flag');fictional=true;continue;}const name=rest[i].slice(2);check(rest[i].startsWith('--')&&allowed.includes(name)&&!Object.hasOwn(options,name)&&rest[i+1]&&!rest[i+1].startsWith('--'),'Invalid explicit replica option');options[name]=rest[++i];}
  check(fictional&&allowed.filter(x=>x!=='fixture-time').every(x=>Object.hasOwn(options,x)),'Explicit fictional mode and all named paths are required');
  let descriptor;try{descriptor=JSON.parse((await boundedFile(resolve(options.tool),8192)).toString());}catch{throw Error('Invalid pinned rclone descriptor');}
  check(descriptor.officialChecksumVerified===true,'Official rclone checksum proof is required');const tool={path:descriptor.path,version:descriptor.version,sha256:descriptor.sha256};
  const transport=await createFictionalRcloneReplica({root:resolve(options['remote-root']),tool,create:action==='init'});
  if(action==='init')return {fixtureOnly:true,initialized:true,targetSha256:transport.targetSha256,realCloud:false};
  if(action==='weekly-pull'){
    let receiptList;try{receiptList=JSON.parse((await boundedFile(resolve(options.receipts),100000)).toString());}catch{throw Error('Invalid trusted source receipt file');}
    const root=resolve(options['local-root']),clock=options['fixture-time']?new Date(options['fixture-time']):new Date();let absent=false;try{await lstat(root);}catch(error){if(error.code==='ENOENT')absent=true;else throw error;}
    return pullFictionalWeeklyReplica({root,create:absent,receiptList,transport,now:clock});
  }
  const root=resolve(options['spool-root']);let absent=false;try{await lstat(root);}catch(error){if(error.code==='ENOENT')absent=true;else throw error;}
  const replica=await openFictionalCipherReplica({root,create:absent,transport});try{
    await stageRetainedFictionalEncryptedArchives(resolve(options['archive-root']),directory=>replica.stageArchive(directory));
    const delivery=await replica.flush(),receipts=await replica.exportReceipts(),file=await open(resolve(options['receipts-out']),'wx',0o600);try{await file.writeFile(JSON.stringify(receipts,null,2)+'\n');await file.sync();}finally{await file.close();}
    return {...delivery,trustedSourceReceiptsWritten:true};
  }finally{await replica.close();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const result=await runFictionalReplicaCommand(process.argv.slice(2));console.log(JSON.stringify(result));if(['pending','cleanup-pending','needs-attention'].includes(result.phase))process.exitCode=2;}
  catch{process.stderr.write('虚构密文副本操作未完成；原密文、请求和已有副本保留。\n');process.exitCode=1;}
}
