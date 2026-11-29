import {mkdir,readFile,writeFile,readdir,rm,realpath,lstat,open,constants} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const names=['main.js','manifest.json','styles.css','LICENSE','RESOURCE-MANIFEST.json','SHA256SUMS.txt'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const marker='LIFEOPS_FICTIONAL_OBSIDIAN_LAB_V1\n';
const check=(value,message)=>{if(!value)throw Error(message);};
async function regular(path){
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{const before=await handle.stat();check(before.isFile()&&before.size<=64*1024*1024,'插件包包含无效文件');const bytes=await handle.readFile();const after=await handle.stat();check(before.size===after.size&&before.mtimeMs===after.mtimeMs&&before.ctimeMs===after.ctimeMs,'读取期间插件包发生变化');return bytes;}finally{await handle.close();}
}

/** Read the fixed complete package once; settings and arbitrary neighboring files are never read. */
export async function readSharedClientPackage(packageDirectory){
  const source=await realpath(resolve(packageDirectory)),files=new Map();
  for(const name of names)files.set(name,await regular(join(source,name)));
  const manifest=JSON.parse(files.get('manifest.json').toString('utf8'));
  check(manifest.id==='lifeops-assistant'&&manifest.isDesktopOnly===true,'需要现有LifeOps插件包');
  const main=files.get('main.js');
  check(main.includes(Buffer.from('lifeops.shared.client.local.v1'))&&main.includes(Buffer.from('.lifeops-shared-client-mode-v1')),'插件包没有共享启动保护');
  const checks=new Map();
  for(const line of files.get('SHA256SUMS.txt').toString('utf8').trim().split('\n')){const match=/^([a-f0-9]{64})  ([A-Za-z0-9.-]+)$/u.exec(line);check(match&&names.includes(match[2])&&match[2]!=='SHA256SUMS.txt'&&!checks.has(match[2]),'插件校验清单无效');checks.set(match[2],match[1]);}
  check(checks.size===names.length-1,'插件包文件校验缺失');
  for(const [name,hash]of checks)check(sha(files.get(name))===hash,'插件包文件与校验不符');
  const packageSha256=sha(JSON.stringify([...files].map(([name,bytes])=>[name,sha(bytes)])));
  return {files,version:manifest.version,mainSha256:sha(main),packageSha256};
}

export async function requireNewRestoreDestination(destination){
  const target=resolve(destination);
  check(await realpath(dirname(target))===dirname(target),'目标父目录不能是符号链接');
  try{await lstat(target);throw Error('请选择不存在的新独立虚构库，已有目录保持原样');}catch(error){if(error.code!=='ENOENT')throw error;}
  return target;
}

/** The backup transaction owns this still-empty unpublished staging directory. */
export async function prepareSharedClientStage({stage,packageSnapshot,client,requireHttps=false}){
  check(['mac-a','mac-b'].includes(client),'虚构入口无效');
  stage=resolve(stage);check(await realpath(stage)===stage&&(await readdir(stage)).length===0,'只准备空的独立虚构目录');
  const plugin=join(stage,'.obsidian/plugins/lifeops-assistant');await mkdir(plugin,{recursive:true,mode:0o700});
  await writeFile(join(stage,'FICTIONAL_LAB_ONLY'),marker,{flag:'wx',mode:0o600});
  await writeFile(join(stage,'.lifeops-shared-client-mode-v1'),JSON.stringify({format:1,fixtureOnly:true,client,instanceId:randomUUID(),...(requireHttps?{requireHttps:true}:{})})+'\n',{flag:'wx',mode:0o600});
  for(const [name,bytes]of packageSnapshot.files)await writeFile(join(plugin,name),bytes,{flag:'wx',mode:0o600});
  await writeFile(join(stage,'.obsidian/community-plugins.json'),JSON.stringify(['lifeops-assistant'])+'\n',{flag:'wx',mode:0o600});
  await writeFile(join(stage,'打开说明.md'),'# LifeOps 共享模式样机\n\n这里只放全虚构资料。打开 LifeOps，填入独立虚构服务地址，再输入本端一次性接入码。设备凭证留在本机，不继承旧库登录。\n\n聊天、任务、确认和撤销交给同一服务。本机模型、建库、索引与主动提醒关闭；普通本机日记不触发共享笔记队列。\n\n共享笔记/可编辑。任务等导出由LifeOps虚构共享镜像/CURRENT.json指向当前完整版本。恢复稿先从“笔记同步与待核对”核对历史，确认后才继续发送原请求；原库不覆盖。\n',{flag:'wx',mode:0o600});
  return {fixtureOnly:true,client,mainSha256:packageSnapshot.mainSha256};
}

export async function prepareSharedClientFixture({destination,packageDirectory,client}){
  check(['mac-a','mac-b'].includes(client),'Choose fictional mac-a or mac-b');
  const snapshot=await readSharedClientPackage(packageDirectory),target=await requireNewRestoreDestination(destination);
  await mkdir(target,{mode:0o700});
  try{await prepareSharedClientStage({stage:target,packageSnapshot:snapshot,client});return {fixtureOnly:true,path:target,client,pluginVersion:snapshot.version,mainSha256:snapshot.mainSha256};}
  catch(error){await rm(target,{recursive:true,force:true});throw error;}
}
