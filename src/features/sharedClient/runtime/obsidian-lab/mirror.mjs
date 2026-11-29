import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,readdir,realpath,open,rename,lstat,rm} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';

export const LAB_MARKER='LIFEOPS_FICTIONAL_OBSIDIAN_LAB_V1\n';
const MIRROR_MARKER='LIFEOPS_GENERATED_FICTIONAL_MIRROR_V1\n';
const baseNames=['State.json','Tasks.md','Captures.md','Conversations.md'];
const digest=body=>createHash('sha256').update(body).digest('hex');
function check(value,message){if(!value)throw Error(message);}
async function writeDurable(path,body){const handle=await open(path,'wx',0o600);try{await handle.writeFile(body);await handle.sync();}finally{await handle.close();}}
async function syncDir(path){const handle=await open(path,'r');try{await handle.sync();}finally{await handle.close();}}

// Keep current and previous generated versions. Unknown, edited or symlinked files
// are never removed. A per-generation manifest identifies only this writer's bytes.
async function pruneOwnedGenerations(folder,keep){
  const retained=[];
  for(const item of await readdir(folder,{withFileTypes:true})){
    if(!/^version-\d+-[a-f0-9-]{36}$/u.test(item.name)||keep.has(item.name))continue;
    const path=join(folder,item.name);
    try{
      check(item.isDirectory()&&!item.isSymbolicLink()&&await realpath(path)===path,'unowned');
      const markerPath=join(path,'GENERATION.json'),stat=await lstat(markerPath);
      check(stat.isFile()&&!stat.isSymbolicLink(),'unowned');
      const manifest=JSON.parse(await readFile(markerPath,'utf8'));
      check(manifest.fixtureOnly===true&&manifest.generation===item.name&&manifest.format===1&&manifest.files&&typeof manifest.files==='object'&&!Array.isArray(manifest.files),'unowned');
      const allowedDirectories=new Set();
      for(const name of Object.keys(manifest.files)){const parts=name.split('/');for(let n=1;n<parts.length;n++)allowedDirectories.add(parts.slice(0,n).join('/'));}
      const actual=[];
      const visit=async(directory,prefix='')=>{for(const entry of await readdir(directory,{withFileTypes:true})){
        check(!entry.isSymbolicLink(),'unowned');
        if(entry.isDirectory()){check(allowedDirectories.has(prefix+entry.name),'unowned');await visit(join(directory,entry.name),prefix+entry.name+'/');}
        else{check(entry.isFile(),'unowned');actual.push(prefix+entry.name);}
      }};
      await visit(path);
      const names=Object.keys(manifest.files);
      check(actual.length===names.length+1&&actual.includes('GENERATION.json')&&names.every(name=>actual.includes(name)),'unowned');
      for(const name of names)check(/^[a-f0-9]{64}$/u.test(manifest.files[name])&&digest(await readFile(join(path,name)))===manifest.files[name],'edited');
      await rm(path,{recursive:true});
    }catch{retained.push(item.name);}
  }
  return retained;
}

export async function verifyLabVault(vault){
  vault=resolve(vault);
  check(await realpath(vault)===vault,'只允许直接打开独立虚构库，不能使用符号链接');
  check(await readFile(join(vault,'FICTIONAL_LAB_ONLY'),'utf8')===LAB_MARKER,'库没有全虚构实验标记，拒绝启用');
  return vault;
}

