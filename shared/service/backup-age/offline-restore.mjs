import {join} from 'node:path';
import {restoreFictionalChannelBackup} from '../feishu-fictional/backup.mjs';
import {ENCRYPTED_FORMAT} from './seal.mjs';
import {AGE_VERSION,check,sha256,boundedFile,runAge} from './age-process.mjs';

/** Operator-only offline restoration. Never imported by the running server. */
export async function restoreEncryptedFictionalChannel({archiveDirectory,destination,identityPath,bundleDirectory,ageTool,fixtureOnly,localHttpProvider,serverProvider}={}){
 check(fixtureOnly===true,'Explicit fictional offline restore is required');
 const manifest=JSON.parse((await boundedFile(join(archiveDirectory,'manifest.json'),8192)).toString());
 check(manifest.format===ENCRYPTED_FORMAT&&manifest.fixtureOnly===true&&manifest.file==='business-backup.age'&&manifest.ageVersion===AGE_VERSION,'Unsupported encrypted fictional archive');
 const ciphertext=await boundedFile(join(archiveDirectory,manifest.file));check(ciphertext.length===manifest.bytes&&sha256(ciphertext)===manifest.sha256,'Encrypted archive digest differs');
 await boundedFile(identityPath,32768);const plaintext=await runAge(ageTool,['--decrypt','--identity',identityPath],ciphertext);
 const backup=JSON.parse(plaintext.toString());const proof=await restoreFictionalChannelBackup(destination,backup,{bundleDirectory,localHttpProvider,serverProvider});
 return{...proof,encryptedArchiveVerified:true,ciphertextSha256:manifest.sha256,temporaryPlaintextWritten:false,restoredBusinessFiles:true};
}
