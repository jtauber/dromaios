import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { checkUnsigned } from "../../src/components/validation.js";
import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { intersectBytes } from "./byte-ranges.js";
import type { DiskRequest } from "./mac128k-disk-io.js";
import { macFileLocation, type MacFileByte } from "./mac128k-file-stops.js";
import { macFileCache, macFileVolume, type MacFileTransfer } from "./mac128k-file-transfers.js";
import { mountedMacDisk } from "./mac128k-inspection.js";
import { inspectMfs } from "./mfs.js";

/** Only the bytes still awaiting a sector write need to outlive the File Manager history. */
export interface CachedWrite {
  readonly start: MacFileByte;
  readonly imageOffset: number;
  readonly caller: number;
  readonly source: number;
  readonly cache: number;
  readonly vcb: number;
  readonly bytes: readonly number[];
  readonly previous: readonly number[];
}
type Buffered = CachedWrite & { readonly medium: Mac400kDisk };

function stillBuffered(board: Mac128k, write: Buffered) {
  const { start, medium, vcb, imageOffset, cache, bytes } = write;
  if (mountedMacDisk(board, start.drive) !== medium) return false;
  const volume = macFileVolume(board, vcb);
  if (volume?.drive !== start.drive || volume.created !== start.created || volume.volume !== start.volume) return false;
  const tag = macFileCache(board, vcb);
  return tag?.dirty && tag.sector === Math.floor(imageOffset / 512) && tag.buffer + imageOffset % 512 === cache
    && bytes.every((value, i) => board.ram.read(cache + i) === value);
}

function stillOwned(medium: Mac400kDisk, write: CachedWrite) {
  try {
    const volume = inspectMfs(medium.snapshot());
    const last = write.bytes.length - 1;
    return macFileLocation(volume, write.start) === write.imageOffset
      && macFileLocation(volume, { ...write.start, offset: write.start.offset + last }) === write.imageOffset + last;
  } catch { return false; }
}

export class MacCacheWrites {
  #pending: Buffered[] = [];

  pending(board: Mac128k) {
    return this.#pending.filter(write => stillBuffered(board, write));
  }

  remember(board: Mac128k, file: MacFileTransfer) {
    if (file.operation !== "_Write") return;
    this.#pending = this.pending(board);
    for (const range of file.ranges) {
      const { address, cached, imageOffset, length, forkOffset } = range;
      // A replacement invalidates the provenance of the earlier copy even if the bytes agree.
      this.#pending = this.#pending.filter(old => old.medium !== file.medium
        || !intersectBytes(old.imageOffset, old.bytes.length, imageOffset, length));
      if (!range.dirty || cached === undefined) continue;
      const bytes = Array.from({ length }, (_, i) => board.ram.read(address + i));
      if (!bytes.every((value, i) => board.ram.read(cached + i) === value)) continue;
      this.#pending.push({ start: { ...file.start, offset: forkOffset }, medium: file.medium,
        caller: file.caller, source: address, cache: cached, vcb: file.vcb, imageOffset, bytes,
        previous: file.medium.snapshot().slice(imageOffset, imageOffset + length) });
    }
  }

  /** Match the actual driver buffer and the exported bytes, even if the file has since closed. */
  complete(board: Mac128k, request: DiskRequest, status: number, count: number): CachedWrite[] {
    const { call, medium, drive, offset, buffer } = request;
    if (!this.#pending.length || !medium || status || count !== request.requested) return [];
    const flushed: CachedWrite[] = [];
    this.#pending = this.pending(board).filter(write => {
      const delta = write.imageOffset - offset;
      if (medium !== write.medium || drive !== write.start.drive || delta < 0
        || delta + write.bytes.length > count || buffer + delta !== write.cache) return true;
      if (call.opcode === 0xa403 && stillOwned(medium, write)) {
        const { medium: disk, ...edit } = write;
        const image = disk.snapshot();
        if (edit.bytes.every((byte, i) => image[edit.imageOffset + i] === byte)) flushed.push(edit);
      }
      return false;
    });
    return flushed;
  }

  snapshot(board: Mac128k): CachedWrite[] {
    return this.pending(board).filter(write => stillOwned(write.medium, write))
      .map(({ medium, ...write }) => structuredClone(write));
  }

  restore(board: Mac128k, saved: readonly CachedWrite[]) {
    if (!Array.isArray(saved) || saved.length > 1024) throw new TypeError("Invalid cached Macintosh writes.");
    const restored: Buffered[] = [];
    for (const write of saved) {
      const { start, bytes, previous, imageOffset } = write;
      if (!start || !["internal", "external"].includes(start.drive) || !["data", "resource"].includes(start.fork)
        || !Array.isArray(bytes) || !bytes.length || !Array.isArray(previous) || previous.length !== bytes.length
        || imageOffset % 512 + bytes.length > 512) throw new TypeError("Invalid cached Macintosh write.");
      checkUnsigned("Cached fork offset", start.offset, Mac400kDisk.size - bytes.length);
      checkUnsigned("Cached image offset", imageOffset, Mac400kDisk.size - bytes.length);
      checkUnsigned("Cached write caller", write.caller, 0xffffffff);
      checkUnsigned("Cached write source", write.source, board.ram.size - bytes.length);
      checkUnsigned("Cached write volume", write.vcb, board.ram.size - 88);
      for (const byte of previous) checkUnsigned("Previous disk byte", byte, 0xff);
      const medium = mountedMacDisk(board, start.drive);
      if (!medium || !stillOwned(medium, write) || !stillBuffered(board, { ...write, medium })
        || restored.some(old => old.medium === medium && intersectBytes(old.imageOffset, old.bytes.length, imageOffset, bytes.length))) {
        throw new TypeError("The cached Macintosh write does not match the mounted disk and RAM.");
      }
      restored.push({ ...structuredClone(write), medium });
    }
    this.#pending = restored;
  }
}
