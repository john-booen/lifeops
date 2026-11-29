export function durableSharedClientStorage(userData: string, vault: string): {load(): Promise<unknown>; save(value: unknown): Promise<void>};
