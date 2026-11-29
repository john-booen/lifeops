import { afterEach, describe, expect, it, vi } from 'vitest';
import { FICTIONAL_MARKER, SHARED_MODE_GUARD, SHARED_MODE_KEY, readSharedMode, validateSharedConfig } from '../src/features/sharedClient/config';

vi.mock('obsidian', () => ({
  Plugin: class { constructor(readonly app: unknown, readonly manifest: unknown) {} },
  Notice: class {}, Modal: class {}, TFile: class {}, TFolder: class {},
  ItemView: class {}, PluginSettingTab: class {}, Setting: class {},
  Platform: { isDesktopApp: false }, normalizePath: (path: string) => path,
  requestUrl: vi.fn(() => { throw new Error('Unexpected network'); }), setIcon: vi.fn()
}));
vi.mock('../src/lifeOpsView', () => ({ LIFEOPS_VIEW_TYPE: 'lifeops', LifeOpsView: class {} }));
vi.mock('../src/settingsTab', () => ({ LifeOpsSettingTab: class {} }));
vi.mock('../src/journalPresentation', () => ({ watchJournalPresentation: vi.fn(() => () => {}), clearJournalPresentation: vi.fn() }));
const { default: LifeOpsPlugin } = await import('../src/main');

function fixture({ guard = true, config = undefined as unknown, marker = FICTIONAL_MARKER } = {}) {
  const values: Record<string, string> = { FICTIONAL_LAB_ONLY: marker };
  if (guard) values[SHARED_MODE_GUARD] = JSON.stringify({format: 1, fixtureOnly: true, client: 'mac-a'});
  const storage = new Map<string, unknown>();
  if (config !== undefined) storage.set(SHARED_MODE_KEY, config);
  const app = {
    loadLocalStorage: (key: string) => storage.get(key), saveLocalStorage: vi.fn((key: string, value: unknown) => storage.set(key, value)),
    vault: { adapter: {exists: async (path: string) => path in values, read: async (path: string) => {if (!(path in values)) throw Error('missing'); return values[path];}}, getMarkdownFiles: vi.fn(() => {throw Error('Must not scan journals');}) },
    workspace: {onLayoutReady: vi.fn(), getLeavesOfType: () => [], detachLeavesOfType: vi.fn()},
  };
  return {app, values, storage};
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('shared mode is local to a device and survives lost credentials safely', () => {
  it('leaves an ordinary vault in its existing local mode', async () => {
    const f = fixture({guard: false});
    expect(await readSharedMode(f.app as never)).toEqual({kind: 'local'});
    expect(f.app.vault.getMarkdownFiles).not.toHaveBeenCalled();
  });
  it('keeps a protected vault shared when the local connection is missing or invalid', async () => {
    for (const config of [undefined, {format: 1, client: 'mac-b', origin: 'http://127.0.0.1:1234'}, {format: 1, client: 'mac-a', origin: 'https://real-public.example.com'}]) {
      const f = fixture({config}), mode = await readSharedMode(f.app as never);
      expect(mode.kind).toBe('shared');
      expect(f.app.vault.getMarkdownFiles).not.toHaveBeenCalled();
    }
  });
  it('blocks when credentials remain but the marker was removed, and never prints their contents', async () => {
    const token = 'a'.repeat(43), f = fixture({guard: false, config: {format: 1, client: 'mac-a', origin: 'http://127.0.0.1:1234', deviceToken: token}});
    const mode = await readSharedMode(f.app as never);
    expect(mode.kind).toBe('shared'); expect(JSON.stringify(mode)).not.toContain(token);
  });
  it('blocks when app storage cannot be read or the fictional vault marker is wrong', async () => {
    const f = fixture(); f.app.loadLocalStorage = () => {throw Error('sensitive storage error');};
    expect(await readSharedMode(f.app as never)).toMatchObject({kind: 'shared', error: expect.any(String)});
    const g = fixture({marker: 'ordinary-vault'});
    expect(await readSharedMode(g.app as never)).toMatchObject({kind: 'shared', error: expect.any(String)});
  });
  it('permits only the fictional endpoint rules and preserves a mandatory HTTPS setting', () => {
    for (const origin of ['http://127.0.0.1:1234', 'https://192.168.2.10:8443', 'https://fixture.test']) {
      expect(validateSharedConfig({format: 1, client: 'mac-a', origin}, 'mac-a').origin).toBe(origin);
    }
    for (const origin of ['https://example.com', 'http://192.168.1.2', 'http://127.0.0.1:1234/path', 'https://user:password@fixture.test', 'https://fixture.test?x=1']) {
      expect(() => validateSharedConfig({format: 1, client: 'mac-a', origin}, 'mac-a')).toThrow();
    }
    expect(() => validateSharedConfig({format: 1, client: 'mac-a', origin: 'http://127.0.0.1:1234', requireHttps: true}, 'mac-a')).toThrow();
  });
  it('keeps legacy app-local settings scoped to the individual vault', async () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value)});
    const a: any = fixture().app, b: any = fixture().app;
    delete a.loadLocalStorage; delete a.saveLocalStorage; delete b.loadLocalStorage; delete b.saveLocalStorage;
    a.vault.adapter.getBasePath = () => '/fictional-vault-a'; b.vault.adapter.getBasePath = () => '/fictional-vault-b';
    const first = await readSharedMode(a); expect(first.kind).toBe('shared');
    if (first.kind !== 'shared') throw Error('Expected shared fixture');
    await first.storage!.save({format: 1, client: 'mac-a', origin: 'http://127.0.0.1:1234'});
    expect(await readSharedMode(a)).toMatchObject({config: {origin: 'http://127.0.0.1:1234'}});
    expect(await readSharedMode(b)).not.toHaveProperty('config');
  });
  it('retains the restored HTTPS requirement after local credentials are lost or replaced', async () => {
    const f = fixture(); f.values[SHARED_MODE_GUARD] = JSON.stringify({fixtureOnly: true, format: 1, client: 'mac-a', requireHttps: true});
    const mode = await readSharedMode(f.app as never); expect(mode).toMatchObject({kind: 'shared', requireHttps: true});
    if (mode.kind !== 'shared') throw Error('Expected protected shared mode');
    await expect(mode.storage!.save({format: 1, client: 'mac-a', origin: 'http://127.0.0.1:1234'})).rejects.toThrow();
    await mode.storage!.save({format: 1, client: 'mac-a', origin: 'https://fixture.test'});
    expect(await readSharedMode(f.app as never)).toMatchObject({config: {requireHttps: true, origin: 'https://fixture.test'}});
    f.storage.set(SHARED_MODE_KEY, {format: 1, client: 'mac-a', origin: 'http://127.0.0.1:1234'});
    expect(await readSharedMode(f.app as never)).toMatchObject({kind: 'shared', error: expect.any(String), requireHttps: true});
  });
  it('does not inherit credentials left in app storage when a removed vault path is reused', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const old = {format: 1 as const, client: 'mac-a' as const, origin: 'http://127.0.0.1:1234', deviceToken: 'a'.repeat(43)};
    const f = fixture({config: old}); f.values[SHARED_MODE_GUARD] = JSON.stringify({fixtureOnly: true, format: 1, client: 'mac-a', instanceId: id});
    const mode = await readSharedMode(f.app as never); expect(mode).toMatchObject({kind: 'shared', instanceId: id}); expect(mode).not.toHaveProperty('config');
    if (mode.kind !== 'shared') throw Error('Expected protected new vault');
    await expect(mode.storage!.save(old)).rejects.toThrow('重新接入');
    await mode.storage!.save({format: 1, client: 'mac-a', origin: old.origin, instanceId: id});
    const after = await readSharedMode(f.app as never); expect(after).toMatchObject({config: {instanceId: id}}); expect(JSON.stringify(after)).not.toContain(old.deviceToken);
  });
});

