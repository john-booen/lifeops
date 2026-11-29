import {it,expect,afterEach} from 'vitest';
import {mkdtemp,realpath,mkdir,readFile,writeFile,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {prepareSharedClientFixture} from '../scripts/prepare-shared-client-fixture.mjs';
const roots: string[]=[];
afterEach(async()=>{for(const path of roots.splice(0))await rm(path,{recursive:true,force:true});});
async function fixture(){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-client-prepare-')));roots.push(root);const pkg=join(root,'package');await mkdir(pkg);await writeFile(join(pkg,'manifest.json'),JSON.stringify({id:'lifeops-assistant',version:'0.5.137',isDesktopOnly:true}));await writeFile(join(pkg,'main.js'),'// fictional package lifeops.shared.client.local.v1 .lifeops-shared-client-mode-v1');await writeFile(join(pkg,'styles.css'),'/* fictional */');return{root,pkg,target:join(root,'new-vault')};}
it('prepares a new existing-plugin vault with a sticky guard and no device credentials',async()=>{
 const f=await fixture(),r=await prepareSharedClientFixture({destination:f.target,packageDirectory:f.pkg,client:'mac-b'});expect(r.fixtureOnly).toBe(true);expect(await readFile(join(f.target,'.lifeops-shared-client-mode-v1'),'utf8')).toContain('mac-b');expect(JSON.parse(await readFile(join(f.target,'.obsidian/community-plugins.json'),'utf8'))).toEqual(['lifeops-assistant']);await expect(access(join(f.target,'.obsidian/plugins/lifeops-assistant/data.json'))).rejects.toThrow();
});
it('refuses any existing directory and leaves its original files unchanged',async()=>{
 const f=await fixture();await mkdir(f.target);await writeFile(join(f.target,'原稿.md'),'虚构已有原文');await expect(prepareSharedClientFixture({destination:f.target,packageDirectory:f.pkg,client:'mac-a'})).rejects.toThrow();expect(await readFile(join(f.target,'原稿.md'),'utf8')).toBe('虚构已有原文');
});
it('refuses a package lacking the shared startup gate before creating the target',async()=>{
 const f=await fixture();await writeFile(join(f.pkg,'main.js'),'// ordinary package');await expect(prepareSharedClientFixture({destination:f.target,packageDirectory:f.pkg,client:'mac-a'})).rejects.toThrow('no shared client startup gate');await expect(access(f.target)).rejects.toThrow();
});
