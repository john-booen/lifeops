export interface SharedPackage {files: Map<string, Buffer>; version: string; mainSha256: string; packageSha256: string}
export function readSharedClientPackage(path: string): Promise<SharedPackage>;
export function requireNewRestoreDestination(path: string): Promise<string>;
export function prepareSharedClientStage(options: {stage: string; packageSnapshot: SharedPackage; client: "mac-a" | "mac-b"; requireHttps?: boolean}): Promise<{fixtureOnly: true; client: string; mainSha256: string}>;
export function prepareSharedClientFixture(options: {destination: string; packageDirectory: string; client: "mac-a" | "mac-b"}): Promise<{fixtureOnly: true; path: string; client: "mac-a" | "mac-b"; pluginVersion: string; mainSha256: string}>;
