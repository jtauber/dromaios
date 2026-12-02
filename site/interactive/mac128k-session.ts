import { checkUnsigned } from "../../src/components/validation.js";
import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { powerOnMac128k, stepMac128k, type Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { restoreMac128k } from "../../src/machines/68000/mac-128k/checkpoint.js";
import type { RomFile } from "./rom-file.js";
import { advanceMacPointer, checkPointer, idlePointer, type MacPointerState } from "./mac128k-pointer.js";

interface MacDisk { readonly name: string; readonly bytes: Uint8Array }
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
  framePhase: number;
  pointer: MacPointerState;
}

export class Mac128kSession {
  rom?: RomFile;
  disk?: MacDisk;
  board?: Mac128k;
  pointer = idlePointer();
  #phase = 0;

  powerOn(): void {
    if (!this.rom) throw new Error("Load the Macintosh ROM first.");
    this.board = powerOnMac128k(this.rom.image, this.disk?.bytes).machine;
    this.#phase = 0;
    this.pointer = idlePointer();
  }

  mount(disk: MacDisk): void {
    this.board?.iwm.mount(disk.bytes);
    this.disk = disk;
  }

  eject(): void {
    this.board?.iwm.eject();
    this.disk = undefined;
  }

  step() {
    const board = this.board!;
    this.#phase = (this.#phase + 1) % 10_000;
    if (this.pointer.target || this.pointer.edges.length) advanceMacPointer(board, this.pointer, this.#phase);
    if (!this.#phase) board.via.verticalBlank();
    const record = stepMac128k(board);
    if (record.outcome === "halted") throw new Error(`The 68000 halted at $${record.after.pc.toString(16).toUpperCase()}.`);
    return record;
  }

  capture(): MacCheckpoint {
    return { version: 1, hardware: this.board!.snapshot(), diskName: this.disk?.name ?? null,
      framePhase: this.#phase, pointer: structuredClone(this.pointer) };
  }

  restore(state: MacCheckpoint): void {
    if (!this.rom) throw new Error("Load the Macintosh ROM first.");
    if (state.version !== 1) throw new TypeError("Unknown Macintosh checkpoint version.");
    checkUnsigned("Macintosh frame phase", state.framePhase, 9999);
    checkPointer(state.pointer);
    const bytes = state.hardware.iwm.disk;
    if ((state.diskName === null) !== (bytes === null) ||
      (state.diskName !== null && (typeof state.diskName !== "string" || state.diskName.length > 1024))) {
      throw new TypeError("Invalid checkpoint disk name.");
    }
    const board = restoreMac128k(this.rom.image, state.hardware);
    this.disk = bytes ? { name: state.diskName!, bytes: Uint8Array.from(bytes) } : undefined;
    this.board = board;
    this.pointer = structuredClone(state.pointer);
    this.#phase = state.framePhase;
  }
}
