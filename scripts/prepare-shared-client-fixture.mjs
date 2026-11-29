import {mkdir,readFile,writeFile,rm,realpath,lstat} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

/** Prepare only a NEW fictional vault. Never install into a daily or existing vault. */
export async function prepareSharedClientFixture({destination,packageDirectory,client}){
  if(!['mac-a','mac-b'].includes(client))throw Error('Choose fictional mac-a or mac-b');
  const target=resolve(destination),source=await realpath(resolve(packageDirectory));
  const files=new Map();
  for(const name of ['main.js','manifest.json','styles.css']){const stat=await lstat(join(source,name));if(!stat.isFile()||stat.isSymbolicLink())throw Error('Package files must be regular files');files.set(name,await readFile(join(source,name)));}
  const manifest=JSON.parse(files.get('manifest.json').toString('utf8'));
  if(manifest.id!=='lifeops-assistant'||manifest.isDesktopOnly!==true)throw Error('Expected the existing LifeOps plugin package');
  const main=files.get('main.js');
  if(!main.includes(Buffer.from('lifeops.shared.client.local.v1'))||!main.includes(Buffer.from('.lifeops-shared-client-mode-v1')))throw Error('Package has no shared client startup gate');
  // Exclusive creation: an existing directory, even empty, is refused.
  await mkdir(target,{mode:0o700});
  try{
    if(await realpath(target)!==target)throw Error('Fictional vault must have a direct path');
    const plugin=join(target,'.obsidian/plugins/lifeops-assistant');await mkdir(plugin,{recursive:true,mode:0o700});
    await writeFile(join(target,'FICTIONAL_LAB_ONLY'),'LIFEOPS_FICTIONAL_OBSIDIAN_LAB_V1\n',{flag:'wx',mode:0o600});
    await writeFile(join(target,'.lifeops-shared-client-mode-v1'),JSON.stringify({format:1,fixtureOnly:true,client})+'\n',{flag:'wx',mode:0o600});
    for(const [name,bytes] of files)await writeFile(join(plugin,name),bytes,{flag:'wx',mode:0o600});
    await writeFile(join(target,'.obsidian/community-plugins.json'),JSON.stringify(['lifeops-assistant'])+'\n',{flag:'wx',mode:0o600});
    await writeFile(join(target,'打开说明.md'),'# LifeOps 共享模式样机\n\n这里只放全虚构资料。打开 LifeOps，填入独立虚构服务地址，再在共享界面输入该端的一次性接入码。两台 Mac 选择各自入口，接入设置留在本机。\n\n聊天、任务、确认和撤销交给同一服务。本机 LifeOps 模型、建库、索引、主动提醒保持关闭；断网原话保留，恢复连接后按原编号接续。\n\n可编辑目录：共享笔记。供查看的导出：LifeOps虚构共享镜像/CURRENT.json 指向的版本。未确认、撤销和未发队列请在共享入口核对。此样机尚未接入任何真实库或云账号。\n',{flag:'wx',mode:0o600});
    return{fixtureOnly:true,path:target,client,pluginVersion:manifest.version,mainSha256:createHash('sha256').update(main).digest('hex')};
  }catch(error){await rm(target,{recursive:true,force:true});throw error;}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2),options={};
  for(let n=0;n<args.length;n+=2){if(!['--destination','--package','--client'].includes(args[n])||!args[n+1])throw Error('Usage: --destination NEW_VAULT --package PLUGIN_PACKAGE --client mac-a|mac-b');options[args[n].slice(2)]=args[n+1];}
  if(!options.destination||!options.package||!options.client)throw Error('A new fictional destination, package and client are required');
  console.log(JSON.stringify(await prepareSharedClientFixture({destination:options.destination,packageDirectory:options.package,client:options.client})));
}
