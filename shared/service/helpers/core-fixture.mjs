import {before,after} from 'node:test';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {buildFictionalCore} from '../core-runtime/build.mjs';
import {makeCoreFictionalBackup,restoreCoreFictionalBackup,verifyCoreFictionalBackup,writeCoreFictionalBackup} from '../core-runtime/backup.mjs';
import {createFictionalCoreBackend} from '../core-runtime/shared-backend.mjs';
import {FictionalSharedStore} from '../store.mjs';

/** Run existing transport/access behavior against the one canonical task writer. */
export function canonicalCoreFixture() {
  let bundleDirectory;
  before(async()=>{
    bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-boundary-core-')));
    await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||fileURLToPath(new URL('../../../../lifeops',import.meta.url)),outdir:bundleDirectory});
  });
  after(async()=>{if(bundleDirectory)await rm(bundleDirectory,{recursive:true,force:true});});
  return {
    options(){if(!bundleDirectory)throw Error('Canonical fixture core is not ready');return {coreRuntime:{bundleDirectory}};},
    backup:makeCoreFictionalBackup,
    write(path,backup){return writeCoreFictionalBackup(path,backup,{bundleDirectory});},
    verify(backup,store){return verifyCoreFictionalBackup(backup,store.backend.host.core);},
    async open(folder){
      const store=await FictionalSharedStore.open(folder,{backend:await createFictionalCoreBackend({bundleDirectory})});
      assert.equal(store.snapshot().executionEngine.kind,'lifeops-core');return store;
    },
    restore(folder,backup){return restoreCoreFictionalBackup(folder,backup,{bundleDirectory});},
    async assertFormEvents(service){
      const state=service.store.snapshot(),thread=state.conversations[0],events=thread.messages.filter(message=>message.coreTaskFormEvent);
      assert.equal(thread.messages.length,5);assert.equal(events.length,2);
      assert.deepEqual(events.map(message=>message.coreTaskFormEvent.kind),['create','edit']);
      const canonical=(await service.store.backend.host.store.readTaskDb({readOnly:true})).tasks;
      assert.equal(canonical.length,1);assert.equal(canonical[0].id,state.tasks[0].id);assert.equal(canonical[0].title,state.tasks[0].title);
      for(const message of events){assert.equal(message.role,'assistant');assert.equal(message.coreTaskFormEvent.taskId,canonical[0].id);}
      const host=service.store.backend.host,ledger=new host.core.OperationLedger(host.store);
      const proof=await ledger.readSettledOperations(events.map(message=>message.coreTaskFormEvent.coreOperationId));
      assert.equal(proof.verified.size,2);
    }
  };
}
