import { sectorOffset, trackLayout, type D64, type D64Commit, type D64Sector } from "../../src/machines/6502/commodore-1541/disk.js";
import { bam, inspectD64Image, sectorFree, sectorLabel, type C64File } from "./c64-files.js";

export type C64SectorStop = "off" | "all" | "changed" | D64Sector;

export interface C64SectorWrite extends D64Commit {
  readonly pc: number;
  readonly clock: number;
  readonly changes: readonly number[];
}

export function matchesSectorWrite(stop: C64SectorStop, write: C64SectorWrite) {
  return typeof stop === "object" ? stop.track === write.block.track && stop.sector === write.block.sector
    : stop === "all" || stop === "changed" && write.changes.length > 0;
}

/** Record accepted GCR data fields independently of the 1541 DOS job queue. */
export class C64SectorWrites {
  #history: C64SectorWrite[] = [];
  #disk?: D64;
  get history(): readonly C64SectorWrite[] { return this.#history; }
  clear() { this.#history = []; this.#disk = undefined; }

  record(disk: D64, pc: number, clock: number) {
    const field = disk.lastCommit;
    if (!field) return;
    const last = this.#history[0];
    if (last?.block === field.block) return;
    if (disk !== this.#disk || last && last.number + 1 !== field.number) this.clear();
    this.#disk = disk;
    const changes = [];
    for (const [i, byte] of field.before.entries()) if (byte !== field.after[i]) changes.push(i);
    const write = { ...field, clock, pc, changes };
    this.#history.unshift(write);
    if (this.#history.length > 128) this.#history.pop();
    return write;
  }

  /** Rewind a private copy, including repeated writes to the same directory sector. */
  imageAfter(disk: D64, write: C64SectorWrite) {
    if (disk !== this.#disk || disk.lastWrite !== this.#history[0]?.block) return;
    const index = this.#history.indexOf(write);
    if (index < 0) return;
    const image = disk.exportD64();
    for (const newer of this.#history.slice(0, index)) {
      image.set(newer.before, sectorOffset(newer.block.track, newer.block.sector));
    }
    return image;
  }
}

function describe(file?: C64File) {
  if (!file) return "unused";
  return `${file.name} · ${file.closed ? "closed" : "open"} ${file.type} · ${sectorLabel(file.first)}`;
}

function allocationChanges(before: Uint8Array, after: Uint8Array) {
  const details = [];
  for (let track = 1; track <= 35; track++) {
    const at = bam + 4 * track;
    const changes = [];
    if (before[at] !== after[at]) changes.push(`${before[at]} → ${after[at]} free`);
    for (let sector = 0; sector < trackLayout(track)!.sectors; sector++) {
      const block = { track, sector }, free = sectorFree(after, block);
      if (free !== sectorFree(before, block)) changes.push(`${sectorLabel(block)} ${free ? "freed" : "allocated"}`);
    }
    if (changes.length) details.push(`Track ${track} · ${changes.join(" · ")}`);
  }
  return details;
}

/** The data can be complete while its name is still open, or closed while the BAM calls it free. */
export function inspectC64SectorWrite(write: C64SectorWrite, image: Uint8Array) {
  const { track, sector } = write.block;
  const offset = sectorOffset(track, sector), directory = inspectD64Image(image);
  const previous = image.slice();
  previous.set(write.before, offset);
  const details: string[] = [];
  const warnings = [...directory.warnings];
  const isDirectory = directory.sectors.some(s => s.track === track && s.sector === sector);
  const role = offset === bam ? "Block availability map" : isDirectory ? "Directory" : "Data";
  if (offset === bam) details.push(...allocationChanges(previous, image));
  if (isDirectory) {
    const prior = inspectD64Image(previous);
    for (const slot of new Set(write.changes.filter(i => i % 32 >= 2).map(i => Math.floor(i / 32)))) {
      const matches = (file: C64File) => file.entryOffset === offset + slot * 32 + 2;
      details.push(`Slot ${slot} · ${describe(prior.files.find(matches))} → ${describe(directory.files.find(matches))}`);
    }
  }
  for (const file of directory.files) {
    const data = file.chain.find(block => block.imageOffset === offset);
    if (data) details.push(`${describe(file)} · ${data.length} file bytes in this sector`);
    if (!file.closed) warnings.push(`${file.name} is still open.`);
    for (const block of file.chain) {
      if (block.free) warnings.push(`${file.name} uses ${sectorLabel(block)}, still free in the BAM.`);
    }
    for (const issue of file.issues) warnings.push(`${file.name} · ${issue}`);
  }
  return { role, offset, details, warnings };
}
