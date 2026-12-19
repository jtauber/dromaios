import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { liveResourceMaps, type MacResourceKey } from "./mac-resources.js";
import { macOpenFile } from "./mac128k-file-manager.js";
import { macRamOffset, ramLong, ramPointer, ramText, ramWord } from "./mac128k-inspection.js";

export type MacZone = "application" | "system";
const zonePointers = { application: 0x02aa, system: 0x02a6 };
const zoneHeader = 52, blockHeader = 8, minimumBlock = 12;

export interface MacHeapBlock {
  readonly header: number;
  readonly size: number;
  readonly kind: "free" | "fixed" | "relocatable";
  readonly data: number;
  readonly length: number;
  readonly handle?: number;
  readonly master?: ReturnType<typeof masterPointer>;
}

function masterPointer(value: number) {
  return { value, target: value & 0xffffff,
    locked: !!(value & 0x80000000), purgeable: !!(value & 0x40000000), resource: !!(value & 0x20000000) };
}

/** Walk the original ROM's 24-bit heap, stopping just before the trailer at bkLim. */
export function inspectMacHeap(board: Mac128k, zone: MacZone) {
  if (board.via.overlay()) return;
  const base = ramPointer(board, zonePointers[zone]);
  if (!base) return;
  if (base % 2 || base + zoneHeader > board.ram.size) throw new RangeError("Invalid heap zone pointer.");
  const first = base + zoneHeader, limit = ramPointer(board, base);
  if (limit % 2 || limit < first || limit + minimumBlock > board.ram.size || ramLong(board, limit) !== minimumBlock) {
    throw new RangeError("Heap trailer unavailable. The zone may be changing.");
  }
  const blocks: MacHeapBlock[] = [];
  let free = 0, largest = 0;
  for (let header = first; header < limit;) {
    const fields = ramLong(board, header), tag = fields >>> 24, size = fields & 0xffffff;
    const kind = (["free", "fixed", "relocatable"] as const)[tag >>> 6];
    const data = header + blockHeader, length = size - blockHeader - (tag & 15);
    if (!kind || size < minimumBlock || size % 2 || header + size > limit || length < 0) {
      throw new RangeError("Incomplete block chain. Step past the heap update and inspect again.");
    }
    if (kind === "relocatable") {
      // The header stores a zone-relative handle. During a move the master can still point at the old copy.
      const handle = base + ramLong(board, header + 4);
      if (handle % 2 || handle < first + blockHeader || handle + 4 > limit) {
        throw new RangeError("A relative handle is outside its heap zone.");
      }
      blocks.push({ header, size, kind, data, length, handle, master: masterPointer(ramLong(board, handle)) });
    } else {
      if (kind === "free") { free += size; largest = Math.max(largest, size); }
      blocks.push({ header, size, kind, data, length });
    }
    header += size;
  }
  return { base, limit, blocks, free, largest, current: ramPointer(board, 0x0118) === base };
}

export interface HeapResource extends MacResourceKey {
  readonly file: string;
  readonly ref: number;
  readonly slot: number;
  readonly handle: number;
}

/** Resolve the reference afresh on each pause. A released handle can be reused by an unrelated block. */
export function heapResources(board: Mac128k): HeapResource[] {
  if (board.via.overlay()) return [];
  const entries: HeapResource[] = [];
  for (const map of liveResourceMaps(board.ram)) {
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
export function diskHeapResource(board: Mac128k, drive: 1 | 2, fileNumber: number, key: MacResourceKey) {
  return heapResources(board).find(entry => {
    if (entry.type !== key.type || entry.id !== key.id) return false;
    const open = macOpenFile(board, entry.ref);
    if (!open?.volume || open.number !== fileNumber || macRamOffset(board, open.volume, 74) === undefined) return false;
    return ramWord(board, open.volume + 72) === drive;
  });
}
