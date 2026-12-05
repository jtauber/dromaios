import { inspectMacPixel, type Mac128k, type stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import { decodeCaptured68000 } from "./68000-disassembly.js";
import { hex } from "./hex.js";

type Sample = ReturnType<typeof inspectMacPixel>;
interface PixelChange { x: number; y: number; before: Sample; after: Sample }

/** Keep the byte immediately before each boundary, including writes that touch only neighbouring bits. */
export function watchMacPixel(board: Mac128k, x: number, y: number) {
  let previous = inspectMacPixel(board, x, y);
  return {
    x, y,
    observe(): PixelChange | undefined {
      const before = previous, after = inspectMacPixel(board, x, y);
      previous = after;
      if (before.colour !== after.colour) return { x, y, before, after };
    },
  };
}

export function describeMacPixelChange({ x, y, before, after }: PixelChange, record: ReturnType<typeof stepMac128k>,
  names: readonly (string | null)[]): string {
  const writer = record.instruction ? decodeCaptured68000(record.instruction, names).assembly
    : "level" in record ? `Level ${record.level} interrupt entry` : "Exception entry";
  const storage = before.address === after.address
    ? `RAM $${hex(after.address, 6)} · $${hex(before.byte, 2)} → $${hex(after.byte, 2)}`
    : `Screen switched from $${hex(before.address, 6)} ($${hex(before.byte, 2)}) to $${hex(after.address, 6)} ($${hex(after.byte, 2)})`;
  return `Pixel (${x},${y}) · ${before.colour} → ${after.colour} · ${storage} · bit ${after.bit} · $${hex(record.before.physicalPc, 6)} ${writer}`;
}
