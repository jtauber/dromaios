import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { DiskRequest } from "./mac128k-disk-io.js";
import { mountedMacDisk } from "./mac128k-inspection.js";
import { inspectMfs } from "./mfs.js";

export interface MacSectorWrite {
  readonly request: DiskRequest;
  readonly field: NonNullable<DiskRequest["lastWrite"]>;
  readonly buffer: number;
  readonly pc: number;
}

/** One asynchronous Sony request can commit several sectors, in rotational order. */
export class MacSectorWrites {
  #recent: MacSectorWrite[] = [];
  get recent(): readonly MacSectorWrite[] { return this.#recent; }
  committed?: MacSectorWrite;

  record(board: Mac128k, request: DiskRequest, field: MacSectorWrite["field"], pc: number) {
    const { medium, drive, offset, requested, buffer } = request;
    const index = field.sector * 512 - offset;
    if (request.call.opcode !== 0xa403 || !medium || mountedMacDisk(board, drive) !== medium
      || index < 0 || index + 512 > requested || field === this.committed?.field) return;
    this.committed = { request, field, buffer: buffer + index, pc };
    this.#recent.unshift(this.committed);
    if (this.#recent.length > 32) this.#recent.pop();
  }

  /** Undo later writes on a private copy. Never bridge a missing field or a disk exchange. */
  imageAfter(board: Mac128k, write: MacSectorWrite) {
    const { medium, drive } = write.request;
    if (!medium || mountedMacDisk(board, drive) !== medium) return;
    let number = medium.lastWrite?.number;
    const image = medium.exportImage();
    for (const entry of this.#recent) {
      if (entry.request.medium !== medium) continue;
      if (entry.field.number !== number) return;
      if (entry === write) return image;
      image.set(entry.field.before, entry.field.sector * 512);
      number--;
    }
  }
}

export function matchesSectorWrite(write: MacSectorWrite, mode: string, sector: number) {
  return mode === "all" || (mode === "flush" && !!write.request.flush)
    || (mode === "sector" && write.field.sector === sector);
}

/** Interpret the directory and packed map as they stood at this write, even during replacement. */
export function inspectSectorWrite({ field }: MacSectorWrite, image: Uint8Array) {
  const offset = field.sector * 512;
  const changes = [];
  for (const [i, before] of field.before.entries()) {
    const after = image[offset + i]!;
    if (before !== after) changes.push({ offset: offset + i, before, after });
  }
  let volume;
  try { volume = inspectMfs(image); }
  catch { return { role: "Disk sector", changes }; }
  const block = volume.blockAt(offset);
  if (block !== undefined) return { role: `Allocation block ${block}`, changes };
  if (offset >= volume.directory && offset < volume.directoryEnd) return { role: "Directory", changes };
  if (field.sector < 2 || offset >= volume.mapEnd) return { role: field.sector < 2 ? "Boot" : "Disk sector", changes };

  const role = field.sector === 2 ? "Volume header and map" : "Allocation map";
  const prior = Uint8Array.from(image);
  prior.set(field.before, offset);
  let old;
  try { old = inspectMfs(prior); }
  catch { return { role, changes }; }
  const updates: string[] = [];
  function compare(name: string, before: number, after: number) {
    if (before !== after) updates.push(`${name} ${before} → ${after}`);
  }
  compare("Next file", old.nextFile, volume.nextFile);
  compare("Free blocks", old.freeBlocks, volume.freeBlocks);
  for (let b = 2; b < Math.min(old.blockCount, volume.blockCount) + 2; b++) {
    compare(`Link ${b}`, old.allocation(b)!.link, volume.allocation(b)!.link);
  }
  return { role, changes, updates };
}
