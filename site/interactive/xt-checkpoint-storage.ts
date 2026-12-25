import type { diskLibraryDatabase } from "./disk-library-db.js";
import { decodeXtCheckpoint, encodeXtCheckpoint, xtCheckpointKey } from "./xt-checkpoint.js";
import type { XtSessionState } from "./xt-session.js";
import type { StateStorage } from "./named-state-storage.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";

export function xtSavedCheckpoints(storage: () => StateStorage, ega: boolean) {
  const key = ega ? xtCheckpointKey + ":ega" : xtCheckpointKey;
  return namedCheckpoints(storage, key, encodeStoredXtCheckpoint, text => decodeStoredXtCheckpoint(text, ega));
}

export function xtFixedCheckpoints(database: ReturnType<typeof diskLibraryDatabase>) {
  return {
    names: database.names,
    remove: database.remove,
    async restore(name: string) { return decodeStoredXtCheckpoint(await database.restore(name), "fixed"); },
    async save(name: string, state: XtSessionState) { await database.save(name, await encodeStoredXtCheckpoint(state)); },
  };
}

export function encodeStoredXtCheckpoint(state: XtSessionState): Promise<string> {
  return compressCheckpoint(encodeXtCheckpoint(state));
}

export async function decodeStoredXtCheckpoint(text: string, profile: boolean | "fixed" = false): Promise<XtSessionState> {
  return decodeXtCheckpoint(await expandCheckpoint(text, profile === "fixed" ? 18_000_000 : 2_000_000), profile);
}
