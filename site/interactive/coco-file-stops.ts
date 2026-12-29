import { cocoHex as hex } from "./coco-inspection.js";
import { cocoFileAt, cocoFileName, maximumCocoFileOffset } from "./coco-files.js";
import type { CocoDiskTrace, CocoDiskTransfer } from "./coco-disk-trace.js";
import type { CocoLoadmStore } from "./coco-loadm.js";

export interface CocoFileCondition {
  readonly name: string;
  readonly offset: number;
  readonly direction: CocoDiskTransfer["direction"] | "load";
}
type Point = CocoFileCondition & { readonly enabled: boolean };

export function cocoDiskLocation(imageOffset: number) {
  const sector = imageOffset >> 8;
  return `T${Math.floor(sector / 18)} S${sector % 18 + 1} +$${hex(imageOffset % 256, 2)} · DSK $${hex(imageOffset, 5)}`;
}

export function cocoDiskRoute({ direction, address }: Pick<CocoDiskTransfer, "direction" | "address">) {
  if (address === undefined) return direction === "read" ? "DATA read" : "Disk write";
  return direction === "read" ? `$D881 reads $FF4B · $D884 stores to RAM $${hex(address)}`
    : `$D86B loads RAM $${hex(address)} · $D86D writes $FF4B`;
}

function loadmRoute({ address, buffer, stack, relocation }: CocoLoadmStore) {
  const via = stack === undefined ? "" : ` → stack $${hex(stack)}`;
  return `Buffer $${hex(buffer)}${via} → $D004 STA ,X → RAM $${hex(address)} · Relocation +$${hex(relocation)}`;
}

function describe(point: CocoFileCondition) {
  return `${point.direction === "load" ? "LOADM" : point.direction} · ${point.name} +$${hex(point.offset)}`;
}

export function createCocoFileStops() {
  let points: readonly Point[] = [];
  return {
    key: ({ name, offset, direction }: CocoFileCondition) => JSON.stringify([name, offset, direction]),
    describe, values: () => points,
    set(next: readonly Point[]) { points = next; },
    decode(saved: string | null): Point[] {
      try {
        const data = JSON.parse(saved ?? "[]");
        return Array.isArray(data) ? data.filter(p => p && typeof p.name === "string" && cocoFileName(p.name) === p.name
          && typeof p.enabled === "boolean" && Number.isInteger(p.offset) && p.offset >= 0 && p.offset <= maximumCocoFileOffset
          && (p.direction === "read" || p.direction === "write" || p.direction === "load")) : [];
      } catch { return []; }
    },
    match(trace: CocoDiskTrace) {
      const transfer = trace.transfer;
      if (!transfer || !points.length) return;
      const { imageOffset, value, direction } = transfer;
      // Every granule starts on a sector boundary. Only resolve a name if
      // the position within the sector could match, always on the current disk.
      if (!points.some(p => p.enabled && p.direction === direction && p.offset % 256 === imageOffset % 256)) return;
      const files = trace.directory(), owner = files && cocoFileAt(files, imageOffset);
      if (!owner) return;
      const point = points.find(p => p.enabled && p.direction === direction && p.offset === owner.offset
        && p.name === owner.file.name.toUpperCase());
      if (!point) return;
      if (direction === "load" && !trace.binaryByte(owner.file, owner.offset, imageOffset)?.destination) return;
      const route = transfer.direction === "load" ? loadmRoute(transfer) : cocoDiskRoute(transfer);
      const detail = `${describe(point)} = $${hex(value, 2)} · ${cocoDiskLocation(imageOffset)} · ${route}`;
      return { name: point.name, offset: point.offset, detail };
    },
  };
}
