import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { checkUnsigned } from "../../src/components/validation.js";
import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacDrive } from "../../src/machines/68000/mac-128k/floppy.js";
import type { DiskRequest } from "./mac128k-disk-io.js";
import type { MacFileChange } from "./mac128k-file-changes.js";
import type { MacBlockWatch, MacFileIdentity, createMacFileStops } from "./mac128k-file-stops.js";
import { macFileCache, mfsWithOpenForks, openVolumeForks, volumeFor } from "./mac128k-file-transfers.js";
import { mountedMacDisk, ramPointer } from "./mac128k-inspection.js";
import { inspectMfs } from "./mfs.js";

type Volume = ReturnType<typeof inspectMfs>;
type Stops = ReturnType<typeof createMacFileStops>;
type Fork = "data" | "resource";
export interface ReleasedBlock {
  file: MacFileIdentity;
  block: number;
  fork: Fork;
  offset: number;
  length: number;
  bytes: number[];
}
type BlockEvent = { drive: MacDrive; block: number; pc: number } & (
  { action: "released" | "allocated"; file: MacFileIdentity; fork: Fork }
  | { action: "written"; sector: number }
);

function sameVolume(a: MacBlockWatch, b: Pick<MacFileIdentity, "drive" | "volume" | "created">) {
  return a.drive === b.drive && a.volume === b.volume && a.created === b.created;
}

/** Resolve the same block through the ROM's map, directory cache and open fork records. */
export function liveMacBlock(board: Mac128k, drive: MacDrive, disk: Volume, block: number) {
  const medium = mountedMacDisk(board, drive);
  const mounted = volumeFor(board, drive === "internal" ? 1 : 2);
  if (!medium || !mounted || mounted.volume !== disk.name || mounted.created !== disk.created) return;
  const { vcb } = mounted;
  const open = openVolumeForks(board, vcb);
  const volume = mfsWithOpenForks(board, medium, vcb, open);
  if (!volume || volume.name !== disk.name || volume.created !== disk.created
    || volume.blockSize !== disk.blockSize || volume.firstSector !== disk.firstSector || volume.blockCount !== disk.blockCount) return;
  const allocation = volume.allocation(block);
  if (!allocation) return;
  const { owner, sector, mapIndex } = allocation;
  const record = owner && open.find(f => f.number === owner.file.number && f.fork === owner.fork)?.record;
  const cache = macFileCache(board, vcb);
  const buffered = cache?.dirty && cache.sector >= sector && cache.sector < sector + disk.blockSize / 512 ? cache : undefined;
  return { allocation, map: ramPointer(board, vcb + 80) + mapIndex, record, buffered };
}

/** The old logical end bounds the evidence. Padding in the released block was never part of that fork. */
export function compareReleasedBlock(old: ReleasedBlock, bytes: Uint8Array, used: number) {
  const start = Math.min(used, old.length);
  let unchanged = 0;
  for (let i = start; i < old.length; i++) if (bytes[i] === old.bytes[i]) unchanged++;
  return { start, length: old.length - start, unchanged };
}

/** Ownership changes are verified at File Manager return. A sector changes at the IWM's write gate. */
export class MacBlockWatches {
  hit?: BlockEvent;
  readonly #released = new WeakMap<Mac400kDisk, Map<number, ReleasedBlock>>();
  constructor(readonly stops: Stops) {}

  watches(file: Pick<MacFileIdentity, "drive" | "volume" | "created">) {
    return this.stops.blocks.filter(point => sameVolume(point, file));
  }

  released(medium: Mac400kDisk, block: number) { return this.#released.get(medium)?.get(block); }

  #remember(medium: Mac400kDisk, sample: ReleasedBlock) {
    const samples = this.#released.get(medium) ?? new Map<number, ReleasedBlock>();
    samples.set(sample.block, sample);
    this.#released.set(medium, samples);
  }

  change(medium: Mac400kDisk, change: MacFileChange, volume: Volume) {
    const { pc, file, before, after } = change;
    if (!before) return;
    for (const { block } of this.watches(file)) {
      const allocation = volume.allocation(block);
      if (!allocation || allocation.problem) continue;
      for (const fork of ["data", "resource"] as const) {
        const index = before[fork].blocks.indexOf(block);
        if (index >= 0 && volume.isFree(block)) {
          const offset = index * volume.blockSize;
          const length = Math.max(0, Math.min(volume.blockSize, before[fork].length - offset));
          this.#remember(medium, { file, block, fork, offset, length, bytes: Array.from(allocation.bytes()) });
          this.hit ??= { drive: file.drive, pc, action: "released", block, file, fork };
        } else if (change.freeBefore?.includes(block) && after?.[fork].blocks.includes(block)) {
          this.hit ??= { drive: file.drive, pc, action: "allocated", block, file, fork };
        }
      }
    }
  }

  sector(board: Mac128k, request: DiskRequest, sector: number, pc: number) {
    const { medium, drive, offset, requested } = request;
    if (!this.stops.blocks.length || !medium || request.call.opcode !== 0xa403 || mountedMacDisk(board, drive) !== medium
      || sector * 512 < offset || (sector + 1) * 512 > offset + requested) return;
    let disk: Volume;
    try { disk = inspectMfs(medium.snapshot()); }
    catch { return; }
    const block = disk.blockAt(sector * 512);
    if (block !== undefined && this.stops.blocks.some(p => p.block === block && p.drive === drive
      && p.volume === disk.name && p.created === disk.created)) this.hit = { drive, block, pc, sector, action: "written" };
  }

  snapshot(board: Mac128k) {
    const samples: ReleasedBlock[] = [];
    for (const drive of ["internal", "external"] as const) {
      const medium = mountedMacDisk(board, drive);
      if (medium) for (const sample of this.#released.get(medium)?.values() ?? []) {
        if (this.watches(sample.file).some(p => p.block === sample.block)) samples.push(sample);
      }
    }
    return samples.length ? structuredClone(samples) : undefined;
  }

  restore(board: Mac128k, samples: ReleasedBlock[]) {
    if (!Array.isArray(samples) || samples.length > 64) throw new TypeError("Invalid MFS block history.");
    for (const sample of samples) {
      const { file, block, fork, bytes, offset, length } = sample;
      const medium = mountedMacDisk(board, file.drive);
      const volume = medium && inspectMfs(medium.snapshot());
      if (!medium || !volume || !["internal", "external"].includes(file.drive) || volume.name !== file.volume
        || volume.created !== file.created || !volume.allocation(block) || this.released(medium, block)
        || !["data", "resource"].includes(fork) || typeof file.name !== "string" || !file.name || file.name.length > 255
        || !Array.isArray(bytes) || bytes.length !== volume.blockSize || offset % volume.blockSize !== 0 || !file.number) {
        throw new TypeError("Invalid MFS block release.");
      }
      checkUnsigned("MFS file number", file.number, 0xffffffff);
      checkUnsigned("Released fork offset", offset, Mac400kDisk.size - volume.blockSize);
      checkUnsigned("Released fork length", length, volume.blockSize);
      for (const byte of bytes) checkUnsigned("Released byte", byte, 255);
      this.#remember(medium, structuredClone(sample));
    }
  }
}
