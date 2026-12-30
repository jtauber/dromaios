import { macViaHz, periodsSinceMacBlank } from "../../src/machines/68000/mac-128k/timing.js";
import { InstructionClock } from "../../src/machines/instruction-clock.js";
import { checkUnsigned } from "../../src/components/validation.js";
import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { macMemory, powerOnMac128k, stepMac128k, type Mac128k, type MacMemory, type MacSoundObserver } from "../../src/machines/68000/mac-128k/board.js";
import { restoreMac128k } from "../../src/machines/68000/mac-128k/checkpoint.js";
import type { MacDrive } from "../../src/machines/68000/mac-128k/floppy.js";
import type { RomFile } from "./rom-file.js";
import type { DataReadObserver } from "../../src/components/cpus/word-memory.js";
import { advanceMacPointer, checkPointer, idlePointer, type MacPointerState } from "./mac128k-pointer.js";
import { MacEventDelivery } from "./mac128k-events.js";
import { MacDiskIO, type PendingDiskCall } from "./mac128k-disk-io.js";
import type { PendingFileTransfer } from "./mac128k-file-transfers.js";
import type { CachedWrite } from "./mac128k-cache-writes.js";
import type { MacCreation } from "./mac128k-file-creations.js";
import type { MacChangesSnapshot } from "./mac128k-file-changes.js";
import { mountedMacDisk } from "./mac128k-inspection.js";
import { MacCallStack, type MacCall } from "./mac128k-call-stack.js";
import type { MacTrapCatalogue } from "./mac128k-toolbox.js";

interface MacDisk { readonly name: string; readonly bytes: Uint8Array }
export interface LabDisk { readonly name: string; readonly medium: Mac400kDisk }
interface EjectedImage {
  readonly bytes: readonly number[];
  readonly writable: boolean;
  readonly tags?: readonly number[];
}

function snapshotDisk({ medium }: LabDisk): EjectedImage {
  return { bytes: medium.snapshot(), writable: medium.writable, tags: medium.snapshotTags() };
}

function restoredDisk(name: string | null, medium: Mac400kDisk | null, ejected?: EjectedImage): LabDisk | undefined {
  if (ejected !== undefined) {
    if (medium || typeof ejected.writable !== "boolean") throw new TypeError("Invalid ejected Macintosh disk.");
    medium = new Mac400kDisk(ejected.bytes, { writable: ejected.writable, tags: ejected.tags });
  }
  if (name === null && medium === null) return;
  if (!medium || typeof name !== "string" || name.length > 1024) throw new TypeError("Invalid checkpoint disk name.");
  return { name, medium };
}

