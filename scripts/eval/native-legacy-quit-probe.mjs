/** Minimal diagnostic only; never substitutes for the full native release gate. */
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export async function nativeLegacyQuitProbe({getPage,launch,close,root,result}){
 assert(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_OS==='macOS','Remote fictional macOS only');
 result.releaseAcceptanceGranted=false;result.scenario='legacy-confirm-quit-probe';result.probeCases=[];
 await close();result.probeCases.push({case:'no-dialog',normalExits:result.exits.length});
 result.checks.minimalNoDialogNormalQuit=true;
 for(const accept of [true,false]){
  await launch();const page=getPage();
  await page.evaluate(()=>{const button=document.createElement('button');button.id='lifeops-fictional-quit-probe';button.type='button';button.style.cssText='position:fixed;top:24px;left:24px;z-index:2147483647';button.textContent='全虚构确认退出诊断';button.onclick=()=>{globalThis.__fictionalQuitDialogResult=window.confirm('全虚构：只测试确认框，不修改任务或设置。');};document.body.append(button);});
  let handler,timer;const handled=new Promise((resolve,reject)=>{
   timer=globalThis.setTimeout(()=>reject(Error('Diagnostic confirmation did not appear')),10000);
   handler=async dialog=>{try{assert.equal(dialog.type(),'confirm');assert(dialog.message().startsWith('全虚构：'));await(accept?dialog.accept():dialog.dismiss());resolve();}catch(error){reject(error);}};
   page.once('dialog',handler);
  });
  try{await Promise.all([page.click('#lifeops-fictional-quit-probe',{timeout:5000}),handled]);}finally{globalThis.clearTimeout(timer);page.off('dialog',handler);}
  assert.equal(await page.evaluate(()=>globalThis.__fictionalQuitDialogResult),accept);
  await page.evaluate(()=>document.getElementById('lifeops-fictional-quit-probe').remove());
  const item={case:accept?'confirm-accepted':'confirm-cancelled',actualDialog:true,decision:accept,normalExitBefore:result.exits.length};result.probeCases.push(item);
  await close();item.normalExitAfter=result.exits.length;
  result.checks[accept?'minimalAcceptedDialogNormalQuit':'minimalCancelledDialogNormalQuit']=true;
 }
 assert.equal(result.exits.length,3);assert(result.exits.every(e=>e.code===0&&e.signal===null));
 await writeFile(join(root,'legacy-quit-probe.json'),JSON.stringify({fixtureOnly:true,nativeVersion:result.nativeVersion,releaseAcceptanceGranted:false,cases:result.probeCases},null,2)+'\n');
}
