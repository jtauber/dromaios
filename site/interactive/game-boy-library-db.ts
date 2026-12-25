import type { CartridgeStore, Catalogue } from "./game-boy-library.js";

const table = "cartridges";
const index = "catalogue";

/** One small catalogue and a binary record per digest, all local to this origin. */
export function gameBoyLibraryDatabase(): CartridgeStore {
  let connection: Promise<IDBDatabase> | undefined;
  function open() {
    return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("dromaios:game-boy", 1);
      let blocked = false;
      request.onupgradeneeded = () => request.result.createObjectStore(table);
      request.onerror = () => reject(request.error);
      request.onblocked = () => {
        blocked = true;
        reject(new Error("Close other Game Boy tabs and reload to open the library."));
      };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); connection = undefined; return; }
        db.onclose = () => { connection = undefined; };
        db.onversionchange = () => { db.close(); connection = undefined; };
        resolve(db);
      };
    });
  }

  async function read(key: string) {
    const db = await open();
    return new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(table);
      const request = tx.objectStore(table).get(key);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  function catalogue(value: unknown): Catalogue {
    if (value === undefined) return { entries: new Map(), slots: {} };
    if (!value || typeof value !== "object" || !("entries" in value) || !(value.entries instanceof Map)
      || !("slots" in value) || !value.slots || typeof value.slots !== "object") {
      throw new Error("Cannot read the cartridge catalogue.");
    }
    for (const [digest, entry] of value.entries) {
      if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest) || typeof entry?.name !== "string"
        || typeof entry.title !== "string" || !Number.isSafeInteger(entry.size)) {
        throw new Error("Invalid cartridge catalogue entry.");
      }
    }
    return { entries: value.entries, slots: value.slots };
  }

  return {
    async catalogue() { return catalogue(await read(index)); },
    async read(digest) {
      const bytes = await read(digest);
      return bytes instanceof Uint8Array ? bytes : undefined;
    },
    async update(edit, rom) {
      const db = await open();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(table, "readwrite");
        const store = tx.objectStore(table);
        const request = store.get(index);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        // Keep the entire read/modify/write inside this transaction, even
        // when two tabs are adding different cartridges at the same time.
        request.onsuccess = () => {
          try {
            const next = catalogue(request.result);
            edit(next);
            if (rom?.bytes) store.put(rom.bytes, rom.digest);
            else if (rom) store.delete(rom.digest);
            store.put(next, index);
          } catch (error) {
            tx.abort();
            reject(error);
          }
        };
      });
    },
  };
}
