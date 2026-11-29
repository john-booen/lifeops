import {mkdir,readdir,open,rename,realpath,lstat,unlink,rmdir} from 'node:fs/promises';
import {join,dirname,basename,resolve,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {check,boundedFile,sha256,MAX_BYTES,AGE_VERSION} from './age-process.mjs';
import {ENCRYPTED_FORMAT} from './seal.mjs';
import {ENCRYPTED_BACKUP_MARKER,encryptedRetentionPlan} from './retention.mjs';
import {claimCoreWriter} from '../core-runtime/writer-lock.mjs';

export const CIPHER_REPLICA_MARKER='LIFEOPS_FICTIONAL_CIPHERTEXT_REPLICA_V1\n';
export const fictionalReplicaKind=kind=>['rclone-local-fictional','google-drive-fictional','google-drive-external-fictional-data'].includes(kind);
export function replicaUsesExternalCloud(transport){const external=transport?.kind==='google-drive-external-fictional-data';check(fictionalReplicaKind(transport?.kind)&&(external?transport.realCloud===true:transport.realCloud!==true),'Replica cloud declaration must match its selected backend');return external;}
const FORMAT='lifeops-fictional-cipher-replica-v1',hex=v=>/^[a-f0-9]{64}$/u.test(v??'');
const dateValid=s=>/^\d{4}-\d{2}-\d{2}$/u.test(s??'')&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const header=Buffer.from('age-encryption.org/v1\n'),exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const encoded=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const calendarDate=value=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date(value));
async function durable(path,bytes){const f=await open(path,'wx',0o600);try{await f.writeFile(bytes);await f.sync();}finally{await f.close();}}
async function sync(path){const f=await open(path,'r');try{await f.sync();}finally{await f.close();}}
async function atomic(path,value){const temp=join(dirname(path),'.delivery-'+randomUUID());await durable(temp,encoded(value));await rename(temp,path);await sync(dirname(path));}
function manifestValid(m){
  check(exact(m,['format','fixtureOnly','createdAt','file','bytes','sha256','ageVersion','ageToolSha256','recipientSha256'])&&m.format===ENCRYPTED_FORMAT&&m.fixtureOnly===true&&m.file==='business-backup.age'&&typeof m.createdAt==='string'&&Number.isFinite(Date.parse(m.createdAt))&&m.ageVersion===AGE_VERSION&&hex(m.sha256)&&hex(m.ageToolSha256)&&hex(m.recipientSha256)&&Number.isSafeInteger(m.bytes)&&m.bytes>header.length&&m.bytes<=MAX_BYTES,'Invalid original encrypted backup manifest');return m;
}
function validateCipher(bytes,m){check(bytes.length===m.bytes&&sha256(bytes)===m.sha256&&bytes.subarray(0,header.length).equals(header),'Encrypted backup differs from its original manifest');}
const commitFor=(intent,manifest)=>({fixtureOnly:true,format:FORMAT,date:intent.date,archive:intent.archive,targetSha256:intent.targetSha256,archiveManifest:manifest});
const receiptFor=(job,at,realCloud=false)=>({fixtureOnly:true,format:FORMAT,date:job.intent.date,archive:job.intent.archive,targetSha256:job.intent.targetSha256,sha256:job.manifest.sha256,bytes:job.manifest.bytes,commitSha256:job.commitSha256,cipherKey:'objects/'+job.manifest.sha256+'.age',commitKey:'commits/'+job.commitSha256+'.json',verifiedAt:at,remoteCopyVerified:true,realCloud});
function receiptValid(r){check(exact(r,['fixtureOnly','format','date','archive','targetSha256','sha256','bytes','commitSha256','cipherKey','commitKey','verifiedAt','remoteCopyVerified','realCloud'])&&r.fixtureOnly===true&&r.format===FORMAT&&dateValid(r.date)&&new RegExp('^backup-'+r.date+'-[a-f0-9-]{36}$','u').test(r.archive)&&hex(r.targetSha256)&&hex(r.sha256)&&hex(r.commitSha256)&&Number.isSafeInteger(r.bytes)&&r.bytes>header.length&&r.bytes<=MAX_BYTES&&r.cipherKey==='objects/'+r.sha256+'.age'&&r.commitKey==='commits/'+r.commitSha256+'.json'&&Number.isFinite(Date.parse(r.verifiedAt))&&r.remoteCopyVerified===true&&typeof r.realCloud==='boolean','Invalid trusted ciphertext replica receipt');return r;}

/** Local durable outbox, separate from the age archive root. Pending copies are
 * not removed by the seven-day/four-week policy. No plaintext or private key is accepted. */
