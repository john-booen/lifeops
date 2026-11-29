import {readFile,lstat,realpath} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {writeCoreFictionalBackup,restoreCoreFictionalBackup} from './core-runtime/backup.mjs';
import {loadFictionalCore} from './core-runtime/host.mjs';
import {LAB_MARKER} from './obsidian-lab/mirror.mjs';
const args=process.argv.slice(2),mode=args.shift();
if(!['create','restore'].includes(mode)||args.shift()!=='--fictional')throw Error('使用 create/restore --fictional，并明确指定来源和目标');
const options={};for(let i=0;i<args.length;i+=2){if(!['--origin','--output','--backup','--folder','--settings','--core-bundle','--local-http-provider','--model-settings'].includes(args[i])||!args[i+1]||Object.hasOwn(options,args[i].slice(2)))throw Error('备份参数无效或重复');options[args[i].slice(2)]=args[i+1];}
if(typeof options['core-bundle']!=='string'||!options['core-bundle'].trim())throw Error('备份与恢复必须明确提供 --core-bundle，不使用旧JSON任务模式');
const required=mode==='create'?['origin','output','core-bundle']:['backup','folder','core-bundle'],allowed=mode==='create'?[...required,'settings']:[...required,'local-http-provider','model-settings'];if(!Object.keys(options).every(key=>allowed.includes(key))||!required.every(key=>typeof options[key]==='string'&&options[key]))throw Error('请同时指定'+required.join('及')+'，不要混用创建与恢复参数');
if(options['model-settings']&&options['local-http-provider'])throw Error('Only one explicit model transport may be selected');
const bundleDirectory=resolve(options['core-bundle']);
async function regular(path){const stat=await lstat(path);if(!stat.isFile()||stat.isSymbolicLink()||await realpath(path)!==path)throw Error('只可读取独立虚构库中的原生插件设置');return readFile(path,'utf8');}
if(mode==='create'){
  const origin=new URL(options.origin);if(origin.origin!==options.origin||origin.protocol!=='http:'||origin.hostname!=='127.0.0.1')throw Error('只从本机回环虚构服务创建备份');
  await loadFictionalCore(bundleDirectory);
  const headers={};if(options.settings){
    const path=resolve(options.settings),vault=dirname(dirname(dirname(dirname(path))));
    if(path!==join(vault,'.obsidian/plugins/lifeops-shared-fictional-lab/data.json')||await regular(join(vault,'FICTIONAL_LAB_ONLY'))!==LAB_MARKER)throw Error('只接受明确标记的独立虚构库插件设置');
    let settings;try{settings=JSON.parse(await regular(path));}catch{throw Error('虚构插件设置读取失败');}
    if(settings.origin!==origin.origin||!['mac-a','mac-b'].includes(settings.client)||typeof settings.deviceToken!=='string'||!/^[A-Za-z0-9_-]{43}$/u.test(settings.deviceToken))throw Error('虚构接入设置与来源地址不符，或尚未接入');
    headers.Authorization='Bearer '+settings.deviceToken;headers['X-LifeOps-Client']=settings.client;
  }
  const response=await fetch(origin.origin+'/api/backup',{headers,redirect:'error',signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error(response.status===401?'虚构备份读取失败：请通过 --settings 指定已接入的虚构原生库插件设置':'虚构备份读取失败');
  console.log(JSON.stringify(await writeCoreFictionalBackup(options.output,await response.json(),{bundleDirectory})));
}else{await loadFictionalCore(bundleDirectory);const serverProvider=options['model-settings']?await(await import('./core-runtime/server-provider-settings.mjs')).loadFictionalServerModelSettings(options['model-settings']):undefined;console.log(JSON.stringify(await restoreCoreFictionalBackup(options.folder,JSON.parse(await readFile(options.backup,'utf8')),{bundleDirectory,...(serverProvider?{serverProvider}:{}),...(options['local-http-provider']?{localHttpProvider:{fixtureOnly:true,endpoint:options['local-http-provider']}}:{})})));}
