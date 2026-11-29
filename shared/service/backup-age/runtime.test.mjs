import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,mkdir,writeFile,chmod,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {loadFictionalBackupSettings} from './runtime.mjs';
import {LAB_MARKER} from '../obsidian-lab/mirror.mjs';

const config=()=>({enabled:true,recipient:'age1'+'a'.repeat(58),ageTool:{path:'/fictional/age',version:'v1.3.2',sha256:'a'.repeat(64)}});
async function fixture(t){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-backup-runtime-'))),plugin=join(root,'.obsidian/plugins/lifeops-shared-fictional-lab');await mkdir(plugin,{recursive:true});await writeFile(join(root,'FICTIONAL_LAB_ONLY'),LAB_MARKER);t.after(()=>rm(root,{recursive:true,force:true}));return{root,path:join(plugin,'data.json')};}
test('loads only backup public configuration and does not return the local device token',async t=>{
 const f=await fixture(t),backup=config();await writeFile(f.path,JSON.stringify({deviceToken:'fictional-secret-sentinel',encryptedBackups:backup}),{mode:0o600});
 assert.deepEqual(await loadFictionalBackupSettings(f.path),backup);assert(!JSON.stringify(await loadFictionalBackupSettings(f.path)).includes('sentinel'));
});
test('settings need a dedicated fictional marker and owner-only file permissions',async t=>{
 const f=await fixture(t);await writeFile(f.path,JSON.stringify({encryptedBackups:config()}),{mode:0o644});await assert.rejects(loadFictionalBackupSettings(f.path),/仅本人/u);await chmod(f.path,0o600);await writeFile(join(f.root,'FICTIONAL_LAB_ONLY'),'fictional-wrong-marker');await assert.rejects(loadFictionalBackupSettings(f.path),/标记/u);
});
test('private identities, upload options and disabled configuration fail without changing settings',async t=>{
 const f=await fixture(t);for(const backup of[{...config(),identityPath:'fictional-private-key'},{...config(),uploadToken:'fictional-upload'},{...config(),enabled:false}]){const before=JSON.stringify({encryptedBackups:backup});await writeFile(f.path,before,{mode:0o600});await assert.rejects(loadFictionalBackupSettings(f.path),/私钥|启用/u);assert.equal(await readFile(f.path,'utf8'),before);}
});
test('invalid JSON errors never expose a token snippet',async t=>{
 const f=await fixture(t);await writeFile(f.path,'{"deviceToken":"fictional-secret-sentinel",broken',{mode:0o600});await assert.rejects(loadFictionalBackupSettings(f.path),error=>error.message==='本机备份设置JSON无效'&&!error.message.includes('sentinel'));
});
test('optional ciphertext replica configuration stays separate from device credentials and accepts no real remote configuration',async t=>{
 const f=await fixture(t),replica={enabled:true,root:'/fictional/independent-replica',tool:{path:'/fictional/rclone',version:'v1.76.0',sha256:'b'.repeat(64)}},backup={...config(),replica};await writeFile(f.path,JSON.stringify({deviceToken:'fictional-token-sentinel',encryptedBackups:backup}),{mode:0o600});assert.deepEqual(await loadFictionalBackupSettings(f.path),backup);for(const extra of[{configPath:'/fictional/token.conf'},{remote:'gdrive:private'},{identityPath:'/fictional/private-key'}]){await writeFile(f.path,JSON.stringify({encryptedBackups:{...backup,replica:{...replica,...extra}}}),{mode:0o600});await assert.rejects(loadFictionalBackupSettings(f.path),/云凭证/u);}
});
