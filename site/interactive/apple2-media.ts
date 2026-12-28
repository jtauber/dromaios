import { Dos33Disk } from "../../src/components/devices/dos33-disk.js";
import type { RomIdentity } from "../../src/machines/rom-image.js";
import { prodosSector } from "./prodos-catalogue.js";
import { readRomFile, sha256 } from "./rom-file.js";
import type { RomContainer, RomFile } from "./rom-file.js";

interface LocalFile {
  readonly name: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}
export interface Apple2Media extends RomContainer {
  readonly bootstrap: RomContainer;
  readonly disk: { readonly bytes: number; readonly sha256: string };
}
export interface Apple2RomFile extends RomFile { readonly bootstrap?: readonly number[] }
export type Apple2DiskMode = "system-master" | "read-only" | "writable-copy";

/** The verified container supplies both motherboard firmware and the slot-6 bootstrap. */
export async function readApple2Rom(file: LocalFile, expected: RomIdentity, media: Apple2Media): Promise<Apple2RomFile> {
  // Reuse the same read for container validation and extraction.
  let buffer: Promise<ArrayBuffer> | undefined;
  const arrayBuffer = () => buffer ??= file.arrayBuffer();
  const rom = await readRomFile({ name: file.name, size: file.size, arrayBuffer }, expected, media);
  if (file.size === expected.size) return rom;
  const { bytes, offset, sha256: hash } = media.bootstrap;
  if (bytes !== 256 || !Number.isSafeInteger(offset) || offset < 0 || offset + bytes > media.bytes) {
    throw new Error("Invalid Disk II bootstrap layout.");
  }
  const bootstrap = new Uint8Array(await arrayBuffer()).slice(offset, offset + bytes);
  if (await sha256(bootstrap) !== hash) throw new Error("Disk II bootstrap does not match its declared identity.");
  return { ...rom, bootstrap: Object.freeze(Array.from(bootstrap)) };
}

/** The classroom verifies the System Master. Disk II always sees DOS sector order. */
export async function readApple2Disk(file: LocalFile, expected: Apple2Media["disk"], mode: Apple2DiskMode = "system-master") {
  if (file.size !== Dos33Disk.size) throw new Error("Choose a 143,360-byte .dsk, .do or .po image.");
  const image = new Uint8Array(await file.arrayBuffer());
  if (image.length !== file.size) throw new Error("Incomplete disk image.");
  const bytes = apple2DiskExtension(file.name) === ".po" ? reorder(image, true) : image;
  const systemMaster = bytes.length === expected.bytes && await sha256(bytes) === expected.sha256;
  if (mode === "system-master" && !systemMaster) throw new Error("Disk does not match the selected DOS 3.3 System Master.");
  return { name: file.name, disk: new Dos33Disk(bytes, { writable: mode === "writable-copy" }), systemMaster };
}

export function apple2DiskExtension(name: string) {
  return /\.po$/i.test(name) ? ".po" : ".dsk";
}

export function exportApple2Disk(name: string, sectors: Uint8Array): Uint8Array {
  return apple2DiskExtension(name) === ".po" ? reorder(sectors, false) : sectors;
}

// A .po stores both halves of each block together. Only the image boundary
// changes order, so the controller, snapshots and sector tools share one map.
function reorder(bytes: Uint8Array, fromBlocks: boolean) {
  const result = new Uint8Array(bytes.length);
  for (let half = 0; half < 560; half++) {
    const linear = half * 256, dos = prodosSector(half >> 1, half & 1) * 256;
    const source = fromBlocks ? linear : dos;
    result.set(bytes.subarray(source, source + 256), fromBlocks ? dos : linear);
  }
  return result;
}