export async function readMacDisk(file: Pick<File, "name" | "size" | "arrayBuffer">): Promise<MacDisk> {
  if (file.size !== Mac400kDisk.size) throw new RangeError("Choose a raw 400 KiB Macintosh disk image.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length !== file.size) throw new Error("The disk image size changed while reading.");
  return { name: file.name, bytes };
}

export interface MacCheckpoint {
  version: 1;
  hardware: ReturnType<Mac128k["snapshot"]>;
  diskName: string | null;
  externalDiskName?: string | null;
  /** After guest ejection the lab retains the image outside the empty drive. */
  ejected?: Partial<Record<MacDrive, EjectedImage>>;
  /** The other disk in a single-drive exchange, never part of the IWM state. */
  setAside?: Partial<Record<MacDrive, EjectedImage & { name: string }>>;
  /** Only early saves carried an independent VBL timer. Raster position is authoritative. */
  framePhase?: number;
  pointer: MacPointerState;
  /** Observed debugger frames, separate from the hardware snapshot. Older saves omit them. */
  calls?: readonly MacCall[];
  pendingDiskCalls?: readonly PendingDiskCall[];
  pendingFileTransfers?: readonly PendingFileTransfer[];
  cachedWrites?: readonly CachedWrite[];
  fileCreations?: readonly MacCreation[];
  fileChanges?: MacChangesSnapshot;
  /** Older checkpoints tracked reads only. */
  pendingFileReads?: readonly (Omit<PendingFileTransfer, "sectors"> & { loads: PendingFileTransfer["sectors"] })[];
}

export class Mac128kSession {
  rom?: RomFile;
  #disks: Partial<Record<MacDrive, LabDisk>> = {};
  #setAside: Partial<Record<MacDrive, LabDisk>> = {};
  board?: Mac128k;
  /** VIA E periods elapsed since the last power-on or checkpoint restore. */
  clock = new InstructionClock(undefined, macViaHz);
  pointer = idlePointer();
  events = new MacEventDelivery();
  calls = new MacCallStack();
  diskIO = new MacDiskIO();
  readonly catalogue?: MacTrapCatalogue;

  constructor(catalogue?: MacTrapCatalogue) { this.catalogue = catalogue; }

  get disk(): LabDisk | undefined { return this.diskIn("internal"); }

  /** Before power-on, each chosen image is ready to insert. Afterward the IWM decides what's present. */
  diskIn(drive: MacDrive): LabDisk | undefined {
    if (this.board && !mountedMacDisk(this.board, drive)) return;
    return this.#disks[drive];
  }

  ejectedDisk(drive: MacDrive): LabDisk | undefined {
    return this.diskIn(drive) ? undefined : this.#disks[drive];
  }

  setAsideDisk(drive: MacDrive): LabDisk | undefined { return this.#setAside[drive]; }

  forgetSetAside(drive: MacDrive): void { delete this.#setAside[drive]; }

  powerOn(memory: MacMemory = this.board ? macMemory(this.board.ram.size) : 128): void {
    if (!this.rom) throw new Error("Load the Macintosh ROM first.");
    const board = powerOnMac128k(this.rom.image, undefined, { memory }).machine;
    if (this.ejectedDisk("external")) board.iwm.connectExternal();
    for (const drive of ["internal", "external"] as const) {
      const disk = this.diskIn(drive);
      if (disk) board.iwm.insert(disk.medium, drive);
    }
    this.board = board;
    this.clock = new InstructionClock(undefined, macViaHz);
    this.pointer = idlePointer();
    this.events = new MacEventDelivery();
    this.calls = new MacCallStack();
    this.diskIO = new MacDiskIO(this.diskIO.fileStops);
  }

  mount(disk: MacDisk, drive: MacDrive = "internal"): void {
    if (this.#disks[drive] && this.#setAside[drive]) {
      throw new Error("Remove the disk set aside before adding a third image.");
    }
    this.#insert(drive, { name: disk.name, medium: new Mac400kDisk(disk.bytes) });
  }

  #insert(drive: MacDrive, disk: LabDisk): void {
    const ejected = this.ejectedDisk(drive);
    this.board?.iwm.insert(disk.medium, drive);
    if (disk === this.#setAside[drive]) delete this.#setAside[drive];
    if (ejected && disk !== ejected) this.#setAside[drive] = ejected;
    this.#disks[drive] = disk;
  }

  eject(drive: MacDrive = "internal"): void {
    this.board?.iwm.eject(drive);
    delete this.#disks[drive];
  }

  reinsert(drive: MacDrive, choice: "ejected" | "setAside" = "ejected"): void {
    if (this.diskIn(drive)) throw new Error("Eject the mounted disk first.");
    const disk = choice === "setAside" ? this.#setAside[drive] : this.ejectedDisk(drive);
    if (!disk) throw new Error("No ejected disk to reinsert.");
    this.#insert(drive, disk);
  }

  step(onDataRead?: DataReadObserver, onSound?: MacSoundObserver) {
    const board = this.board!;
    if (this.pointer.target || this.pointer.edges.length) advanceMacPointer(board, this.pointer, periodsSinceMacBlank(board.raster));
    this.clock.advance(1); // The board ticks the raster and VIA before sampling interrupts.
    const overlay = board.via.overlay();
    const record = stepMac128k(board, onDataRead, onSound);
    if (record.outcome === "halted") throw new Error(`The 68000 halted at $${record.after.pc.toString(16).toUpperCase()}.`);
    this.events.observe(board, record);
    this.calls.observe(board, record, overlay, this.catalogue);
    if (this.catalogue) this.diskIO.observe(board, record, this.calls, this.catalogue);
    return record;
  }

  capture(): MacCheckpoint {
    const ejected: MacCheckpoint["ejected"] = {};
    const setAside: MacCheckpoint["setAside"] = {};
    for (const drive of ["internal", "external"] as const) {
      const disk = this.ejectedDisk(drive);
      if (disk) ejected[drive] = snapshotDisk(disk);
      const other = this.#setAside[drive];
      if (other) setAside[drive] = { name: other.name, ...snapshotDisk(other) };
    }
    const pendingFileTransfers = this.diskIO.files.snapshot(this.board!, this.calls);
    const cachedWrites = this.diskIO.cache.snapshot(this.board!);
    const fileCreations = this.diskIO.creations.snapshot(this.board!);
    const fileChanges = this.diskIO.changes.snapshot(this.board!, this.calls);
    return { version: 1, hardware: this.board!.snapshot(), diskName: this.#disks.internal?.name ?? null,
      externalDiskName: this.#disks.external?.name ?? null,
      ...((ejected.internal || ejected.external) && { ejected }),
      ...((setAside.internal || setAside.external) && { setAside }),
      ...(this.diskIO.pending.length && { pendingDiskCalls: this.diskIO.snapshot(this.board!) }),
      ...(pendingFileTransfers.length && { pendingFileTransfers }),
      ...(cachedWrites.length && { cachedWrites }),
      ...(fileCreations.length && { fileCreations }),
      ...(fileChanges && { fileChanges }),
      pointer: structuredClone(this.pointer), calls: this.calls.snapshot() };
  }

  restore(state: MacCheckpoint): void {
    if (!this.rom) throw new Error("Load the Macintosh ROM first.");
    if (state.version !== 1) throw new TypeError("Unknown Macintosh checkpoint version.");
    if (state.framePhase !== undefined) checkUnsigned("Legacy Macintosh frame phase", state.framePhase, 9999);
    checkPointer(state.pointer);
    const calls = new MacCallStack(state.calls);
    const board = restoreMac128k(this.rom.image, state.hardware);
    const diskIO = new MacDiskIO(this.diskIO.fileStops);
    if (this.catalogue && state.pendingDiskCalls !== undefined) {
      diskIO.restore(board, calls, this.catalogue, state.pendingDiskCalls);
    }
    if (this.catalogue) {
      diskIO.files.restore(board, calls, this.catalogue,
        state.pendingFileTransfers ?? state.pendingFileReads?.map(({ loads, ...read }) => ({ ...read, sectors: loads })));
      if (state.cachedWrites !== undefined) diskIO.cache.restore(board, state.cachedWrites);
      if (state.fileCreations !== undefined) diskIO.creations.restore(board, state.fileCreations);
      if (state.fileChanges !== undefined) diskIO.changes.restore(board, calls, this.catalogue, state.fileChanges);
    }
    if (state.ejected?.external && !state.hardware.iwm.external) throw new TypeError("Missing external drive for ejected disk.");
    const setAside: Partial<Record<MacDrive, LabDisk>> = {};
    for (const drive of ["internal", "external"] as const) {
      const image = state.setAside?.[drive];
      if (image !== undefined) setAside[drive] = restoredDisk(image.name, null, image);
    }
    this.#disks = {
      internal: restoredDisk(state.diskName, board.iwm.disk, state.ejected?.internal),
      external: restoredDisk(state.externalDiskName ?? null, board.iwm.externalDisk, state.ejected?.external),
    };
    this.#setAside = setAside;
    this.board = board;
    this.clock = new InstructionClock(undefined, macViaHz);
    this.pointer = structuredClone(state.pointer);
    this.events = new MacEventDelivery();
    this.calls = calls;
    this.diskIO = diskIO;
  }
}
