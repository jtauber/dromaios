import { sectorSize, type BbcDrive } from "../../src/machines/6502/bbc-micro/drive.js";
import { dfsCatalogue, dfsFileAt, dfsPosition } from "./bbc-disc.js";

export type BbcSectorStop = "off" | "all" | "changed" | "catalogue" | { sector: number };

export interface BbcSectorWrite {
  readonly sector: number;
  readonly tick: number;
  readonly changes: readonly { index: number; before: number; after: number }[];
  readonly observed: number;
  exportSsd(): Uint8Array;
}

export function matchesSectorWrite(stop: BbcSectorStop, write: BbcSectorWrite) {
  switch (stop) {
    case "off": return false;
    case "all": return true;
    case "changed": return write.changes.length > 0;
    case "catalogue": return write.sector < 2;
    default: return write.sector === stop.sector;
  }
}

export function sectorLabel(sector: number) {
  const pos = dfsPosition(sector * sectorSize);
  return `Sector ${sector} · T${pos.track} S${pos.sector}`;
}

/** A transfer can end early and leave a partial overwrite on the surface.
 * Freeze each completed boundary independently of any later, unfinished record. */
export class BbcSectorWrites {
  #history: BbcSectorWrite[] = [];
  #replaced: number[];

  constructor(drive: BbcDrive, replaced: readonly number[] = []) {
    if (!Array.isArray(replaced) || replaced.length > drive.recorded ||
        replaced.some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
      throw new RangeError("Invalid bytes replaced during an SSD write.");
    }
    this.#replaced = [...replaced];
    drive.sectorWritten = (sector, tick) => {
      const image = drive.image(), changes = [];
      // A checkpoint from before the sector inspector may lack the first bytes.
      const observed = this.#replaced.length;
      for (const [i, before] of this.#replaced.entries()) {
        const index = sectorSize - observed + i, after = image[sector * sectorSize + index]!;
        if (before !== after) changes.push({ index, before, after });
      }
      this.#replaced = [];
      this.#history.unshift({ sector, tick, changes, observed, exportSsd: () => image.slice() });
      if (this.#history.length > 32) this.#history.pop(); // At most 6.25 MiB of SSDs.
    };
  }

  get history(): readonly BbcSectorWrite[] { return this.#history; }
  clear() { this.#history = []; }

  replaceByte(offset: number, previous: number) {
    if (offset % sectorSize === 0) this.#replaced = [];
    this.#replaced.push(previous);
  }
  snapshot(drive: BbcDrive) {
    return drive.recorded && this.#replaced.length ? this.#replaced.slice() : undefined;
  }
}

export function describeSectorWrite(write: BbcSectorWrite) {
  const image = write.exportSsd(), at = write.sector * sectorSize;
  const catalogue = dfsCatalogue(image);
  if (!catalogue) return "No readable DFS catalogue at this write.";
  if (write.sector < 2) {
    const { files, option } = catalogue;
    const role = write.sector === 0 ? "Catalogue names" : "Catalogue attributes";
    const details = [role, `${files.length} files`, `boot option ${option}`];
    const first = write.changes.find(change => change.index >= 8);
    const file = first && files[Math.floor(first.index / 8) - 1];
    if (file) details.push(`${file.name} → sector ${file.start} (${file.length} bytes)`);
    if (option && !files.some(f => f.name.toUpperCase() === "$.!BOOT")) details.push("No $.!BOOT in the active catalogue");
    return details.join(" · ");
  }
  const owner = dfsFileAt(catalogue, at);
  return owner ? `${owner.name} · file offset ${owner.offset} · ${owner.file.length} bytes` : "Data · no unique DFS file at this sector.";
}
