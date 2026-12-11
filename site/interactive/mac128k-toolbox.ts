import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { hex } from "./hex.js";
import type { DebugLocation } from "./instruction-debugger.js";
import { readMacStorage } from "./mac128k-inspection.js";

const autoPopBit = 0x0400;

/** Index the catalogue by the actual instruction word, including its auto-pop bit. */
export function macToolboxLabels(entries: readonly (readonly [number, string])[]): ReadonlyMap<number, string> {
  const labels = new Map<number, string>();
  for (const [inline, name] of entries) {
    const autoPop = inline | autoPopBit;
    labels.set(inline, `${name} $${hex(inline, 4)}`);
    labels.set(autoPop, `${name} $${hex(autoPop, 4)} (auto-pop)`);
  }
  return labels;
}

/** Inspect the pending instruction in the current mapping, without reading any devices. */
export function macToolboxBreakpoint(inline: number, labels: ReadonlyMap<number, string>, currentBoard: () => Mac128k) {
  return ({ address }: DebugLocation): string | undefined => {
    if (address & 1) return;
    const board = currentBoard(), high = readMacStorage(board, address);
    if (high === undefined || (high & 0xf0) !== 0xa0) return;
    const low = readMacStorage(board, address + 1);
    if (low === undefined) return;
    const word = (high << 8) | low;
    return (word & ~autoPopBit) === inline ? labels.get(word) : undefined;
  };
}
