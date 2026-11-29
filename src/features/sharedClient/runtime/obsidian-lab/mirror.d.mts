export const LAB_MARKER: string;
export function verifyLabVault(vault: string): Promise<string>;
export function saveFictionalMirror(vault: string, bundle: {fixtureOnly: true; revision: number; files: Record<string, string>; sha256: Record<string, string>}): Promise<{revision: number; generation?: string; replayed?: boolean; ignoredOlder?: boolean; retainedUnrecognizedGenerations?: string[]}>;