/** Mirror a single coherent export. The pointer changes only after every original is durable. */
export async function saveFictionalMirror(vault,bundle){
  vault=await verifyLabVault(vault);
  check(bundle?.fixtureOnly===true&&Number.isSafeInteger(bundle.revision)&&bundle.revision>=0,'导出不属于虚构服务');
  check(bundle.files&&baseNames.every(n=>typeof bundle.files[n]==='string'),'导出文件不完整');
  const state=JSON.parse(bundle.files['State.json']);
  check(state.fixtureOnly===true&&state.revision===bundle.revision&&state.operations===undefined,'导出版本不一致');
  check(Array.isArray(state.notes??[])&&Array.isArray(state.noteConflicts??[]),'导出笔记清单无效');
  const names=[...baseNames];if(state.morningProtocolVersion===1){check(typeof bundle.files['MorningBriefings.md']==='string','导出缺少共享晨报');names.push('MorningBriefings.md');}
  for(const note of state.notes??[]){
    const path=note.path,parts=typeof path==='string'?path.split('/'):[];
    check(parts.length>0&&parts.length<=8&&parts.every(p=>p&&p!=='.'&&p!=='..'&&!p.startsWith('.')&&!/[\\:\u0000-\u001f]/u.test(p))&&/\.md$/iu.test(path),'导出笔记路径无效');
    if(note.deletedAt)check(/^note-[a-zA-Z0-9-]{1,100}$/u.test(note.id),'已删除笔记编号无效');
    const name=note.deletedAt?'DeletedNotes/'+note.id+'.md':'Notes/'+path;check(typeof note.content==='string'&&bundle.files[name]===note.content&&digest(note.content)===note.sha256,'笔记原文与清单不一致');names.push(name);
  }
  for(const conflict of state.noteConflicts??[]){
    check(/^note-conflict-[a-zA-Z0-9-]{1,80}$/u.test(conflict.id),'冲突文件编号无效');
    const name='NoteConflicts/'+conflict.id+'.md';check(typeof conflict.content==='string'&&bundle.files[name]===conflict.content,'冲突原话与清单不一致');names.push(name);
  }
  check(new Set(names.map(name=>name.normalize('NFC').toLowerCase())).size===names.length,'导出路径发生大小写或Unicode冲突');
  check(Object.keys(bundle.files).length===names.length&&names.every(n=>typeof bundle.files[n]==='string'),'导出文件不完整');
  for(const name of names)check(bundle.sha256?.[name]===digest(bundle.files[name]),'导出校验失败：'+name);
  const folder=join(vault,'LifeOps虚构共享镜像');
  await mkdir(folder,{recursive:true,mode:0o700});check(await realpath(folder)===folder,'镜像目录不能是符号链接');
  const entries=await readdir(folder);
  if(!entries.includes('GENERATED_ONLY')){check(entries.length===0,'镜像目录已有其他资料');await writeDurable(join(folder,'GENERATED_ONLY'),MIRROR_MARKER);}
  check(await readFile(join(folder,'GENERATED_ONLY'),'utf8')===MIRROR_MARKER,'镜像标记无效');
  const fingerprint=digest(JSON.stringify(names.map(n=>[n,bundle.sha256[n]])));
  let prior;
  try{prior=JSON.parse(await readFile(join(folder,'CURRENT.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(prior){
    check(Number.isSafeInteger(prior.revision)&&prior.fixtureOnly===true,'镜像版本指针无效');
    if(prior.revision>bundle.revision)return {revision:prior.revision,ignoredOlder:true};
    if(prior.revision===bundle.revision){check(prior.fingerprint===fingerprint,'同一版本的导出内容不同');return {...prior,replayed:true};}
  }
  const generation='version-'+bundle.revision+'-'+randomUUID(),directory=join(folder,generation);
  await mkdir(directory,{mode:0o700});const directories=new Set([directory]);
  for(const name of names){
    const target=join(directory,name);await mkdir(dirname(target),{recursive:true,mode:0o700});await writeDurable(target,bundle.files[name]);
    for(let parent=dirname(target);parent.startsWith(directory);parent=dirname(parent)){directories.add(parent);if(parent===directory)break;}
  }
  await writeDurable(join(directory,'GENERATION.json'),JSON.stringify({format:1,fixtureOnly:true,generation,files:Object.fromEntries(names.map(name=>[name,bundle.sha256[name]]))})+'\n');
  for(const path of [...directories].sort((a,b)=>b.length-a.length))await syncDir(path);
  const pointer={fixtureOnly:true,revision:bundle.revision,generation,fingerprint,files:names};
  const temporary=join(folder,'.CURRENT-'+randomUUID());await writeDurable(temporary,JSON.stringify(pointer,null,2)+'\n');
  await rename(temporary,join(folder,'CURRENT.json'));await syncDir(folder);
  const retained=await pruneOwnedGenerations(folder,new Set([generation,...(prior?[prior.generation]:[])]));
  return {...pointer,replayed:false,...(retained.length?{retainedUnrecognizedGenerations:retained}:{} )};
}
