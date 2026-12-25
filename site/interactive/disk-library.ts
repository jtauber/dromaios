/** Disk identities survive edits. Filenames are labels and can be shared by unrelated imports. */
export interface LibraryDisk {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly revision: number;
}
export interface DiskMount {
  readonly disk: LibraryDisk;
  readonly writable: boolean;
}
export interface DiskCatalogue {
  readonly disks: Map<string, LibraryDisk>;
  readonly slots: Map<string, { id: string; writable: boolean }>;
}
export interface DiskStore {
  catalogue(): Promise<DiskCatalogue>;
  read(id: string): Promise<Uint8Array | undefined>;
  update(edit: (catalogue: DiskCatalogue) => void, ...images: { id: string; bytes?: Uint8Array }[]): Promise<void>;
}

function entry(catalogue: DiskCatalogue, id: string): LibraryDisk {
  const disk = catalogue.disks.get(id);
  if (!disk) throw new Error("This disk is no longer in the library.");
  return disk;
}

function checkName(name: string) {
  if (!name.trim() || name.length > 255) throw new Error("Give the disk a name of 1–255 characters.");
}

function newDisk(name: string, bytes: Uint8Array): LibraryDisk {
  checkName(name);
  return { id: crypto.randomUUID(), name, size: bytes.length, revision: 1 };
}

function select(catalogue: DiskCatalogue, slot: string, mount: DiskMount | null) {
  if (!mount) { catalogue.slots.delete(slot); return; }
  const { id, revision } = mount.disk;
  if (entry(catalogue, id).revision !== revision) throw new Error("The disk changed. Refresh the library and try again.");
  catalogue.slots.set(slot, { id, writable: mount.writable });
}

export interface SavedDisk {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly writable: boolean;
  readonly previous?: LibraryDisk;
}

export function diskLibrary(store: DiskStore) {
  async function read(disk: LibraryDisk) {
    const bytes = await store.read(disk.id);
    if (!bytes || bytes.length !== disk.size) throw new Error("This library image is unavailable or has the wrong size.");
    return bytes;
  }

  return {
    catalogue: store.catalogue,
    read,
    async add(name: string, bytes: Uint8Array, mount?: { slot: string; writable: boolean }): Promise<LibraryDisk> {
      const disk = newDisk(name, bytes);
      await store.update(({ disks, slots }) => {
        disks.set(disk.id, disk);
        if (mount) slots.set(mount.slot, { id: disk.id, writable: mount.writable });
      }, { id: disk.id, bytes });
      return disk;
    },
    async save(previous: LibraryDisk, bytes: Uint8Array): Promise<LibraryDisk> {
      if (bytes.length !== previous.size) throw new Error("Cannot change a library disk’s size.");
      let saved: LibraryDisk;
      await store.update(catalogue => {
        const disk = entry(catalogue, previous.id);
        if (disk.revision !== previous.revision) {
          throw new Error("This disk changed in another tab. Export your copy before reloading.");
        }
        saved = { ...disk, revision: disk.revision + 1 };
        catalogue.disks.set(disk.id, saved);
      }, { id: previous.id, bytes });
      return saved!;
    },
    async select(slot: string, mount: DiskMount | null): Promise<void> {
      await store.update(catalogue => select(catalogue, slot, mount));
    },
    /** Restore every drive atomically. Older checkpoint bytes must never overwrite a later save. */
    async restore(drives: ReadonlyMap<string, SavedDisk | null>) {
      const mounts = new Map<string, DiskMount>();
      const copies: { disk: LibraryDisk; bytes: Uint8Array }[] = [];
      for (const [slot, image] of drives) {
        if (!image) continue;
        const { name, bytes, writable, previous } = image;
        if (previous?.name === name && previous.size === bytes.length) {
          const current = await store.read(previous.id);
          if (current && bytes.every((byte, i) => byte === current[i])) {
            mounts.set(slot, { disk: previous, writable });
            continue;
          }
        }
        const disk = newDisk(name, bytes);
        copies.push({ disk, bytes });
        mounts.set(slot, { disk, writable });
      }
      await store.update(catalogue => {
        for (const { disk } of copies) catalogue.disks.set(disk.id, disk);
        for (const slot of drives.keys()) select(catalogue, slot, mounts.get(slot) ?? null);
      }, ...copies.map(({ disk, bytes }) => ({ id: disk.id, bytes })));
      return mounts;
    },
    async rename(id: string, name: string): Promise<void> {
      checkName(name);
      await store.update(catalogue => {
        catalogue.disks.set(id, { ...entry(catalogue, id), name });
      });
    },
    async remove(id: string): Promise<void> {
      await store.update(({ disks, slots }) => {
        for (const [slot, mount] of slots) {
          if (mount.id === id) throw new Error(`Eject this disk from ${slot} before deleting it.`);
        }
        disks.delete(id);
      }, { id });
    },
  };
}
