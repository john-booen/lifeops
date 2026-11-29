import {readFile,mkdir,readdir,lstat,realpath,rename,rm,open} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';import {randomUUID,createHash} from 'node:crypto';
import {CORE_FIXTURE_MARKER,openFictionalFileVault} from './file-vault.mjs';import {loadFictionalCore,openFictionalCoreHost} from './host.mjs';import {historyDigest} from '../history.mjs';
const FORMAT='lifeops-fictional-local-source-backup-v1',check=(v,m)=>{if(!v)throw Error(m);},sha=b=>createHash('sha256').update(b).digest('hex');
const safe=path=>typeof path==='string'&&path&&!path.startsWith('/')&&!path.includes('\\')&&!/[\p{Cc}\p{Cf}]/u.test(path)&&!path.split('/').some(p=>!p||p.startsWith('.'));
/** Local-only full source archive. Never pass this object to the cloud importer. */
export async function backupFictionalLocalSource(host){
 check(host?.fixtureOnly===true&&host.files?.fixtureOnly===true&&host.manifest.fixtureOnly===true,'仅备份明确的本地虚构宿主');const marker=join(host.files.root,'.lifeops-fictional-core'),stat=await lstat(marker);check(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&(await readFile(marker,'utf8'))===CORE_FIXTURE_MARKER,'本地完整备份缺少虚构标记');check(!await host.core.hasPendingFactOperation(host.store),'原事实尚未结算');
 const capture=async()=>(await host.files.snapshotFiles()).map(({path,bytes})=>({path,base64:bytes.toString('base64'),sha256:sha(bytes)})),files=await capture();check(historyDigest(await capture())===historyDigest(files)&&!await host.core.hasPendingFactOperation(host.store),'完整备份时来源仍在变化');
 const payload={format:FORMAT,fixtureOnly:true,localOnly:true,coreCommit:host.manifest.coreCommit,coreSha256:host.manifest.sha256,files};return{...payload,sha256:historyDigest(payload)};
}
export async function restoreFictionalLocalSource(destination,input,{bundleDirectory,desktopOnly=false}={}){
 check(typeof desktopOnly==='boolean','请明确本地桌面恢复模式');
 const backup=structuredClone(input),{sha256,...payload}=backup;check(backup.format===FORMAT&&backup.fixtureOnly===true&&backup.localOnly===true&&historyDigest(payload)===sha256,'本地完整备份无法核对');const {core,manifest}=await loadFictionalCore(bundleDirectory);check(backup.coreCommit===manifest.coreCommit&&backup.coreSha256===manifest.sha256,'本地恢复需要同版核心');
 check(Array.isArray(backup.files)&&backup.files.length<=10000&&new Set(backup.files.map(r=>r.path)).size===backup.files.length,'本地完整备份文件清单无效');let size=0;for(const r of backup.files){check(safe(r.path)&&typeof r.base64==='string','本地备份路径无效');const bytes=Buffer.from(r.base64,'base64');size+=bytes.length;check(size<=24_000_000&&bytes.toString('base64')===r.base64&&sha(bytes)===r.sha256,'本地备份字节校验失败');check(Buffer.from(bytes.toString('utf8')).equals(bytes),'本批本地恢复仅支持原核心文本文件');}
 destination=resolve(destination);check(await realpath(dirname(destination))===dirname(destination),'本地恢复父目录不能是链接');try{const s=await lstat(destination);check(s.isDirectory()&&!s.isSymbolicLink()&&(await readdir(destination)).length===0,'本地恢复只允许独立空目录');}catch(e){if(e.code!=='ENOENT')throw e;}
 const stage=join(dirname(destination),'.fictional-desktop-restore-'+randomUUID());let vault,host,published=false;
 try{vault=await openFictionalFileVault({folder:stage,core,create:true});const directories=new Set();for(const r of backup.files){let path='';for(const part of r.path.split('/').slice(0,-1)){path=path?path+'/'+part:part;directories.add(path);}}for(const path of [...directories].sort((a,b)=>a.split('/').length-b.split('/').length))await vault.app.vault.createFolder(path);for(const r of backup.files)await vault.app.vault.create(r.path,Buffer.from(r.base64,'base64').toString('utf8'));await vault.close();vault=null;
  const openHost=desktopOnly?(await import('./desktop-host.mjs')).openFictionalDesktopHost:openFictionalCoreHost;
  host=await openHost({folder:stage,bundleDirectory});const actual=await backupFictionalLocalSource(host);check(historyDigest(actual.files)===historyDigest(backup.files),'本地完整恢复读回不一致');await host.close();host=null;await rename(stage,destination);published=true;const parent=await open(dirname(destination),'r');try{await parent.sync();}finally{await parent.close();}return{fixtureOnly:true,localOnly:true,path:destination,files:backup.files.length,sha256:backup.sha256,verified:true};
 }finally{await host?.close();await vault?.close();if(!published)await rm(stage,{recursive:true,force:true});}
}
