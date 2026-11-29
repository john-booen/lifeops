import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import {verifyRecoveryKit} from '../../scripts/owner-recovery/verify-kit.mjs';
/** Verify immutable code before reading an identity or accepting a private stream. */
export async function checkRecoveryRuntime(bundleDirectory){const root=fileURLToPath(new URL('../../',import.meta.url));await verifyRecoveryKit(root);assert.equal(resolve(bundleDirectory),join(root,'Runtime/core'),'Only the verified kit core may receive recovery data');return root;}
