import {mkdir,readdir,readFile,writeFile,realpath} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {fictionalServiceOrigin} from './service-endpoint.mjs';
import {LAB_MARKER} from './mirror.mjs';
const source=dirname(fileURLToPath(import.meta.url));
export async function prepareFictionalLab({folder,origin,client,deviceToken,dependencyRoot=resolve(source,'..')}){
  const url=fictionalServiceOrigin(origin);
  if(!['mac-a','mac-b'].includes(client))throw Error('只接受本机全虚构服务及 Mac 入口');
  if(deviceToken!==undefined&&(typeof deviceToken!=='string'||!/^[A-Za-z0-9_-]{43}$/u.test(deviceToken)))throw Error('设备接入设置格式无效');
  folder=resolve(folder);await mkdir(dirname(folder),{recursive:true,mode:0o700});folder=join(await realpath(dirname(folder)),folder.slice(dirname(folder).length+1));
  await mkdir(folder,{recursive:true,mode:0o700});if(await realpath(folder)!==folder)throw Error('虚构库不能是符号链接');
  if((await readdir(folder)).length)throw Error('仅可创建空的独立虚构库');
  await writeFile(join(folder,'FICTIONAL_LAB_ONLY'),LAB_MARKER,{flag:'wx',mode:0o600});
  const obsidian=join(folder,'.obsidian'),plugin=join(obsidian,'plugins/lifeops-shared-fictional-lab');await mkdir(plugin,{recursive:true,mode:0o700});
  for(const name of ['main.js','manifest.json','mirror.mjs','prepare-lab.mjs','service-endpoint.mjs','native-runtime.cjs','native-runtime-build.json'])await writeFile(join(plugin,name),await readFile(join(source,name)),{flag:'wx',mode:0o600});
  for(const name of ['file-client.mjs','file-backup.mjs','notes.mjs','recovery-proof.mjs','client-history.mjs'])await writeFile(join(plugin,name),await readFile(join(dependencyRoot,name)),{flag:'wx',mode:0o600});
  await writeFile(join(plugin,'data.json'),JSON.stringify({origin,client,...(url.protocol==='https:'?{requireHttps:true}:{}),...(deviceToken?{deviceToken}:{})},null,2)+'\n',{flag:'wx',mode:0o600});
  await writeFile(join(obsidian,'community-plugins.json'),JSON.stringify(['lifeops-shared-fictional-lab'])+'\n',{flag:'wx',mode:0o600});
  await writeFile(join(obsidian,'app.json'),JSON.stringify({alwaysUpdateLinks:false})+'\n',{flag:'wx',mode:0o600});
  await writeFile(join(folder,'开始使用.md'),'# LifeOps 三端全虚构实验\n\n通过命令面板打开“LifeOps 三端虚构实验”。手机入口使用同一共享服务。\n\n这里仅放虚构记录。共享笔记目录中的新增、正文修改、改名和删除按版本回传；离线待发持久保留，冲突从“笔记同步与待核对”查看双方原文和文件操作。原生和实体设备仍待验收。\n\n从“设备与接入”核对当前入口；管理入口可生成另一端的一次性接入码并逐台撤销。接入凭证只留在插件设置，不随共享笔记或服务业务备份导出。\n\n命令面板可备份本机工作副本与待发，或预览备份后恢复到新的独立虚构库。恢复不带登录，先核对恢复再继续上传；原有库保留。\n\n共享副本在 LifeOps虚构共享镜像，每代保留记录、逐篇笔记和冲突原话副本，CURRENT.json 标明最新完整版本。请在共享入口修改任务；镜像中的 Markdown 供离线阅读。\n',{flag:'wx',mode:0o600});
  return {fixtureOnly:true,folder,client,origin,plugin:'lifeops-shared-fictional-lab',nativeVerified:false};
}
async function main(){
  const args=process.argv.slice(2);if(args.shift()!=='--fictional')throw Error('必须明确指定 --fictional');
  const config={};for(let i=0;i<args.length;i+=2){if(args[i]==='--folder')config.folder=args[i+1];else if(args[i]==='--origin')config.origin=args[i+1];else if(args[i]==='--client')config.client=args[i+1];else throw Error('未知参数');}
  console.log(JSON.stringify(await prepareFictionalLab(config)));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)void main().catch(error=>{console.error(error.message);process.exitCode=1;});