export async function openFictionalCipherReplica({root,transport,create=false,now=()=>new Date(),pollMs=60000,retryMs=15*60000,afterPublish}={}){
  check(arguments[0]&&Object.keys(arguments[0]).every(k=>['root','transport','create','now','pollMs','retryMs','afterPublish'].includes(k)),'Ciphertext outbox accepts no private identity or cloud credentials');
  check(isAbsolute(root??'')&&resolve(root)===root&&fictionalReplicaKind(transport?.kind)&&hex(transport.targetSha256)&&['get','putImmutable','deleteImmutable'].every(k=>typeof transport[k]==='function'),'Explicit fictional ciphertext replica and transport required');
  check(root!==transport.root&&!root.startsWith(transport.root+'/')&&!transport.root.startsWith(root+'/'),'Replica spool and destination must be separate directories');
  check(Number.isSafeInteger(pollMs)&&pollMs>=10&&pollMs<=60000&&Number.isSafeInteger(retryMs)&&retryMs>=1000,'Invalid replica schedule');
  const realCloud=replicaUsesExternalCloud(transport);
  if(create){check(await realpath(dirname(root))===dirname(root),'Replica spool parent cannot be a link');await mkdir(root,{mode:0o700});await durable(join(root,'FICTIONAL_ONLY'),Buffer.from(CIPHER_REPLICA_MARKER));await durable(join(root,'TARGET.json'),encoded({fixtureOnly:true,targetSha256:transport.targetSha256}));await sync(root);}
  const validateRoot=async()=>{check(await realpath(root)===root&&(await boundedFile(join(root,'FICTIONAL_ONLY'),128)).toString()===CIPHER_REPLICA_MARKER,'Missing fictional ciphertext outbox marker');const target=JSON.parse((await boundedFile(join(root,'TARGET.json'),1024)).toString());check(exact(target,['fixtureOnly','targetSha256'])&&target.fixtureOnly===true&&target.targetSha256===transport.targetSha256,'Replica destination changed; original outbox retained');};
  await validateRoot();let stopped=false,started=false,timer,inFlight,operationTail=Promise.resolve(),state={fixtureOnly:true,phase:'idle',realCloud};
  const clock=()=>{const n=new Date(now());check(Number.isFinite(+n),'Invalid replica clock');return n;};
  async function readJob(name,prefix=''){
    check(/^job-[a-f0-9]{64}$/u.test(name)&&['','.retired-'].includes(prefix),'Invalid ciphertext job name');const directory=join(root,prefix+name);check(await realpath(directory)===directory,'Ciphertext job cannot be a link');
    const intent=JSON.parse((await boundedFile(join(directory,'intent.json'),8192)).toString()),manifest=manifestValid(JSON.parse((await boundedFile(join(directory,'manifest.json'),8192)).toString()));
    check(exact(intent,['fixtureOnly','format','date','archive','targetSha256','sha256','bytes','archiveManifestSha256'])&&intent.fixtureOnly===true&&intent.format===FORMAT&&dateValid(intent.date)&&new RegExp('^backup-'+intent.date+'-[a-f0-9-]{36}$','u').test(intent.archive)&&intent.targetSha256===transport.targetSha256&&intent.sha256===manifest.sha256&&intent.bytes===manifest.bytes&&name==='job-'+intent.sha256&&hex(intent.archiveManifestSha256),'Invalid frozen ciphertext job');
    const rawManifest=await boundedFile(join(directory,'manifest.json'),8192);check(sha256(rawManifest)===intent.archiveManifestSha256,'Frozen backup manifest changed');validateCipher(await boundedFile(join(directory,'business-backup.age')),manifest);
    const commit=await boundedFile(join(directory,'commit.json'),16384);check(commit.equals(encoded(commitFor(intent,manifest))),'Ciphertext publication differs from its original intent');
    let delivery=null;try{delivery=JSON.parse((await boundedFile(join(directory,'delivery.json'),16384)).toString());check(delivery.fixtureOnly===true&&['retry-wait','verified'].includes(delivery.phase)&&Number.isSafeInteger(delivery.attempts)&&delivery.attempts>=1&&Number.isFinite(Date.parse(delivery.at))&&delivery.job===name,'Invalid ciphertext delivery state');if(delivery.phase==='verified'){const receipt=receiptValid(delivery.receipt);check(JSON.stringify(receipt)===JSON.stringify(receiptFor({intent,manifest,commitSha256:sha256(commit)},delivery.at,realCloud)),'Replica receipt differs from frozen input');}else check(Number.isFinite(Date.parse(delivery.nextAttemptAt)),'Invalid replica retry time');}catch(error){if(error.code!=='ENOENT')throw error;}
    for(const file of await readdir(directory))check(['intent.json','manifest.json','business-backup.age','commit.json','delivery.json'].includes(file)||/^\.delivery-[a-f0-9-]{36}$/u.test(file),'Unknown ciphertext job content; nothing pruned');
    return {name,directory,intent,manifest,commitSha256:sha256(commit),delivery};
  }
  async function catalog(){
    const jobs=[],incomplete=[],retired=[];let bytes=0;
    for(const name of await readdir(root)){
      if(['FICTIONAL_ONLY','TARGET.json','LAST_RESULT.json','.core-writer.sqlite','.core-writer.sqlite-journal','.core-writer.lock'].includes(name))continue;
      if(/^\.delivery-[a-f0-9-]{36}$/u.test(name)){const stat=await lstat(join(root,name));check(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size<=16384,'Invalid temporary replica status');continue;}
      check(/^job-[a-f0-9]{64}$/u.test(name)||/^\.retired-job-[a-f0-9]{64}$/u.test(name)||/^\.stage-[a-f0-9-]{36}$/u.test(name),'Unknown file in ciphertext outbox; nothing pruned');
      const path=join(root,name);check(await realpath(path)===path&&(await lstat(path)).isDirectory(),'Ciphertext outbox entry cannot be a link');
      if(name.startsWith('job-'))jobs.push(await readJob(name));else if(name.startsWith('.retired-'))retired.push(name);else incomplete.push(name);
      for(const file of await readdir(path)){const s=await lstat(join(path,file));check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'Ciphertext spool contains an unsafe file');bytes+=s.size;}
    }
    return {jobs,incomplete,retired,bytes};
  }
  async function pruneDelivered(jobs){
    const completed=jobs.filter(j=>j.delivery?.phase==='verified'),policy=encryptedRetentionPlan(completed.map(j=>({name:j.name,date:j.intent.date})));
    const retired=(await catalog()).retired;
    for(const name of policy.obsolete){const job=await readJob(name);check(job.delivery?.phase==='verified','Unverified replica cannot be pruned');const target='.retired-'+name;await rename(job.directory,join(root,target));await sync(root);retired.push(target);}
    for(const name of retired){
      try{
      const path=join(root,name),files=await readdir(path);if(!files.length){await rmdir(path);continue;}
      const flag=join(path,'REMOTE_REMOVED.json');let removed=false;
      try{const proof=JSON.parse((await boundedFile(flag,1024)).toString());check(exact(proof,['fixtureOnly','job','targetSha256','remoteRemovalComplete'])&&proof.fixtureOnly===true&&proof.job===name.slice(9)&&proof.targetSha256===transport.targetSha256&&proof.remoteRemovalComplete===true,'Invalid replica retirement proof');removed=true;}catch(error){if(error.code!=='ENOENT')throw error;}
      if(!removed){const job=await readJob(name.slice(9),'.retired-'),receipt=job.delivery?.receipt;receiptValid(receipt);await transport.deleteImmutable(receipt.commitKey,{sha256:receipt.commitSha256,bytes:(await boundedFile(join(path,'commit.json'),16384)).length});await transport.deleteImmutable(receipt.cipherKey,{sha256:receipt.sha256,bytes:receipt.bytes});await atomic(flag,{fixtureOnly:true,job:job.name,targetSha256:transport.targetSha256,remoteRemovalComplete:true});}
      for(const file of await readdir(path)){if(file==='REMOTE_REMOVED.json')continue;check(['intent.json','manifest.json','business-backup.age','commit.json','delivery.json'].includes(file)||/^\.delivery-[a-f0-9-]{36}$/u.test(file),'Unknown retired ciphertext job content');const s=await lstat(join(path,file));check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'Retired ciphertext file cannot be a link');await unlink(join(path,file));}
      await unlink(flag);await rmdir(path);
      }catch{ /* Preserve this retired original; newer independent copies may proceed. */ }
    }await sync(root);
  }
  function locked(action){const run=operationTail.then(async()=>{await validateRoot();const release=await claimCoreWriter(root);try{return await action();}finally{await release();}});operationTail=run.catch(()=>{});return run;}
  const api={
    root,transport,
    status:()=>structuredClone(state),
    async exportReceipts(){return locked(async()=>({fixtureOnly:true,targetSha256:transport.targetSha256,verifiedReceipts:(await catalog()).jobs.filter(j=>j.delivery?.phase==='verified').sort((a,b)=>a.intent.date.localeCompare(b.intent.date)||a.name.localeCompare(b.name)).map(j=>structuredClone(j.delivery.receipt))}));},
    async stageArchive(archiveDirectory){
      check(!stopped,'Ciphertext replica is stopped');archiveDirectory=resolve(archiveDirectory);
      const sourceRoot=dirname(archiveDirectory),archive=basename(archiveDirectory),match=/^backup-(\d{4}-\d{2}-\d{2})-[a-f0-9-]{36}$/u.exec(archive);
      check(match&&dateValid(match[1])&&await realpath(archiveDirectory)===archiveDirectory&&(await boundedFile(join(sourceRoot,'FICTIONAL_ONLY'),128)).toString()===ENCRYPTED_BACKUP_MARKER,'Only a marked original encrypted daily archive can be staged');
      check(sourceRoot!==root&&!root.startsWith(sourceRoot+'/')&&!sourceRoot.startsWith(root+'/'),'Encrypted archive and replica spool must be separate');
      const manifestRaw=await boundedFile(join(archiveDirectory,'manifest.json'),8192),manifest=manifestValid(JSON.parse(manifestRaw.toString())),ciphertext=await boundedFile(join(archiveDirectory,'business-backup.age'));validateCipher(ciphertext,manifest);
      const intent={fixtureOnly:true,format:FORMAT,date:match[1],archive,targetSha256:transport.targetSha256,sha256:manifest.sha256,bytes:manifest.bytes,archiveManifestSha256:sha256(manifestRaw)},name='job-'+manifest.sha256;
      const result=await locked(async()=>{
        let rows=await catalog();const existing=rows.jobs.find(j=>j.name===name);
        if(existing){check(JSON.stringify(existing.intent)===JSON.stringify(intent),'Same ciphertext has a different original intent');return {fixtureOnly:true,staged:true,replayed:true,job:name,verified:existing.delivery?.phase==='verified'};}
        await pruneDelivered(rows.jobs);rows=await catalog();check(rows.jobs.length+rows.incomplete.length<200&&rows.bytes+ciphertext.length+32768<=MAX_BYTES*12,'Ciphertext outbox is full; preserve local originals and retry after delivery');
        const temp=join(root,'.stage-'+randomUUID());await mkdir(temp,{mode:0o700});await durable(join(temp,'business-backup.age'),ciphertext);await durable(join(temp,'manifest.json'),manifestRaw);await durable(join(temp,'intent.json'),encoded(intent));await durable(join(temp,'commit.json'),encoded(commitFor(intent,manifest)));await sync(temp);await rename(temp,join(root,name));await sync(root);
        state={fixtureOnly:true,phase:'pending',realCloud};await atomic(join(root,'LAST_RESULT.json'),state);return {fixtureOnly:true,staged:true,replayed:false,job:name,verified:false};
      });
      if(started&&!stopped&&!result.verified)void api.flush().catch(()=>{});
      return result;
    },
    flush(){
      if(stopped)return Promise.resolve(api.status());if(inFlight)return inFlight;
      inFlight=locked(async()=>{
        const at=clock(),rows=await catalog();let pending=0,verified=0,retryWaiting=0,lastReceipt;
        for(const job of rows.jobs.sort((a,b)=>a.intent.date.localeCompare(b.intent.date))){
          if(stopped)break;
          if(job.delivery)check(Date.parse(job.delivery.at)<=+at,'Replica clock precedes an existing attempt');
          if(job.delivery?.phase==='verified'&&calendarDate(job.delivery.at)===calendarDate(at)){verified++;lastReceipt=job.delivery.receipt;continue;}
          pending++;if(job.delivery?.phase==='retry-wait'&&Date.parse(job.delivery.nextAttemptAt)>+at){retryWaiting++;continue;}
          const attempts=(job.delivery?.attempts??0)+1;
          try{
            const receipt=receiptFor(job,at.toISOString(),realCloud);
            await transport.putImmutable(receipt.cipherKey,join(job.directory,'business-backup.age'),{sha256:receipt.sha256,bytes:receipt.bytes});
            await transport.putImmutable(receipt.commitKey,join(job.directory,'commit.json'),{sha256:receipt.commitSha256,bytes:(await boundedFile(join(job.directory,'commit.json'),16384)).length});
            const [remoteCipher,remoteCommit]=await Promise.all([transport.get(receipt.cipherKey,receipt.bytes),transport.get(receipt.commitKey,16384)]);
            check(remoteCipher&&sha256(remoteCipher)===receipt.sha256&&remoteCommit&&sha256(remoteCommit)===receipt.commitSha256,'Published ciphertext receipt did not verify');
            await afterPublish?.(receipt);
            await atomic(join(job.directory,'delivery.json'),{fixtureOnly:true,job:job.name,phase:'verified',attempts,at:at.toISOString(),receipt});pending--;verified++;lastReceipt=receipt;
          }catch{
            await atomic(join(job.directory,'delivery.json'),{fixtureOnly:true,job:job.name,phase:'retry-wait',attempts,at:at.toISOString(),nextAttemptAt:new Date(+at+retryMs).toISOString(),reason:'密文副本尚未核对，原密文与请求保留'});retryWaiting++;
          }
        }
        await pruneDelivered((await catalog()).jobs);
        const remaining=await catalog(),confirmed=remaining.jobs.filter(j=>j.delivery?.phase==='verified');pending=remaining.jobs.length-confirmed.length;verified=confirmed.length;lastReceipt=confirmed.sort((a,b)=>a.intent.date.localeCompare(b.intent.date)).at(-1)?.delivery.receipt;retryWaiting=remaining.jobs.filter(j=>j.delivery?.phase==='retry-wait'&&Date.parse(j.delivery.nextAttemptAt)>+at).length;
        const cleanupPending=remaining.retired.length;
        state={fixtureOnly:true,phase:pending?'pending':cleanupPending?'cleanup-pending':verified?'verified':'idle',pending,verified,retryWaiting,cleanupPending,retainedIncomplete:remaining.incomplete.length,realCloud,...(lastReceipt?{lastReceipt}:{}),...(cleanupPending?{reason:'旧密文副本清理待核对，原件及新副本均保留'}:{})};await atomic(join(root,'LAST_RESULT.json'),state);return api.status();
      }).catch(async error=>{state={fixtureOnly:true,phase:'needs-attention',realCloud,reason:'密文副本尚未核对，原件保留'};try{await atomic(join(root,'LAST_RESULT.json'),state);}catch{}throw error;}).finally(()=>{inFlight=null;});return inFlight;
    },
    start(){check(!stopped,'Ciphertext replica is stopped');started=true;if(!timer){const cycle=async()=>{try{await api.flush();}catch{state={fixtureOnly:true,phase:'needs-attention',realCloud,reason:'密文副本尚未核对，原件保留'};}if(!stopped)timer=setTimeout(cycle,pollMs);};timer=setTimeout(cycle,0);}return api;},
    async close(){stopped=true;clearTimeout(timer);await inFlight?.catch(()=>{});await operationTail;},
  };
  return api;
}

