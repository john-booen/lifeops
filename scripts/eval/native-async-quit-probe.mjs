/** Controlled native before-unload saving, without touching business records. */
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export async function nativeAsyncQuitProbe({getPage,close,root,result}){
 assert(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_OS==='macOS','Remote fictional macOS only');
 result.releaseAcceptanceGranted=false;result.scenario=process.env.LIFEOPS_QA_SCENARIO;
 const path=join(root,'async-quit-marker.jsonl'),page=getPage();
 await page.evaluate(path=>{
  const fs=window.require('fs');
  app.workspace.on('quit',event=>{
   fs.appendFileSync(path,JSON.stringify({phase:'entered',at:Date.now(),addPromise:typeof event.addPromise,add:typeof event.add})+'\n');
   const saving=new Promise(resolve=>globalThis.setTimeout(()=>{fs.appendFileSync(path,JSON.stringify({phase:'resolved',at:Date.now()})+'\n');resolve();},250));
   if(typeof event.addPromise==='function')event.addPromise(saving);
   else if(typeof event.add==='function')event.add(()=>saving);
   else throw Error('Native workspace quit event has no saving-promise API');
  });
 },path);
 await page.evaluate(()=>{const button=document.createElement('button');button.id='lifeops-async-quit-gesture';button.type='button';button.textContent='全虚构退出保存诊断';button.style.cssText='position:fixed;top:24px;left:24px;z-index:2147483647';button.onclick=()=>{globalThis.__nativeAsyncQuitGesture=true;};document.body.append(button);});
 await page.click('#lifeops-async-quit-gesture',{timeout:5000});
 assert(await page.evaluate(()=>globalThis.__nativeAsyncQuitGesture===true));result.actualGestureBeforeQuit=true;
 await page.evaluate(()=>document.getElementById('lifeops-async-quit-gesture').remove());
 try{
  await close();assert.equal(result.exits.length,1);assert(result.exits.every(e=>e.code===0&&e.signal===null));
 }finally{
  let raw='';try{raw=await readFile(path,'utf8');}catch(error){if(error.code!=='ENOENT')throw error;}
  result.asyncQuitMarker=raw.trim()?raw.trim().split('\n').map(line=>JSON.parse(line)):[];
  await writeFile(join(root,'async-quit-probe.json'),JSON.stringify({fixtureOnly:true,nativeVersion:result.nativeVersion,releaseAcceptanceGranted:false,method:result.nativeQuitMethod,events:result.asyncQuitMarker},null,2)+'\n');
 }
 assert(result.asyncQuitMarker.some(r=>r.phase==='entered')&&result.asyncQuitMarker.some(r=>r.phase==='resolved'),'Native saving hook did not finish before normal Quit');
 result.checks.nativeAsyncSavingFinishedBeforeNormalQuit=true;
}
