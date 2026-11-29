import {spawn} from 'node:child_process';
import {mkdir,open,realpath,lstat} from 'node:fs/promises';
import {join,resolve,isAbsolute} from 'node:path';
import {check,boundedFile,sha256,MAX_BYTES} from './age-process.mjs';

export const RCLONE_VERSION='v1.76.0';
export const REPLICA_REMOTE_MARKER='LIFEOPS_FICTIONAL_CIPHERTEXT_REPLICA_REMOTE_V1\n';
const safeKey=key=>/^(objects\/[a-f0-9]{64}\.age|commits\/[a-f0-9]{64}\.json)$/u.test(key??'');

async function run(tool,args,limit=65536){
  check(tool&&Object.keys(tool).length===3&&isAbsolute(tool.path??'')&&tool.version===RCLONE_VERSION&&/^[a-f0-9]{64}$/u.test(tool.sha256??''),'A pinned rclone executable is required');
  check(sha256(await boundedFile(tool.path))===tool.sha256,'rclone executable differs from its pinned digest');
  return new Promise((resolve,reject)=>{
    const child=spawn(tool.path,[...args,'--config','/dev/null','--retries','1','--low-level-retries','1','--log-level','ERROR'],{
      stdio:['ignore','pipe','pipe'],env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},
    });
    const chunks=[];let length=0,settled=false;
    const timer=setTimeout(()=>child.kill('SIGKILL'),30000);
    child.stdout.on('data',bytes=>{length+=bytes.length;if(length>limit)child.kill('SIGKILL');else chunks.push(bytes);});
    // Provider stderr is never returned or logged; it may contain paths or credentials.
    child.stderr.resume();
    child.once('error',()=>{settled=true;clearTimeout(timer);reject(Error('Ciphertext transport could not start'));});
    child.once('close',code=>{clearTimeout(timer);if(settled)return;
      if(length>limit||code===null)reject(Error('Ciphertext transport exceeded its limit'));
      else resolve({code,bytes:Buffer.concat(chunks)});
    });
  });
}

/** This adapter deliberately connects only two explicitly marked local fixture
 * directories. Drive credentials/configuration are never read during a lab run. */
export async function createFictionalRcloneReplica({root,tool,create=false}={}){
  check(arguments[0]&&Object.keys(arguments[0]).every(k=>['root','tool','create'].includes(k)),'Fictional replica accepts no private identity or cloud configuration');
  check(isAbsolute(root??'')&&resolve(root)===root,'An explicit absolute fictional replica directory is required');
  const version=await run(tool,['version']);
  check(version.code===0&&version.bytes.toString().split(/\r?\n/u)[0]==='rclone '+RCLONE_VERSION,'Unexpected rclone version');
  if(create){
    check(await realpath(join(root,'..'))===resolve(root,'..'),'Replica parent cannot be a symbolic link');
    await mkdir(root,{mode:0o700});
    const f=await open(join(root,'FICTIONAL_ONLY'),'wx',0o600);try{await f.writeFile(REPLICA_REMOTE_MARKER);await f.sync();}finally{await f.close();}
  }
  const validateRoot=async()=>{
    check(await realpath(root)===root&&(await boundedFile(join(root,'FICTIONAL_ONLY'),128)).toString()===REPLICA_REMOTE_MARKER,'Missing dedicated fictional ciphertext replica marker');
  };
  await validateRoot();
  const pathFor=async key=>{
    await validateRoot();check(safeKey(key),'Invalid ciphertext object key');
    const parent=join(root,key.split('/')[0]);
    try{const s=await lstat(parent);check(s.isDirectory()&&!s.isSymbolicLink()&&await realpath(parent)===parent,'Replica object parent cannot be a link');}
    catch(error){if(error.code!=='ENOENT')throw error;}
    const path=join(root,key);try{const s=await lstat(path);check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'Replica object cannot be a link or directory');}
    catch(error){if(error.code!=='ENOENT')throw error;}
    return path;
  };
  const get=async(key,limit=MAX_BYTES)=>{
    const path=await pathFor(key),stat=await run(tool,['lsjson',path,'--stat','--no-mimetype']);
    if(stat.code===3||stat.code===4)return null;
    check(stat.code===0,'Ciphertext replica could not be inspected');
    let metadata;try{metadata=JSON.parse(stat.bytes.toString());}catch{throw Error('Ciphertext replica metadata is invalid');}
    check(metadata.IsDir===false&&Number.isSafeInteger(metadata.Size)&&metadata.Size>0&&metadata.Size<=limit,'Ciphertext replica size is invalid');
    const result=await run(tool,['cat',path],limit);
    check(result.code===0&&result.bytes.length===metadata.Size,'Ciphertext replica was not read completely');return result.bytes;
  };
  return {
    kind:'rclone-local-fictional',targetSha256:sha256(root),root,
    get,
    async putImmutable(key,source,{sha256:expected,bytes}){
      check(Number.isSafeInteger(bytes)&&bytes>0&&bytes<=MAX_BYTES&&/^[a-f0-9]{64}$/u.test(expected),'Invalid ciphertext transfer expectation');
      const original=await boundedFile(source,bytes);check(original.length===bytes&&sha256(original)===expected,'Frozen ciphertext input has changed');
      const before=await get(key,bytes);
      if(before){check(sha256(before)===expected,'Existing replica object differs; it was not overwritten');return {replayed:true};}
      const target=await pathFor(key),copy=await run(tool,['copyto',source,target,'--immutable']);
      // A nonzero result may have happened after the actual copy. Never infer
      // absence from it; the next run reads the same immutable key first.
      check(copy.code===0,'Ciphertext transfer result is uncertain; original key retained');
      const after=await get(key,bytes);check(after&&sha256(after)===expected,'Ciphertext copy did not match its original digest');
      return {replayed:false};
    },
    async deleteImmutable(key,{sha256:expected,bytes}){
      check(hexDigest(expected)&&Number.isSafeInteger(bytes)&&bytes>0&&bytes<=MAX_BYTES,'Invalid replica retirement expectation');
      const current=await get(key,bytes);if(!current)return {alreadyAbsent:true};
      check(sha256(current)===expected,'Changed replica object cannot be retired');
      const result=await run(tool,['deletefile',await pathFor(key)]);
      check(result.code===0||result.code===3||result.code===4,'Ciphertext retirement is incomplete');
      check(await get(key,bytes)===null,'Retired replica object is still present');return {alreadyAbsent:false};
    },
  };
}
const hexDigest=value=>/^[a-f0-9]{64}$/u.test(value??'');
