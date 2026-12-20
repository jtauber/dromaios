import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { liveResourceMaps, type MacResourceKey } from "./mac-resources.js";
import { macOpenFile } from "./mac128k-file-manager.js";
import { macRamOffset, ramLong, ramPointer, ramText, ramWord } from "./mac128k-inspection.js";

export type MacZone = "application" | "system";
const zonePointers = { application: 0x02aa, system: 0x02a6 };
const zoneHeader = 52, blockHeader = 8, minimumBlock = 12;

interface ZoneBounds {
  readonly base: number;
  readonly first: number;
  readonly limit: number;
}

export interface MacHeapBlock {
  readonly header: number;
  readonly size: number;
  readonly kind: "free" | "fixed" | "relocatable";
  readonly data: number;
  readonly length: number;
  readonly handle?: number;
  readonly master?: ReturnType<typeof masterPointer>;
}

export function masterPointer(value: number) {
  return { value, target: value & 0xffffff,
    locked: !!(value & 0x80000000), purgeable: !!(value & 0x40000000), resource: !!(value & 0x20000000) };
}

function zoneBounds(board: Mac128k, zone: MacZone): ZoneBounds | undefined {
  if (board.via.overlay()) return;
  const base = ramPointer(board, zonePointers[zone]);
  if (!base) return;
  if (base % 2 || base + zoneHeader > board.ram.size) throw new RangeError("Invalid heap zone pointer.");
  const first = base + zoneHeader, limit = ramPointer(board, base);
  if (limit % 2 || limit < first || limit + minimumBlock > board.ram.size || ramLong(board, limit) !== minimumBlock) {
    throw new RangeError("Heap trailer unavailable. The zone may be changing.");
  }
  return { base, first, limit };
}

function readBlock(board: Mac128k, header: number, { base, first, limit }: ZoneBounds): MacHeapBlock {
  const fields = ramLong(board, header), tag = fields >>> 24, size = fields & 0xffffff;
  const kind = (["free", "fixed", "relocatable"] as const)[tag >>> 6];
  const data = header + blockHeader, length = size - blockHeader - (tag & 15);
  if (!kind || size < minimumBlock || size % 2 || header + size > limit || length < 0) {
    throw new RangeError("Incomplete block chain. Step past the heap update and inspect again.");
  }
  if (kind !== "relocatable") return { header, size, kind, data, length };
  // The header stores a zone-relative handle. During a move the master can still point at the old copy.
  const handle = base + ramLong(board, header + 4);
  if (handle % 2 || handle < first + blockHeader || handle + 4 > limit) {
    throw new RangeError("A relative handle is outside its heap zone.");
  }
  return { header, size, kind, data, length, handle, master: masterPointer(ramLong(board, handle)) };
}

/** During compaction the destination header can be valid before the rest of the chain is walkable. */
export function heapBlockMatches(board: Mac128k, handle: number, data: number): boolean {
  const header = data - blockHeader;
  for (const zone of ["application", "system"] as const) {
    const bounds = zoneBounds(board, zone);
    if (bounds && header >= bounds.first && header + minimumBlock <= bounds.limit) {
      return readBlock(board, header, bounds).handle === handle;
    }
  }
  return false;
}

/** Walk the original ROM's 24-bit heap, stopping just before the trailer at bkLim. */
export function inspectMacHeap(board: Mac128k, zone: MacZone) {
  const bounds = zoneBounds(board, zone);
  if (!bounds) return;
  const { base, first, limit } = bounds;
  const blocks: MacHeapBlock[] = [];
  let free = 0, largest = 0;
  for (let header = first; header < limit;) {
    const block = readBlock(board, header, bounds);
    if (block.kind === "free") { free += block.size; largest = Math.max(largest, block.size); }
    blocks.push(block);
    header += block.size;
  }
  return { base, limit, blocks, free, largest, current: ramPointer(board, 0x0118) === base };
}

export interface HeapResourceIdentity extends MacResourceKey {
  readonly file: string;
  readonly ref: number;
}

export interface HeapResource extends HeapResourceIdentity {
  readonly slot: number;
  readonly handle: number;
}

export const heapResourceLabel = (r: HeapResourceIdentity) => `${r.file} / ${r.type.trimEnd()} ${r.id}`;
export const heapResourceKey = (r: HeapResourceIdentity) => `${r.ref}:${heapResourceLabel(r)}`;

/** A map can itself move. Report the longwords that locate it to an active resource watch. */
export function heapResources(board: Mac128k, watch?: (address: number) => void): HeapResource[] {
  if (board.via.overlay()) return [];
  watch?.(0x0a50); // TopMapHndl
  watch?.(0x0a54); // SysMapHndl
  watch?.(0x0900); // CurApRefNum
  const entries: HeapResource[] = [];
  for (const map of liveResourceMaps(board.ram)) {
    if (watch) {
      const base = ramPointer(board, map.handle);
      watch(map.handle);
      watch(base + 16); // Next map
      watch(base + 20); // File reference and attributes
      watch(base + 24); // Type and name list offsets
    }
    const { ref } = map;
    let file = `File ref ${ref}`;
    if (map.handle === ramPointer(board, 0x0a54)) file = "System";
    else if (ref === ramWord(board, 0x0900) && board.ram.read(0x910) <= 31) {
      file = ramText(board, 0x911, board.ram.read(0x910)) || file;
    }
    for (const [type, group] of map.types) {
      for (const [id, entry] of group.resources) entries.push({ file, ref, type, id, ...entry });
    }
  }
  return entries;
}

/** Match the mounted volume and file even when several open maps define the same type and ID. */
export function heapResourceFile(board: Mac128k, entry: HeapResource) {
  const open = macOpenFile(board, entry.ref);
  if (!open?.volume || macRamOffset(board, open.volume, 74) === undefined) return;
  const drive = ramWord(board, open.volume + 72);
  if (drive === 1 || drive === 2) return { drive, number: open.number };
}

export function diskHeapResource(board: Mac128k, drive: 1 | 2, fileNumber: number, key: MacResourceKey) {
  return heapResources(board).find(entry => {
    if (entry.type !== key.type || entry.id !== key.id) return false;
    const file = heapResourceFile(board, entry);
    return file?.drive === drive && file.number === fileNumber;
  });
}
