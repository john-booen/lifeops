import {createHash} from 'node:crypto';
import {validReviewRange,validSourceDate} from '../source-reference-view.mjs';

const check=(value,message)=>{if(!value)throw Error(message);};
const sha=value=>createHash('sha256').update(value).digest('hex');
const safePath=value=>typeof value==='string'&&value.length>0&&!value.startsWith('/')&&!value.includes('\\')&&!/[\p{Cc}\p{Cf}]/u.test(value)&&!value.split('/').some(p=>!p||p==='.'||p==='..');
const missing=path=>Object.assign(Error('共享原文只读范围内没有此文件：'+path),{code:'ENOENT'});
export const sharedOriginalPath=(settings,row)=>settings.folders.dailyRoot+'/共享原文/'+row.sourceDate+'_'+row.noteId+'.md';

/** Ephemeral Markdown views only; the caller supplies its checked current grant selection. */
export function createSharedOriginalReadView({core,app,settings,context,assertCurrent=()=>{}}){
  check(context&&validReviewRange(context.range)&&Array.isArray(context.sources)&&context.sources.length<=12,'共享原文范围无效');
  check(Number.isSafeInteger(context.eligibleCount)&&context.eligibleCount>=context.sources.length&&context.omittedCount===context.eligibleCount-context.sources.length,'共享原文省略数量无效');
  const fixed=structuredClone(context),text=new Map(),virtual=new Map(),folders=new Map(),readPaths=new Set();let total=0;
  const folder=path=>{if(folders.has(path))return folders.get(path);const name=path.split('/').at(-1)||'',row=Object.assign(new core.TFolder(),{path,name,children:[]});folders.set(path,row);if(path){const parent=folder(path.includes('/')?path.slice(0,path.lastIndexOf('/')):'');row.parent=parent;parent.children.push(row);}return row;};
  folder('');
  const add=(path,stat)=>{const name=path.split('/').at(-1),dot=name.lastIndexOf('.'),row=Object.assign(new core.TFile(),{path,name,basename:dot>0?name.slice(0,dot):name,extension:dot>0?name.slice(dot+1):'',stat:{...stat}});const parent=folder(path.includes('/')?path.slice(0,path.lastIndexOf('/')):'');row.parent=parent;parent.children.push(row);return row;};
  const ids=new Set();
  for(const row of fixed.sources){
    check(row&&typeof row.noteId==='string'&&/^[A-Za-z0-9_-]{1,120}$/u.test(row.noteId)&&!ids.has(row.noteId)&&safePath(row.path),'共享原文身份或路径无效');ids.add(row.noteId);
    check(validSourceDate(row.sourceDate)&&row.sourceDate>=fixed.range.from&&row.sourceDate<=fixed.range.to&&Number.isSafeInteger(row.noteVersion)&&row.noteVersion>0&&Number.isSafeInteger(row.referenceVersion)&&row.referenceVersion>0&&typeof row.referenceOperationId==='string','共享原文日期或引用版本无效');
    check(typeof row.content==='string'&&row.sha256===sha(row.content),'共享原文校验失败');total+=Buffer.byteLength(row.content,'utf8');check(total<=24000,'共享原文只读视图超过本轮完整内容预算');
    const path=sharedOriginalPath(settings,row);check(safePath(path),'共享原文虚拟路径无效');
    const mtime=Date.parse(row.sourceDate+'T12:00:00+08:00')+row.noteVersion;
    virtual.set(path,add(path,{ctime:mtime,mtime,size:Buffer.byteLength(row.content,'utf8')}));text.set(path,row.content);row.virtualPath=path;
  }
  const current=()=>assertCurrent();
  const controlFile=path=>{current();if(typeof path!=='string'||path.endsWith('.md'))return null;const file=app.vault.getFileByPath(path);if(!file)return null;return addControl(file);};
  const controls=new Map();const addControl=file=>{let row=controls.get(file.path);if(!row){row=add(file.path,file.stat);controls.set(file.path,row);}return row;};
  const get=path=>{current();return virtual.get(path)??folders.get(path)??controlFile(path);};
  const read=async file=>{current();const path=typeof file==='string'?file:file.path;let content;if(text.has(path))content=text.get(path);else{const row=controlFile(path);if(!row)throw missing(path);content=await app.vault.read(app.vault.getFileByPath(path));}current();if(text.has(path))readPaths.add(path);return content;};
  const deny=()=>{throw Error('共享原文视图只读，未保存任何修改');};
  const vault={getName:()=>app.vault.getName()+' · 共享原文只读',getAbstractFileByPath:get,getFileByPath:path=>{const row=get(path);return row instanceof core.TFile?row:null;},getRoot:()=>folder(''),getMarkdownFiles:()=>{current();return [...virtual.values()];},getFiles:()=>{current();return [...virtual.values(),...controls.values()];},read,cachedRead:read,
    async readBinary(file){const data=Buffer.from(await read(file));return data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);},create:deny,createBinary:deny,createFolder:deny,modify:deny,modifyBinary:deny,process:deny,delete:deny,rename:deny};
  // No native absolute-path hook: canonical protected reads must use this view.
  vault.adapter={exists:async path=>!!get(path),read:path=>read(path),readBinary:path=>vault.readBinary({path}),stat:async path=>{const row=get(path);return row instanceof core.TFile?{type:'file',...row.stat}:row?{type:'folder',ctime:0,mtime:0,size:0}:null;},write:deny,writeBinary:deny,append:deny,remove:deny,rmdir:deny,mkdir:deny,rename:deny};
  const metadataCache={getFileCache(file){current();if(!virtual.has(file.path))return app.metadataCache.getFileCache(app.vault.getFileByPath(file.path));const match=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text.get(file.path));return{frontmatter:match?core.parseYaml(match[1]):undefined};},getFirstLinkpathDest(path){return vault.getFileByPath(path)??vault.getFileByPath(path+'.md');}};
  const scopedApp={...app,vault,metadataCache},scopedSettings=structuredClone(settings),store=new core.LifeOpsStore(scopedApp,scopedSettings,{canWriteFacts:()=>false,assertWriteAllowed:deny});
  return{app:scopedApp,settings:scopedSettings,store,context:fixed,assertCurrent:current,readProvenance:()=>fixed.sources.filter(row=>readPaths.has(row.virtualPath)).map(({content,...row})=>row),
    contributedSources(read){
      const output=JSON.parse(read.text),notes=output.originalEvidence?.notes??[],blocks=read.sources.blocks;
      return fixed.sources.flatMap(({content,...row})=>{
        const note=notes.find(note=>note.path===row.virtualPath);
        return note&&readPaths.has(row.virtualPath)&&blocks.some(block=>block.path===row.virtualPath&&block.sourceHash===row.sha256&&block.fragment===JSON.stringify(note))
          ?[{...row,excerpt:note.text,truncated:note.truncated}]:[];
      });
    }};
}
