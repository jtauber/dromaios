import { macViaHz, periodsSinceMacBlank } from "../../src/machines/68000/mac-128k/timing.js";
import { InstructionClock } from "../../src/machines/instruction-clock.js";
import { checkUnsigned } from "../../src/components/validation.js";
import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { powerOnMac128k, stepMac128k, type Mac128k, type MacSoundObserver } from "../../src/machines/68000/mac-128k/board.js";
import { restoreMac128k } from "../../src/machines/68000/mac-128k/checkpoint.js";
import type { MacDrive } from "../../src/machines/68000/mac-128k/floppy.js";
import type { RomFile } from "./rom-file.js";
import type { DataReadObserver } from "../../src/components/cpus/word-memory.js";
import { advanceMacPointer, checkPointer, idlePointer, type MacPointerState } from "./mac128k-pointer.js";
import { MacEventDelivery } from "./mac128k-events.js";
import { MacCallStack, type MacCall } from "./mac128k-call-stack.js";
import type { MacToolboxCatalogue } from "./mac128k-toolbox.js";

interface MacDisk { readonly name: string; readonly bytes: Uint8Array }
interface MountedDisk { readonly name: string; readonly medium: Mac400kDisk }

function restoredDisk(name: string | null, medium: Mac400kDisk | null): MountedDisk | undefined {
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
  /** Only early saves carried an independent VBL timer. Raster position is authoritative. */
  framePhase?: number;
  pointer: MacPointerState;
  /** Observed debugger frames, separate from the hardware snapshot. Older saves omit them. */
  calls?: readonly MacCall[];
}

export class Mac128kSession {
  rom?: RomFile;
  #disks: Partial<Record<MacDrive, MountedDisk>> = {};
  get disk(): MountedDisk | undefined { return this.#disks.internal; }
  diskIn(drive: MacDrive): MountedDisk | undefined { return this.#disks[drive]; }
  board?: Mac128k;
  /** VIA E periods elapsed since the last power-on or checkpoint restore. */
  clock = new InstructionClock(undefined, macViaHz);
  pointer = idlePointer();
  events = new MacEventDelivery();
  calls = new MacCallStack();
  readonly toolbox?: MacToolboxCatalogue;

  constructor(toolbox?: MacToolboxCatalogue) { this.toolbox = toolbox; }

  powerOn(): void {
    if (!this.rom) throw new Error("Load the Macintosh ROM first.");
    this.board = powerOnMac128k(this.rom.image).machine;
    for (const drive of ["internal", "external"] as const) {
      const disk = this.diskIn(drive);
      if (disk) this.board.iwm.insert(disk.medium, drive);
    }
    this.clock = new InstructionClock(undefined, macViaHz);
    this.pointer = idlePointer();
    this.events = new MacEventDelivery();
    this.calls = new MacCallStack();
  }

  mount(disk: MacDisk, drive: MacDrive = "internal"): void {
    const medium = new Mac400kDisk(disk.bytes);
    this.board?.iwm.insert(medium, drive);
    this.#disks[drive] = { name: disk.name, medium };
  }

  eject(drive: MacDrive = "internal"): void {
    this.board?.iwm.eject(drive);
    delete this.#disks[drive];
  }

  step(onDataRead?: DataReadObserver, onSound?: MacSoundObserver) {
    const board = this.board!;
    if (this.pointer.target || this.pointer.edges.length) advanceMacPointer(board, this.pointer, periodsSinceMacBlank(board.raster));
    this.clock.advance(1); // The board ticks the raster and VIA before sampling interrupts.
    const overlay = board.via.overlay();
    const record = stepMac128k(board, onDataRead, onSound);
    if (record.outcome === "halted") throw new Error(`The 68000 halted at $${record.after.pc.toString(16).toUpperCase()}.`);
    this.events.observe(board, record);
    this.calls.observe(board, record, overlay, this.toolbox);
    return record;
  }

  capture(): MacCheckpoint {
    return { version: 1, hardware: this.board!.snapshot(), diskName: this.disk?.name ?? null,
      externalDiskName: this.#disks.external?.name ?? null,
      pointer: structuredClone(this.pointer), calls: this.calls.snapshot() };
  }

  restore(state: MacCheckpoint): void {
    if (!this.rom) throw new Error("Load the Macintosh ROM first.");
    if (state.version !== 1) throw new TypeError("Unknown Macintosh checkpoint version.");
    if (state.framePhase !== undefined) checkUnsigned("Legacy Macintosh frame phase", state.framePhase, 9999);
    checkPointer(state.pointer);
    const calls = new MacCallStack(state.calls);
    const board = restoreMac128k(this.rom.image, state.hardware);
    this.#disks = {
      internal: restoredDisk(state.diskName, board.iwm.disk),
      external: restoredDisk(state.externalDiskName ?? null, board.iwm.externalDisk),
    };
    this.board = board;
    this.clock = new InstructionClock(undefined, macViaHz);
    this.pointer = structuredClone(state.pointer);
    this.events = new MacEventDelivery();
    this.calls = calls;
  }
}
