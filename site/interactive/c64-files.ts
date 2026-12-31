import { d64Size, type D64, sectorOffset, type D64Sector } from "../../src/machines/6502/commodore-1541/disk.js";
import { hex } from "./6502-disassembly.js";
import { splitBytes } from "./byte-ranges.js";

/** File offsets include a PRG's load word. Sector offsets include the two link bytes. */
export interface C64Block extends D64Sector {
  readonly imageOffset: number;
  readonly fileOffset: number;
  readonly length: number;
  readonly free: boolean;
}

export interface C64File {
  readonly name: string;
  readonly type: string;
  readonly closed: boolean;
  readonly locked: boolean;
  readonly directory: D64Sector;
  readonly slot: number;
  readonly entryOffset: number;
  readonly first: D64Sector;
  readonly blocks: number;
  readonly chain: C64Block[];
  readonly issues: string[];
  readonly size: number;
  readonly address?: number;
}

export interface C64Directory {
  readonly name: string;
  readonly id: string;
  readonly files: readonly C64File[];
  readonly sectors: readonly D64Sector[];
  readonly warnings: readonly string[];
  readonly image: Uint8Array;
}

const dataBytes = 256 - 2;
export const maxFileOffset = d64Size / 256 * dataBytes - 1;
export const bam = sectorOffset(18, 0);
export function sectorFree(image: Uint8Array, { track, sector }: D64Sector) {
  return !!(image[bam + 4 * track + 1 + (sector >> 3)]! & 1 << (sector & 7));
}
const types = ["DEL", "SEQ", "PRG", "USR", "REL"];

export const sectorLabel = ({ track, sector }: D64Sector) => track + "/" + sector;

// Keep PETSCII outside the printable range distinct, including embedded padding.
export function diskName(bytes: Uint8Array) {
  let end = bytes.length;
  // Some tools leave zeroes after the padding byte.
  let tail = end;
  while (tail && bytes[tail - 1] === 0) tail--;
  if (bytes[tail - 1] === 0xa0) end = tail;
  while (end && bytes[end - 1] === 0xa0) end--;
  return Array.from(bytes.subarray(0, end), value => value >= 32 && value <= 95 && value !== 92
    ? String.fromCharCode(value) : "\\x" + hex(value, 2)).join("");
}

function link(image: Uint8Array, at: number): D64Sector {
  return { track: image[at]!, sector: image[at + 1]! };
}

function location(block: D64Sector) {
  try { return sectorOffset(block.track, block.sector); }
  catch { return undefined; }
}

function fileEntry(image: Uint8Array, directory: D64Sector, slot: number, entryOffset: number,
  reserved: Set<number>, owners: Map<number, string[]>): C64File {
  const flags = image[entryOffset]!, type = types[flags & 7] ?? "Unknown", closed = !!(flags & 128);
  const name = diskName(image.subarray(entryOffset + 3, entryOffset + 19));
  const blocks = image[entryOffset + 28]! | image[entryOffset + 29]! << 8;
  const first = link(image, entryOffset + 1);
  const chain: C64Block[] = [], issues: string[] = [];
  let size = 0, address: number | undefined, block = first;
  if (type === "REL" || type === "Unknown" || type === "DEL") issues.push("Unsupported file organization.");
  if (!first.track && type === "PRG") issues.push("Missing first sector.");
  while (block.track && !issues.length) {
    const start = location(block);
    if (start === undefined || reserved.has(start)) {
      if (closed || !chain.length) issues.push("Invalid link to " + sectorLabel(block));
      break;
    }
    const owner = owners.get(start);
    if (owner) {
      if (!closed) break;
      const problem = (owner === issues ? "Cycle at " : "Shared sector ") + sectorLabel(block);
      if (owner !== issues) owner.push(problem);
      issues.push(problem); break;
    }
    const next = link(image, start);
    // During SAVE a link can point at a sector that still holds unrelated bytes.
    if (!closed && !next.track && !next.sector) break;
    if (!next.track && !next.sector) { issues.push("Missing final byte count."); break; }
    const length = next.track ? dataBytes : next.sector - 1;
    const free = sectorFree(image, block);
    owners.set(start, issues);
    chain.push({ ...block, imageOffset: start, fileOffset: size, length, free });
    if (!size && type === "PRG" && length >= 2) address = image[start + 2]! | image[start + 3]! << 8;
    size += length;
    block = next;
  }
  if (closed && !issues.length) {
    if (blocks !== chain.length) issues.push("Block count disagrees with chain.");
    if (type === "PRG" && address === undefined) issues.push("Missing PRG load address.");
  }
  return { name, type, closed, locked: !!(flags & 64), directory, slot, entryOffset, first, blocks, chain, issues, size, address };
}

