import {constants} from 'node:fs';
import {open,lstat,realpath} from 'node:fs/promises';
import {isAbsolute,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openFictionalDesktopHost} from './desktop-host.mjs';
import {loadFictionalCore} from './host.mjs';
import {assertFactCompatibilityManifest} from './fact-compatibility-profiles.mjs';
import {restoreFictionalLocalSource} from './local-source-backup.mjs';
import {previewFictionalFactImport,previewFictionalFactReturn,applyFictionalFactTransfer,verifyFictionalFactPreview} from './fact-bridge.mjs';

const check=v=>{if(!v)throw Error('Explicit private fictional transfer arguments required');};
const stamp=s=>[s.dev,s.ino,s.size,s.ctimeNs,s.mtimeNs,s.nlink].join(':');
async function privateJson(path,max=8100000){
 check(await realpath(path)===resolve(path));const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const s=await fd.stat({bigint:true});check(s.isFile()&&s.nlink===1n&&s.uid===BigInt(process.getuid())&&(s.mode&0o077n)===0n&&s.size>0n&&s.size<=BigInt(max));const b=await fd.readFile();check(stamp(await fd.stat({bigint:true}))===stamp(s)&&stamp(await lstat(path,{bigint:true}))===stamp(s));return JSON.parse(b.toString());}finally{await fd.close();}
}
async function privatePreview(path,value){
 const fd=await open(path,'wx',0o600);try{await fd.writeFile(JSON.stringify(value,null,2)+'\n');await fd.sync();}finally{await fd.close();}
}
export async function main(args=process.argv.slice(2)){
 const phase=args.shift();check(['preview','apply','verify-preview','recover','restore-desktop','init-desktop'].includes(phase)&&args.shift()==='--fictional');const options={};
 const names={'--target':'target','--target-core':'targetCore','--source-core':'sourceCore','--capsule':'capsule','--base':'base','--preview-file':'previewFile','--confirm-sha':'confirmSha','--backup':'backup'};
 for(let i=0;i<args.length;i+=2){const key=names[args[i]],value=args[i+1];check(key&&value&&!Object.hasOwn(options,key));check(key==='confirmSha'?/^[a-f0-9]{64}$/u.test(value):isAbsolute(value));options[key]=value;}
 const allowed=phase==='verify-preview'?['previewFile']:phase==='restore-desktop'?['target','targetCore','backup']:['recover','init-desktop'].includes(phase)?['target','targetCore']:['target','targetCore','sourceCore','capsule','base',phase==='preview'?'previewFile':'confirmSha'];
 check(Object.keys(options).every(k=>allowed.includes(k)));check(allowed.filter(k=>k!=='base').every(k=>options[k]));
 if(phase==='verify-preview'){const value=verifyFictionalFactPreview(await privateJson(options.previewFile,40000000));process.stdout.write(JSON.stringify({...value,phase,valid:true})+'\n');return 0;}
 if(phase==='restore-desktop'){await loadFictionalCore(options.targetCore,{assertManifest:assertFactCompatibilityManifest});const result=await restoreFictionalLocalSource(options.target,await privateJson(options.backup,40000000),{bundleDirectory:options.targetCore,desktopOnly:true});process.stdout.write(JSON.stringify({fixtureOnly:true,phase,files:result.files,verified:result.verified})+'\n');return 0;}
 if(['recover','init-desktop'].includes(phase)){const h=await openFictionalDesktopHost({folder:options.target,bundleDirectory:options.targetCore,create:phase==='init-desktop',recoverInterrupted:phase==='recover'});try{const unresolved=(await new h.core.OperationLedger(h.store).readDocument()).records.filter(r=>r.operationId.startsWith('local:fact-bridge:')&&r.status==='executing').length;process.stdout.write(JSON.stringify({fixtureOnly:true,phase,status:unresolved?'needs-independent-restore':'settled',unresolvedBridgeClaims:unresolved})+'\n');return unresolved?2:0;}finally{await h.close();}}
 const capsule=await privateJson(options.capsule),base=options.base?await privateJson(options.base):null;let host;
 try{
  host=await openFictionalDesktopHost({folder:options.target,bundleDirectory:options.targetCore});
  const settings={sourceBundleDirectory:options.sourceCore},preview=base?await previewFictionalFactReturn(host,capsule,base,settings):await previewFictionalFactImport(host,capsule,settings);
  if(phase==='preview'){
   await privatePreview(options.previewFile,preview);
   process.stdout.write(JSON.stringify({fixtureOnly:true,phase,status:preview.status,sha256:preview.sha256,sourceVersion:preview.sourceVersion,targetVersion:preview.targetVersion,counts:preview.counts,selectedReviewWritten:true})+'\n');
  }else{
   const receipt=await applyFictionalFactTransfer(host,preview,{confirmSha256:options.confirmSha});
   process.stdout.write(JSON.stringify({fixtureOnly:true,phase,status:'saved',operationId:receipt.operationId,replayed:receipt.replayed,sourceVersion:preview.sourceVersion,targetVersion:preview.targetVersion})+'\n');
  }
  return 0;
 }finally{await host?.close();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{process.exitCode=await main();}catch{process.stderr.write('Fictional transfer stopped; keep the original files and review the selected preview, pinned cores and private paths.\n');process.exitCode=1;}
}
