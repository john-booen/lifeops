import {open,mkdir,realpath,lstat,readFile,rename,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

/** Device-only plugin settings outside the synced vault. Never a business record. */
export function durableSharedClientStorage(userData,vault){
  const digest=createHash('sha256').update(vault).digest('hex');
  const base=resolve(userData),folder=join(base,'lifeops-shared-client'),path=join(folder,digest+'.json');
  let tail=Promise.resolve();
  const check=(value,message)=>{if(!value)throw Error(message);};
  async function folderReady(create){
    check(await realpath(base)===base,'本机设置目录路径需要核对');
    if(create)await mkdir(folder,{mode:0o700});
    const stat=await lstat(folder);check(stat.isDirectory()&&!stat.isSymbolicLink()&&await realpath(folder)===folder,'本机设置目录无效');
  }
  async function load(){
    try{
      await folderReady(false);
      const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{const stat=await handle.stat();check(stat.isFile()&&stat.size<=32768,'本机接入设置格式需要核对');return JSON.parse(await handle.readFile('utf8'));}finally{await handle.close();}
    }catch(error){if(error.code==='ENOENT')return null;throw Error('本机接入设置无法核对；原稿保留，请重新接入');}
  }
  async function save(value){
    const body=JSON.stringify(value);check(Buffer.byteLength(body)<=32768,'本机接入设置过大');
    const task=async()=>{
      try{await folderReady(true);}catch(error){if(error.code!=='EEXIST')throw error;await folderReady(false);}
      try{const stat=await lstat(path);check(stat.isFile()&&!stat.isSymbolicLink(),'本机接入设置不是普通文件');}catch(error){if(error.code!=='ENOENT')throw error;}
      const temporary=join(folder,'.setting-'+randomUUID());
      try{
        const file=await open(temporary,'wx',0o600);try{await file.writeFile(body);await file.sync();}finally{await file.close();}
        await rename(temporary,path);const dir=await open(folder,'r');try{await dir.sync();}finally{await dir.close();}
        check(JSON.stringify(await load())===body,'本机接入设置保存后读回不同');
      }finally{await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
    };
    const run=tail.then(task);tail=run.catch(()=>{});return run;
  }
  return {load,save};
}
