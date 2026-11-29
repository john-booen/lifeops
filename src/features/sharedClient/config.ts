import type { App } from "obsidian";
import { fileRevision } from "../../operationIdentity";
import { durableSharedClientStorage } from "./device-storage.mjs";

export const SHARED_MODE_KEY = "lifeops.shared.client.local.v1";
export const SHARED_MODE_GUARD = ".lifeops-shared-client-mode-v1";
export const FICTIONAL_MARKER = "LIFEOPS_FICTIONAL_OBSIDIAN_LAB_V1\n";
export interface SharedConfig {
  format: 1; client: "mac-a" | "mac-b"; origin: string; deviceToken?: string;
  instanceId?: string;
  requireHttps?: boolean;
  previousConnection?: { origin: string; deviceToken?: string };
}
export interface ConfigStorage { load(): unknown | Promise<unknown>; save(value: SharedConfig): Promise<void> }
export type SharedMode = { kind: "local" } | {
  kind: "shared"; client?: SharedConfig["client"]; config?: SharedConfig;
  storage?: ConfigStorage; error?: string; requireHttps?: boolean; instanceId?: string;
};

function localStorageFor(app: App): ConfigStorage | undefined {
  if (typeof app.loadLocalStorage === "function" && typeof app.saveLocalStorage === "function") {
    return { load: () => app.loadLocalStorage(SHARED_MODE_KEY), save: async value => { app.saveLocalStorage(SHARED_MODE_KEY, value); } };
  }
  if (!globalThis.localStorage) return;
  const adapter = app.vault.adapter as { getBasePath?: () => string };
  const identity = adapter.getBasePath?.() ?? app.vault.getName?.();
  if (!identity) return;
  const key = SHARED_MODE_KEY + ":" + fileRevision(identity);
  return {
    load: () => { const value = localStorage.getItem(key); return value === null ? null : JSON.parse(value); },
    save: async value => { localStorage.setItem(key, JSON.stringify(value)); }
  };
}

function nativeStorageFor(app: App): ConfigStorage | undefined {
  const bridge = (globalThis as typeof globalThis & {electron?: {remote?: {app?: {getPath?: (name: string) => string}}}}).electron;
  const userData = bridge?.remote?.app?.getPath?.("userData");
  const vault = (app.vault.adapter as {getBasePath?: () => string}).getBasePath?.();
  if (!userData || !vault) return;
  return durableSharedClientStorage(userData, vault);
}

export function validateSharedConfig(value: unknown, client: SharedConfig["client"]): SharedConfig {
  const row = value as SharedConfig;
  if (row?.format !== 1 || row.client !== client ||
      row.deviceToken !== undefined && (typeof row.deviceToken !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(row.deviceToken)) ||
      row.instanceId !== undefined && (typeof row.instanceId !== "string" || !/^[a-f0-9-]{36}$/u.test(row.instanceId)) ||
      row.requireHttps !== undefined && typeof row.requireHttps !== "boolean") throw Error("本机共享设置无效");
  const url = new URL(row.origin);
  const privateV4 = /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})$/u.test(url.hostname) && url.hostname.split(".").every(n => Number(n) <= 255);
  const reserved = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:test|invalid)$/u.test(url.hostname) && url.hostname.length <= 253;
  if (url.origin !== row.origin || url.username || url.password || url.search || url.hash ||
      !(url.protocol === "http:" && url.hostname === "127.0.0.1" || url.protocol === "https:" && (url.hostname === "127.0.0.1" || privateV4 || reserved)) ||
      row.requireHttps && url.protocol !== "https:") throw Error("这里只接受本机或私网 HTTPS 全虚构服务");
  return row;
}

/** Probe before loading provider settings, creating stores, indexing or scheduling work.
 * The separate credential-free guard survives lost app storage and prevents local fallback. */
export async function readSharedMode(app: App): Promise<SharedMode> {
  try {
    const cache = localStorageFor(app), native = nativeStorageFor(app), local = native ?? cache;
    let saved = await local?.load(), fromCache = false;
    // Adopt an existing matching app-local record once; all new native saves are
    // atomic and flushed to device-only plugin settings before acknowledging.
    if (saved == null && native && cache) { saved = await cache.load(); fromCache = saved != null; }
    const hasGuard = typeof app.vault.adapter.exists === "function" && await app.vault.adapter.exists(SHARED_MODE_GUARD);
    if (!hasGuard && saved == null) return { kind: "local" };
    if (!hasGuard) return { kind: "shared", error: "共享保护标记缺失；本机处理保持关闭，请核对原虚构库" };
    const guard = JSON.parse(await app.vault.adapter.read(SHARED_MODE_GUARD));
    if (guard?.fixtureOnly !== true || guard.format !== 1 || !["mac-a", "mac-b"].includes(guard.client) ||
        guard.requireHttps !== undefined && typeof guard.requireHttps !== "boolean" ||
        guard.instanceId !== undefined && (typeof guard.instanceId !== "string" || !/^[a-f0-9-]{36}$/u.test(guard.instanceId)) ||
        await app.vault.adapter.read("FICTIONAL_LAB_ONLY") !== FICTIONAL_MARKER) {
      return { kind: "shared", error: "虚构库保护标记无效；本机处理保持关闭" };
    }
    if (!local) return { kind: "shared", error: "本机接入设置无法读取；原稿保留，本机处理保持关闭" };
    const client = guard.client as SharedConfig["client"];
    const requireHttps = guard.requireHttps === true;
    const instanceId: string | undefined = guard.instanceId;
    const enforce = (value: unknown) => {
      if (instanceId && (value as SharedConfig)?.instanceId !== instanceId) throw Error("请重新接入这个新虚构库");
      return validateSharedConfig({...value as SharedConfig, ...(requireHttps ? {requireHttps: true} : {})}, client);
    };
    const storage: ConfigStorage = {load: () => local.load(), save: async value => local.save(enforce(value))};
    if (saved == null || instanceId && (saved as SharedConfig)?.instanceId !== instanceId) return { kind: "shared", client, storage, requireHttps, instanceId };
    try {
      const config = enforce(saved);
      if (native && fromCache) await native.save(config);
      return { kind: "shared", client, storage, requireHttps, instanceId, config };
    }
    catch { return { kind: "shared", client, storage, requireHttps, instanceId, error: "本机接入设置需要重新核对；原稿保留，本机处理保持关闭" }; }
  } catch {
    return { kind: "shared", error: "共享模式状态无法核对；本机处理保持关闭，请保留原库并反馈" };
  }
}