/** The expected receipt must come from the trusted source, not from the replica
 * itself. A remote-only success claim cannot select or authenticate a backup. */
export async function readFictionalReplicaManifest(receipt,transport){
  receiptValid(receipt);check(fictionalReplicaKind(transport?.kind)&&transport.targetSha256===receipt.targetSha256&&receipt.realCloud===replicaUsesExternalCloud(transport),'Replica does not match the trusted source receipt');
  const commit=await transport.get(receipt.commitKey,16384);check(commit&&sha256(commit)===receipt.commitSha256,'Replica manifest differs from the trusted source receipt');
  const document=JSON.parse(commit.toString()),manifest=manifestValid(document.archiveManifest);
  check(exact(document,['fixtureOnly','format','date','archive','targetSha256','archiveManifest'])&&document.fixtureOnly===true&&document.format===FORMAT&&document.date===receipt.date&&document.archive===receipt.archive&&document.targetSha256===receipt.targetSha256&&manifest.sha256===receipt.sha256&&manifest.bytes===receipt.bytes,'Replica manifest has a different original backup identity');
  return manifest;
}
export async function retrieveFictionalCipherReplica({receipt,transport,destination}={}){
  check(arguments[0]&&Object.keys(arguments[0]).every(k=>['receipt','transport','destination'].includes(k)),'Ciphertext retrieval accepts no private identity');
  check(isAbsolute(destination??'')&&resolve(destination)===destination&&await realpath(dirname(destination))===dirname(destination),'An explicit new retrieval directory is required');
  const manifest=await readFictionalReplicaManifest(receipt,transport);
  const bytes=await transport.get(receipt.cipherKey,receipt.bytes);check(bytes,'Expected replica ciphertext is missing');validateCipher(bytes,manifest);
  await mkdir(destination,{mode:0o700}); // Existing destinations, including empty ones, are never overwritten.
  await durable(join(destination,'business-backup.age'),bytes);await durable(join(destination,'manifest.json'),encoded(manifest));await sync(destination);await sync(dirname(destination));
  return {...receipt,independentlyRetrieved:true,plaintextWritten:false,privateIdentityProvided:false,destination};
}
export {receiptValid as validateFictionalReplicaReceipt};
