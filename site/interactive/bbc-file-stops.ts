import { hex } from "./6502-disassembly.js";
import { dfsFileAt, dfsName, dfsPosition, maximumDfsOffset } from "./bbc-disc.js";
import type { DfsTransfer } from "./bbc-disc-trace.js";
import type { BbcSession } from "./bbc-session.js";

export interface DfsCondition {
  readonly title: string;
  readonly name: string;
  readonly offset: number;
  readonly direction: DfsTransfer["direction"];
}
type Point = DfsCondition & { readonly enabled: boolean };

export function dfsLocation(imageOffset: number) {
  const { track, sector, sectorOffset } = dfsPosition(imageOffset);
  return `T${track} S${sector} +$${hex(sectorOffset, 2)} · SSD $${hex(imageOffset, 5)}`;
}

export function dfsRoute({ direction, address }: Pick<DfsTransfer, "direction" | "address">) {
  if (address === undefined) return direction === "read" ? "8271 read" : "SSD write";
  return direction === "read" ? `$0D0A reads $FE84 · $0D1B stores to RAM $${hex(address)}`
    : `$0D18 loads RAM $${hex(address)} · $0D1A writes $FE84`;
}

function describe(point: DfsCondition) {
  return `${point.direction} · ${point.title || "(untitled)"} / ${point.name} +$${hex(point.offset)}`;
}

export function createBbcFileStops() {
  let points: readonly Point[] = [];
  return {
    key: ({ title, name, offset, direction }: DfsCondition) => JSON.stringify([title, name, offset, direction]),
    describe, values: () => points,
    set(next: readonly Point[]) { points = next; },
    decode(saved: string | null): Point[] {
      try {
        const data = JSON.parse(saved ?? "[]");
        return Array.isArray(data) ? data.filter(p => p && typeof p.title === "string" && p.title.length <= 12
          && typeof p.name === "string" && dfsName(p.name) === p.name && typeof p.enabled === "boolean"
          && Number.isInteger(p.offset) && p.offset >= 0 && p.offset <= maximumDfsOffset
          && (p.direction === "read" || p.direction === "write")) : [];
      } catch { return []; }
    },
    match(session: BbcSession) {
      const transfer = session.discTransfer;
      if (!transfer || !points.length) return;
      const { imageOffset, value, direction } = transfer;
      // The catalogue can appear after arming a stop, or move when restoring
      // an older SSD. Never carry a resolved sector across those boundaries.
      const catalogue = session.catalogue;
      const owner = catalogue && dfsFileAt(catalogue, imageOffset);
      if (!catalogue || !owner) return;
      const point = points.find(p => p.enabled && p.direction === direction && p.title === catalogue.title
        && p.name === owner.name && p.offset === owner.offset);
      if (!point) return;
      return `${describe(point)} = $${hex(value, 2)} · ${dfsLocation(imageOffset)} · ${dfsRoute(transfer)}`;
    },
  };
}
