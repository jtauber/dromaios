import type { DiskCatalogue, DiskStore } from "./disk-library.js";
import { checkStateName } from "./named-state-storage.js";

const media = "media", index = "catalogue", checkpoints = "checkpoints";

function catalogue(value: unknown): DiskCatalogue {
  if (value === undefined) return { disks: new Map(), slots: new Map() };
  if (!value || typeof value !== "object" || !("disks" in value) || !(value.disks instanceof Map)
    || !("slots" in value) || !(value.slots instanceof Map)) throw new Error("Cannot read the disk catalogue.");
  for (const [id, disk] of value.disks) {
    if (typeof id !== "string" || id === index || disk?.id !== id || typeof disk.name !== "string"
      || !disk.name.trim() || disk.name.length > 255 || !Number.isSafeInteger(disk.size) || disk.size <= 0
      || !Number.isSafeInteger(disk.revision) || disk.revision < 1) throw new Error("Invalid disk catalogue entry.");
  }
  for (const [slot, mount] of value.slots) {
    if (typeof slot !== "string" || !value.disks.has(mount?.id) || typeof mount.writable !== "boolean") {
      throw new Error("Invalid saved drive selection.");
    }
  }
  return { disks: value.disks, slots: value.slots };
}

/** Images and the small index share a transaction. Checkpoints never depend on mutable library entries. */
export function diskLibraryDatabase(name: string, checkpointScope?: string) {
  // Original saves have plain string keys. Scoped keys keep other machines' names independent.
  const key = (label: string) => checkpointScope ? [checkpointScope, label] : label;
  let connection: Promise<IDBDatabase> | undefined;
  function open() {
    return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      let blocked = false;
      request.onupgradeneeded = () => {
        request.result.createObjectStore(media);
        request.result.createObjectStore(checkpoints);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => { blocked = true; reject(new Error("Close other laboratory tabs and reload.")); };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        db.onclose = () => { connection = undefined; };
        db.onversionchange = () => { db.close(); connection = undefined; };
        resolve(db);
      };
    });
  }

  async function transaction<T>(table: string, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(table, mode);
      const request = work(tx.objectStore(table));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error("Browser storage transaction failed."));
    });
  }

  const disks: DiskStore = {
    async catalogue() { return catalogue(await transaction(media, "readonly", store => store.get(index))); },
    async read(id) {
      const bytes = await transaction(media, "readonly", store => store.get(id));
      return bytes instanceof Uint8Array ? bytes : undefined;
    },
    async update(edit, ...images) {
      let failure: unknown;
      try {
        await transaction(media, "readwrite", store => {
          const request = store.get(index);
          request.onsuccess = () => {
            try {
              const next = catalogue(request.result);
              edit(next);
              for (const { id, bytes } of images) {
                if (bytes) store.put(bytes, id);
                else store.delete(id);
              }
              store.put(next, index);
            } catch (error) {
              failure = error;
              store.transaction.abort();
            }
          };
          return request;
        });
      } catch (error) { throw failure ?? error; }
    },
  };
  return {
    disks,
    async names() {
      const names = await transaction(checkpoints, "readonly", store => store.getAllKeys());
      return names.flatMap(name => {
        if (!checkpointScope) return typeof name === "string" ? [name] : [];
        return Array.isArray(name) && name[0] === checkpointScope && typeof name[1] === "string" ? [name[1]] : [];
      }).sort((a, b) => a.localeCompare(b));
    },
    async save(label: string, text: string) {
      checkStateName(label);
      try { await transaction(checkpoints, "readwrite", store => store.add(text, key(label))); }
      catch (error) {
        if (error instanceof DOMException && error.name === "ConstraintError") throw new Error("That name is already saved.");
        throw error;
      }
    },
    async restore(label: string): Promise<string> {
      const value = await transaction(checkpoints, "readonly", store => store.get(key(label)));
      if (typeof value !== "string") throw new Error("This checkpoint is no longer saved.");
      return value;
    },
    async remove(label: string) { await transaction(checkpoints, "readwrite", store => store.delete(key(label))); },
  };
}
