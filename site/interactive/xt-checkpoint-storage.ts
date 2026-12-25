import type { diskLibraryDatabase } from "./disk-library-db.js";
import { decodeXtCheckpoint, encodeXtCheckpoint, xtCheckpointKey } from "./xt-checkpoint.js";
import type { XtProfile, XtSessionState } from "./xt-session.js";
import type { StateStorage } from "./named-state-storage.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";

export function xtSavedCheckpoints(storage: () => StateStorage, profile: "cga" | "ega") {
  const key = profile === "ega" ? xtCheckpointKey + ":ega" : xtCheckpointKey;
  return namedCheckpoints(storage, key, encodeStoredXtCheckpoint, text => decodeStoredXtCheckpoint(text, profile));
}

export function xtFixedCheckpoints(database: ReturnType<typeof diskLibraryDatabase>, profile: "fixed" | "ega-fixed") {
  return {
    names: database.names,
    remove: database.remove,
    async restore(name: string) { return decodeStoredXtCheckpoint(await database.restore(name), profile); },
    async save(name: string, state: XtSessionState) { await database.save(name, await encodeStoredXtCheckpoint(state)); },
  };
}

export function encodeStoredXtCheckpoint(state: XtSessionState): Promise<string> {
  return compressCheckpoint(encodeXtCheckpoint(state));
}

export async function decodeStoredXtCheckpoint(text: string, profile: XtProfile = "cga"): Promise<XtSessionState> {
  return decodeXtCheckpoint(await expandCheckpoint(text, profile === "fixed" || profile === "ega-fixed" ? 18_000_000 : 2_000_000), profile);
}
