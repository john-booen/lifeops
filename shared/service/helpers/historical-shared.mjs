import {execFileSync} from 'node:child_process';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

/** Historical compatibility evidence runs its pinned code, never the current implicit engine. */
export async function historicalSharedFixture(commit,{loadService=true}={}){
  if(!/^[a-f0-9]{7,40}$/u.test(commit))throw Error('Select a pinned local historical commit');
  const repo=fileURLToPath(new URL('../../../',import.meta.url));
  const source=execFileSync('/opt/homebrew/bin/git',['-C',repo,'rev-parse','--verify',commit+'^{commit}'],{encoding:'utf8'}).trim();
  const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-historical-')));
  try{
    const archive=execFileSync('/opt/homebrew/bin/git',['-C',repo,'archive',source,'prototypes/shared-lifeops'],{maxBuffer:32_000_000});
    execFileSync('/usr/bin/tar',['-xf','-','-C',folder],{input:archive});
    const root=join(folder,'prototypes/shared-lifeops');
    return {source,folder,...(loadService?{server:await import(pathToFileURL(join(root,'server.mjs'))),backup:await import(pathToFileURL(join(root,'backup.mjs')))}:{}),
      close:()=>rm(folder,{recursive:true,force:true})};
  }catch(error){await rm(folder,{recursive:true,force:true});throw error;}
}