export function inspectD64Image(image: Uint8Array): C64Directory {
  const sectors: D64Sector[] = [], warnings: string[] = [], files: C64File[] = [];
  const reserved = new Set([bam]), owners = new Map<number, string[]>();
  let block = link(image, bam);
  if (block.track !== 18 || block.sector !== 1) warnings.push("Unexpected directory pointer in 18/0.");
  else while (block.track) {
    const start = location(block);
    if (start === undefined || reserved.has(start)) {
      warnings.push("Invalid or repeated directory link to " + sectorLabel(block)); break;
    }
    sectors.push(block); reserved.add(start);
    block = link(image, start);
  }
  const entries = [];
  for (const directory of sectors) {
    const base = location(directory)!;
    for (let slot = 0; slot < 8; slot++) {
      const at = base + 32 * slot + 2;
      if (image[at]) entries.push({ directory, slot, at });
    }
  }
  // Closed chains take precedence over leftover links in a file being written.
  // Inspect the same bytes after restore, without relying on a host write log.
  for (const closed of [true, false]) {
    for (const [index, { directory, slot, at }] of entries.entries()) {
      if (!!(image[at]! & 128) === closed) files[index] = fileEntry(image, directory, slot, at, reserved, owners);
    }
  }
  return { image, name: diskName(image.subarray(bam + 144, bam + 160)), id: diskName(image.subarray(bam + 162, bam + 164)),
    sectors, files, warnings };
}

// Mount/restore creates a new disk. A successful gate close replaces lastWrite.
const cache = new WeakMap<D64, { lastWrite?: D64Sector; directory: C64Directory }>();
export function inspectD64(disk: D64) {
  const cached = cache.get(disk);
  if (cached && cached.lastWrite === disk.lastWrite) return cached.directory;
  const directory = inspectD64Image(disk.exportD64());
  cache.set(disk, { lastWrite: disk.lastWrite, directory });
  return directory;
}

export function uniqueFile(directory: C64Directory, name: string) {
  const matches = directory.files.filter(file => file.name === name);
  if (matches.length === 1) return matches[0];
}

function headerSize(file: C64File) { return file.type === "PRG" ? 2 : 0; }

/** A proposed C64 destination, independent of any bytes observed on the bus. */
export function payloadAddress(base: number | undefined, payloadOffset: number | undefined) {
  if (base !== undefined && payloadOffset !== undefined && base + payloadOffset < 0x10000) return base + payloadOffset;
}

export function fileByte(file: C64File, offset: number) {
  if (!Number.isInteger(offset) || offset < 0 || offset >= file.size || file.issues.length) return;
  const block = file.chain[Math.floor(offset / dataBytes)]!;
  const sectorOffset = 2 + offset - block.fileOffset;
  const payload = offset - headerSize(file);
  return { block, sectorOffset, imageOffset: block.imageOffset + sectorOffset,
    payloadOffset: payload >= 0 ? payload : undefined };
}

/** A span stays in one sector and contains either the PRG load word or payload. */
export function fileRange(file: C64File, start: number, length: number) {
  if (!Number.isSafeInteger(length) || length < 1 || !fileByte(file, start)) return [];
  const spans = [];
  for (const part of splitBytes(start, Math.min(length, file.size - start), dataBytes, headerSize(file))) {
    spans.push({ ...part, ...fileByte(file, part.offset)! });
  }
  return spans;
}

/** Sector link bytes and the unused tail of the last sector have no file offset. */
export function fileAt(directory: C64Directory, imageOffset: number) {
  if (!Number.isInteger(imageOffset) || directory.warnings.length) return;
  const sectorOffset = imageOffset % 256, base = imageOffset - sectorOffset;
  if (sectorOffset < 2) return;
  for (const file of directory.files) {
    const block = file.chain.find(b => b.imageOffset === base);
    if (!block) continue;
    if (file.issues.length || sectorOffset - 2 >= block.length || uniqueFile(directory, file.name) !== file) return;
    return { file, offset: block.fileOffset + sectorOffset - 2 };
  }
}

export function readC64File(directory: C64Directory, file: C64File) {
  if (file.issues.length || !file.closed) throw new RangeError("Incomplete file allocation.");
  const data = new Uint8Array(file.size);
  for (const block of file.chain) {
    data.set(directory.image.subarray(block.imageOffset + 2, block.imageOffset + 2 + block.length), block.fileOffset);
  }
  return data;
}
