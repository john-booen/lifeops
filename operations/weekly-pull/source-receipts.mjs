import{readdir,lstat}from'node:fs/promises';import{join,resolve}from'node:path';import{fileURLToPath}from'node:url';import{createHash}from'node:crypto';
import{privateDirectory,privateBytes,check}from'../morning-watch/private-files.mjs';
import{CIPHER_REPLICA_MARKER,validateFictionalReplicaReceipt,readFictionalReplicaManifest}from'../../shared/service/backup-age/cipher-replica.mjs';
import{MAX_BYTES}from'../../shared/service/backup-age/age-process.mjs';
import{checkRecoveryRuntime}from'../offline-recovery/kit-guard.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex'),exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===keys.slice().sort().join(','),hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const SOURCE_FORMAT='lifeops-fictional-readonly-source-receipts-v1';
const parse=b=>{try{return JSON.parse(b);}catch{throw Error('源回执文件无效，不显示摘录。');}};
async function target(root){const b=await privateBytes(join(root,'TARGET.json'),1024),v=parse(b);check(exact(v,['fixtureOnly','targetSha256'])&&v.fixtureOnly===true&&hex(v.targetSha256),'原副本目标无效。');return{bytes:b,value:v};}
async function activeJobs(root){const names=[];for(const name of await readdir(root)){if(/^job-[a-f0-9]{64}$/.test(name))names.push(name);else check(['FICTIONAL_ONLY','TARGET.json','LAST_RESULT.json','.core-writer.sqlite','.core-writer.sqlite-journal','.core-writer.lock'].includes(name)||/^\.delivery-[a-f0-9-]{36}$/.test(name)||/^\.stage-[a-f0-9-]{36}$/.test(name)||/^\.retired-job-[a-f0-9]{64}$/.test(name),'源待传区有未知资料，未导出。');}check(names.length<=200,'源回执数量超过本轮边界。');return names.sort();}
async function delivery(root,name){try{return await privateBytes(join(root,name,'delivery.json'),16384);}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function sourceStatus(root){let raw;try{raw=await privateBytes(join(root,'LAST_RESULT.json'),16384);}catch(e){if(e.code==='ENOENT')return{raw:null,value:{phase:'unknown'}};throw e;}const v=parse(raw),value={phase:['idle','pending','verified','cleanup-pending','needs-attention'].includes(v.phase)?v.phase:'unknown'};for(const key of['pending','verified','cleanupPending'])if(Number.isSafeInteger(v[key])&&v[key]>=0&&v[key]<=200)value[key]=v[key];return{raw,value};}
/** No writer lock, backup/model call or source write. Only frozen public metadata leaves the source. */
export async function readSourceReceipts(path,{beforeFinalCheck}={}){
 path=resolve(path);const root=await privateDirectory(path);check(root===path&&(await privateBytes(join(root,'FICTIONAL_ONLY'),128)).toString()===CIPHER_REPLICA_MARKER,'只读导出只接受明确的原虚构待传目录。');
 for(let attempt=0;attempt<2;attempt++){
  const t=await target(root),source=await sourceStatus(root),names=await activeJobs(root),receipts=[],seen=[];let changed=false;
  try{for(const name of names){const folder=join(root,name);check(await privateDirectory(folder)===folder,'原请求目录不能是链接。');const raw=await delivery(root,name);seen.push({name,digest:raw?sha(raw):null});if(!raw)continue;const d=parse(raw);if(d.phase!=='verified')continue;
    check(exact(d,['fixtureOnly','job','phase','attempts','at','receipt'])&&d.fixtureOnly===true&&d.job===name&&Number.isSafeInteger(d.attempts)&&d.attempts>0,'原投递记录无效。');const r=validateFictionalReplicaReceipt(d.receipt);check(r.targetSha256===t.value.targetSha256&&name==='job-'+r.sha256&&r.verifiedAt===d.at,'投递与原目标不一致。');
    const intent=parse(await privateBytes(join(folder,'intent.json'),8192)),manifestRaw=await privateBytes(join(folder,'manifest.json'),8192),commit=await privateBytes(join(folder,'commit.json'),16384);check(exact(intent,['fixtureOnly','format','date','archive','targetSha256','sha256','bytes','archiveManifestSha256'])&&intent.fixtureOnly===true&&intent.format==='lifeops-fictional-cipher-replica-v1'&&intent.date===r.date&&intent.archive===r.archive&&intent.targetSha256===r.targetSha256&&intent.sha256===r.sha256&&intent.bytes===r.bytes&&intent.archiveManifestSha256===sha(manifestRaw)&&sha(commit)===r.commitSha256,'源请求或公开清单变化，未导出。');
    const frozen={kind:r.realCloud?'google-drive-external-fictional-data':'rclone-local-fictional',realCloud:r.realCloud,targetSha256:r.targetSha256,async get(key){check(key===r.commitKey,'只读校验只取本地冻结清单。');return commit;}},m=await readFictionalReplicaManifest(r,frozen);check(JSON.stringify(parse(manifestRaw))===JSON.stringify(m),'源清单与原确认回执不符。');const cipher=await privateBytes(join(folder,'business-backup.age'),MAX_BYTES);check(cipher.length===r.bytes&&sha(cipher)===r.sha256&&cipher.subarray(0,22).toString()==='age-encryption.org/v1\n','原密文损坏，未导出回执。');receipts.push(r);
   }
   await beforeFinalCheck?.(attempt);if(JSON.stringify(await activeJobs(root))!==JSON.stringify(names)||!t.bytes.equals((await target(root)).bytes))changed=true;
   const statusAfter=await sourceStatus(root);if((source.raw?sha(source.raw):null)!==(statusAfter.raw?sha(statusAfter.raw):null))changed=true;
   for(const row of seen){const b=await delivery(root,row.name);if((b?sha(b):null)!==row.digest)changed=true;}
  }catch(e){if(e.code==='ENOENT')changed=true;else throw e;}
  if(changed){if(attempt===0)continue;throw Error('源回执正在变化，原副本保留。');}
  const receiptList={fixtureOnly:true,targetSha256:t.value.targetSha256,verifiedReceipts:receipts.sort((a,b)=>a.date.localeCompare(b.date)||a.archive.localeCompare(b.archive))},reply={fixtureOnly:true,format:SOURCE_FORMAT,targetSha256:t.value.targetSha256,sourceStatus:source.value,receiptList};check(Buffer.byteLength(JSON.stringify(reply))<=100000,'源回执导出超限。');return reply;
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{check(process.argv.length===4&&process.argv[2]==='--fictional'&&process.argv[3].startsWith('/'));await checkRecoveryRuntime(fileURLToPath(new URL('../../Runtime/core',import.meta.url)));process.stdout.write(JSON.stringify(await readSourceReceipts(process.argv[3]))+'\n');}catch{process.stderr.write('虚构源回执未导出；源资料未写入，不显示正文或提供方摘录。\n');process.exitCode=1;}}
