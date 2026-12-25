import { xtFixedDiskSize, xtFixedDiskSectorSize } from "../../src/machines/8088/pc-xt/fixed-disk.js";
import { xtDisketteSize } from "../../src/machines/8088/pc-xt/io.js";
import { diskLibrary, type DiskMount, type DiskStore, type LibraryDisk, type SavedDisk } from "./disk-library.js";
import type { XtBoundary, XtSessionState, createXtSession, createXtFixedSession, createXtEgaSession } from "./xt-session.js";

export type XtDrive = "A" | "C";
export type XtSession = ReturnType<typeof createXtSession | typeof createXtFixedSession | typeof createXtEgaSession>;
export const xtImageSize = { A: xtDisketteSize, C: xtFixedDiskSize };

export function xtImageDrive(size: number): XtDrive {
  if (size === xtDisketteSize) return "A";
  if (size === xtFixedDiskSize) return "C";
  throw new Error("Choose a raw 360 KiB floppy (368,640 bytes) or XT fixed disk (10,653,696 bytes).");
}

/** A slot remembers a library entry across visits. A checkpoint owns its own bytes. */
export function createXtDisks(session: XtSession, store: DiskStore) {
  const library = diskLibrary(store);
  const profile = "adapter" in session.machine ? "CGA + fixed disk" : "ega" in session.machine ? "EGA" : "CGA";
  const drives: readonly XtDrive[] = "adapter" in session.machine ? ["A", "C"] : ["A"];
  const slot = (drive: XtDrive) => `${profile} · drive ${drive}`;
  const mounted = new Map<XtDrive, DiskMount>();
  const dirty = new Set<XtDrive>();
  let saving: Promise<void> | undefined;
  let available = true;
  const name = (drive: XtDrive) => drive === "A" ? session.diskName : session.fixedDiskName;
  function bytes(drive: XtDrive, machine = session.machine) {
    if (drive === "A") return machine.io.exportDiskette();
    const disk = "adapter" in machine && machine.io.exportFixedDisk();
    if (!disk) throw new Error("Drive C is empty.");
    return disk;
  }

  function connect(drive: XtDrive, disk: LibraryDisk, image: Uint8Array, writable: boolean) {
    if (xtImageDrive(image.length) !== drive || !drives.includes(drive)) throw new Error("Wrong image for this drive.");
    if (drive === "A") session.insertDisk(disk.name, image, { writable });
    else session.setFixedDisk({ name: disk.name, bytes: image });
    mounted.set(drive, { disk, writable });
  }

  async function load() {
    try {
      const { slots, disks } = await library.catalogue();
      for (const drive of drives) {
        const assignment = slots.get(slot(drive));
        if (!assignment) continue;
        const disk = disks.get(assignment.id);
        if (!disk || (drive === "C" && !assignment.writable)) throw new Error("Invalid remembered drive.");
        connect(drive, disk, await library.read(disk), assignment.writable);
      }
    } catch (error) {
      mounted.clear();
      available = false;
      throw error;
    }
  }

  async function saveChanges() {
    while (dirty.size) {
      const drive = dirty.values().next().value!;
      const mount = mounted.get(drive)!;
      dirty.delete(drive);
      try {
        const disk = await library.save(mount.disk, bytes(drive));
        mounted.set(drive, { ...mount, disk });
      } catch (error) {
        dirty.add(drive);
        throw error;
      }
    }
  }

  function flush() {
    if (!saving && dirty.size) saving = saveChanges().finally(() => { saving = undefined; });
    return saving ?? Promise.resolve();
  }

  async function insert(drive: XtDrive, filename: string, image: Uint8Array, writable: boolean) {
    if (!drives.includes(drive) || xtImageDrive(image.length) !== drive) throw new Error("Wrong image for this drive.");
    await flush();
    const permission = drive === "C" || writable;
    if (!available) {
      if (drive === "A") session.insertDisk(filename, image, { writable: permission });
      else session.setFixedDisk({ name: filename, bytes: image });
      return;
    }
    const disk = await library.add(filename, image, { slot: slot(drive), writable: permission });
    connect(drive, disk, image, permission);
  }

  async function mount(disk: LibraryDisk, writable: boolean) {
    const drive = xtImageDrive(disk.size);
    if (!drives.includes(drive)) throw new Error("Open CGA + fixed disk to use drive C.");
    await flush();
    const image = await library.read(disk);
    const permission = drive === "C" || writable;
    await library.select(slot(drive), { disk, writable: permission });
    connect(drive, disk, image, permission);
  }

  async function eject(drive: XtDrive) {
    await flush();
    if (available) await library.select(slot(drive), null);
    if (drive === "A") session.ejectDisk();
    else session.setFixedDisk(null);
    mounted.delete(drive);
  }

  async function restore(state: XtSessionState) {
    await flush();
    const { next, apply } = session.prepareRestore(state);
    if (available) {
      const saved = new Map<string, SavedDisk | null>();
      for (const drive of drives) {
        const name = drive === "A" ? state.diskName : state.fixedDiskName;
        saved.set(slot(drive), name ? {
          name, bytes: bytes(drive, next), writable: drive === "C" || next.io.disketteWritable,
          previous: mounted.get(drive)?.disk,
        } : null);
      }
      const restored = await library.restore(saved);
      mounted.clear();
      for (const drive of drives) {
        const mount = restored.get(slot(drive));
        if (mount) mounted.set(drive, mount);
      }
    }
    // The restored controller already owns the media. Remounting would abort an in-flight command.
    apply();
  }

  return {
    drives, name, bytes, library, load, insert, mount, eject, restore, flush,
    get available() { return available; },
    get pending() { return dirty.size > 0 || Boolean(saving); },
    mounted: (drive: XtDrive) => mounted.get(drive),
    observe(dma: XtBoundary["dma"]) {
      if (!dma || dma.direction !== "memory-to-disk") return;
      if (dma.channel === 3 && (dma.bufferOnly || (dma.offset + 1) % xtFixedDiskSectorSize !== 0)) return;
      const drive = dma.channel === 3 ? "C" : "A";
      if (mounted.get(drive)?.writable) dirty.add(drive);
    },
  };
}
