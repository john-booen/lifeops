import {openFictionalFileVault} from './file-vault.mjs';
import {loadFictionalCore} from './host.mjs';
import {assertFactCompatibilityManifest} from './fact-compatibility-profiles.mjs';

/** An independent fictional desktop copy uses the original default Store.
 * It cannot open an active shared instance or enable shared proof persistence. */
export async function openFictionalDesktopHost({folder,bundleDirectory,create=false,recoverInterrupted=false}={}) {
  const {core,manifest}=await loadFictionalCore(bundleDirectory,{assertManifest:assertFactCompatibilityManifest});
  const files=await openFictionalFileVault({folder,core,create});
  try {
    const settings=structuredClone(core.DEFAULT_SETTINGS);
    settings.ai={...settings.ai,provider:'custom',endpoint:'https://fictional.invalid/no-network',apiKey:'',model:'fictional-no-network',fallbackProvider:'off',dataDisclosureAccepted:true};
    settings.privacy={...settings.privacy,excludedVaultPrefixes:[],plaintextCredentialStorageAccepted:true};
    const store=new core.LifeOpsStore(files.app,settings);
    if(store.getFile('Runtime/shared-protocol-pending.json'))throw Error('请先使用独立离线桌面副本，不打开共享处理目录');
    const ledgerPath=new core.OperationLedger(store).filePath,ledgerFile=store.getFile(ledgerPath);
    if(ledgerFile){const doc=JSON.parse(await files.app.vault.read(ledgerFile));if(doc.operationProofs||doc.records?.some(r=>r.operationProof))throw Error('共享持久证据不能交给旧桌面账本写入');}
    if(await core.hasPendingFactOperation(store)){if(!recoverInterrupted)throw Error('离线原事实尚待原生恢复');await core.recoverFactOperation(store);}
    await store.initializeVault();
    const runtime=new core.AgentRuntime({store,refreshViews:async()=>{}});
    return{fixtureOnly:true,desktopOnly:true,bundleDirectory,core,manifest,files,store,runtime,close:()=>files.close()};
  }catch(error){await files.close();throw error;}
}
