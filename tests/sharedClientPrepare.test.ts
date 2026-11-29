import {it,expect,afterEach} from 'vitest';
import {mkdtemp,realpath,mkdir,readFile,writeFile,rm,access} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {prepareSharedClientFixture} from '../scripts/prepare-shared-client-fixture.mjs';
import {prepareSharedClientStage,readSharedClientPackage} from '../src/features/sharedClient/prepare-vault.mjs';
const roots: string[]=[];
afterEach(async()=>{for(const path of roots.splice(0))await rm(path,{recursive:true,force:true});});
async function fixture(){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-client-prepare-')));roots.push(root);const pkg=join(root,'package');await mkdir(pkg);await writeFile(join(pkg,'manifest.json'),JSON.stringify({id:'lifeops-assistant',version:'0.5.137',isDesktopOnly:true}));await writeFile(join(pkg,'main.js'),'// fictional package lifeops.shared.client.local.v1 .lifeops-shared-client-mode-v1');await writeFile(join(pkg,'styles.css'),'/* fictional */');await writeFile(join(pkg,'LICENSE'),'Fictional MIT fixture');await writeFile(join(pkg,'RESOURCE-MANIFEST.json'),JSON.stringify({schemaVersion:1,files:[]}));const names=['LICENSE','RESOURCE-MANIFEST.json','main.js','manifest.json','styles.css'];const checks=await Promise.all(names.map(async name=>createHash('sha256').update(await readFile(join(pkg,name))).digest('hex')+'  '+name));await writeFile(join(pkg,'SHA256SUMS.txt'),checks.join('\n')+'\n');return{root,pkg,target:join(root,'new-vault')};}
it('prepares a new existing-plugin vault with a sticky guard and no device credentials',async()=>{
 const f=await fixture(),r=await prepareSharedClientFixture({destination:f.target,packageDirectory:f.pkg,client:'mac-b'});expect(r.fixtureOnly).toBe(true);expect(await readFile(join(f.target,'.lifeops-shared-client-mode-v1'),'utf8')).toContain('mac-b');expect(JSON.parse(await readFile(join(f.target,'.obsidian/community-plugins.json'),'utf8'))).toEqual(['lifeops-assistant']);await expect(access(join(f.target,'.obsidian/plugins/lifeops-assistant/data.json'))).rejects.toThrow();
});
it('refuses any existing directory and leaves its original files unchanged',async()=>{
 const f=await fixture();await mkdir(f.target);await writeFile(join(f.target,'原稿.md'),'虚构已有原文');await expect(prepareSharedClientFixture({destination:f.target,packageDirectory:f.pkg,client:'mac-a'})).rejects.toThrow();expect(await readFile(join(f.target,'原稿.md'),'utf8')).toBe('虚构已有原文');
});
it('refuses a package lacking the shared startup gate before creating the target',async()=>{
 const f=await fixture();await writeFile(join(f.pkg,'main.js'),'// ordinary package');await expect(prepareSharedClientFixture({destination:f.target,packageDirectory:f.pkg,client:'mac-a'})).rejects.toThrow('共享启动保护');await expect(access(f.target)).rejects.toThrow();
});
it('copies the entire fixed package and excludes neighboring device settings',async()=>{
 const f=await fixture();await writeFile(join(f.pkg,'data.json'),'fictional device credential must not be copied');
 await prepareSharedClientFixture({destination:f.target,packageDirectory:f.pkg,client:'mac-a'});
 for(const name of ['main.js','manifest.json','styles.css','LICENSE','RESOURCE-MANIFEST.json','SHA256SUMS.txt'])expect(await readFile(join(f.target,'.obsidian/plugins/lifeops-assistant',name),'utf8')).toBe(await readFile(join(f.pkg,name),'utf8'));
 await expect(access(join(f.target,'.obsidian/plugins/lifeops-assistant/data.json'))).rejects.toThrow();
});
it('refuses a package changed after its checksum before creating a new vault',async()=>{
 const f=await fixture();await writeFile(join(f.pkg,'styles.css'),'fictional changed after checksums');
 await expect(prepareSharedClientFixture({destination:f.target,packageDirectory:f.pkg,client:'mac-a'})).rejects.toThrow('校验');await expect(access(f.target)).rejects.toThrow();
});
it('prepares only a new empty stage and preserves HTTPS in a credential-free restore guard',async()=>{
 const f=await fixture(),snapshot=await readSharedClientPackage(f.pkg),stage=join(f.root,'stage');await mkdir(stage);
 await prepareSharedClientStage({stage,packageSnapshot:snapshot,client:'mac-b',requireHttps:true});
 expect(JSON.parse(await readFile(join(stage,'.lifeops-shared-client-mode-v1'),'utf8'))).toMatchObject({fixtureOnly:true,format:1,client:'mac-b',requireHttps:true,instanceId:expect.stringMatching(/^[a-f0-9-]{36}$/u)});
 await expect(prepareSharedClientStage({stage,packageSnapshot:snapshot,client:'mac-b'})).rejects.toThrow('空');
 await expect(access(join(stage,'.obsidian/plugins/lifeops-assistant/data.json'))).rejects.toThrow();
});