it('the actual plugin startup keeps missing, damaged and revoked shared setups out of local processing', async () => {
  vi.stubGlobal('window', globalThis);
  for (const options of [{}, {marker: 'invalid'}, {config: {format: 1, client: 'mac-b', origin: 'http://127.0.0.1:1234'}}]) {
    const f = fixture(options), plugin: any = new LifeOpsPlugin(f.app as never, {id: 'lifeops-assistant'} as never);
    const views = new Map();
    plugin.registerView = vi.fn((type, factory) => views.set(type, factory));
    plugin.addCommand = vi.fn(); plugin.addRibbonIcon = vi.fn();
    plugin.loadData = vi.fn(() => {throw Error('Must not read provider keys');});
    plugin.loadSettings = vi.fn(); plugin.loadLifeOps = vi.fn(); plugin.bootstrapDataFoundation = vi.fn(); plugin.saveData = vi.fn();
    await plugin.onload();
    expect(plugin.loadLifeOps).not.toHaveBeenCalled(); expect(plugin.loadSettings).not.toHaveBeenCalled();
    expect(plugin.loadData).not.toHaveBeenCalled(); expect(plugin.store).toBeUndefined(); expect(plugin.ai).toBeUndefined();
    expect(plugin.devices).toBeUndefined(); expect(plugin.phoneInbox).toBeUndefined();
    expect(f.app.workspace.onLayoutReady).not.toHaveBeenCalled(); expect(plugin.bootstrapDataFoundation).not.toHaveBeenCalled();
    expect(plugin.addCommand.mock.calls.map(([row]: [{id: string}]) => row.id)).toEqual(['open-lifeops', 'shared-mode-status']);
    expect(views.has('lifeops')).toBe(true);
    await expect(plugin.saveSettings()).rejects.toThrow('共享模式');
    expect(plugin.saveData).not.toHaveBeenCalled();
    plugin.onunload();
  }
});
