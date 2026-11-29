import {readdir,readFile,lstat,rm,open} from 'node:fs/promises';
import {join} from 'node:path';
import {serviceHistory} from './history.mjs';
import {readConversationGeneration} from './conversation-storage.mjs';
import {createHash} from 'node:crypto';

/** The complete current state retains receipts/history; old exports are not backups. */
export async function retainCommittedGenerations(folder,{current,previous,lineage,history,verified=new Map()}) {
  let removed=0;
  for(const entry of await readdir(folder,{withFileTypes:true})){
    const match=/^generation-(\d+)-[a-f0-9-]{36}$/u.exec(entry.name);
    if(!match||entry.name===current||entry.name===previous||!entry.isDirectory())continue;
    const revision=Number(match[1]);
    if(!Number.isSafeInteger(revision)||!history.has(revision))continue;
    const directory=join(folder,entry.name),path=join(directory,'State.json');
    // Preserve incomplete, foreign and unverifiable material for inspection.
    try{
      const stat=await lstat(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>32_000_000)continue;
      const proof=verified.get(entry.name),bytes=await readFile(path);
      if(!proof||proof.head!==history.get(revision)||proof.sha256!==createHash('sha256').update(bytes).digest('hex')){
        const {state}=await readConversationGeneration(folder,entry.name);
        if(state.fixtureOnly!==true||state.revision!==revision||serviceHistory(lineage,state).get(revision)!==history.get(revision))continue;
      }
    }catch{continue;}
    await rm(directory,{recursive:true});verified.delete(entry.name);removed++;
  }
  if(removed){const handle=await open(folder,'r');try{await handle.sync();}finally{await handle.close();}}
  return {removed};
}
