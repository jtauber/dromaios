import type { LinkShift } from "../../src/machines/sm83/link.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";

/** Wire samples grouped by the clock source's byte boundaries, newest first. */
export interface SerialByte {
  readonly clock: number;
  readonly driver: 1 | 2;
  readonly first: number;
  readonly second: number;
  readonly bits: number;
}

const capacity = 1024;

export function createSerialHistory(saved: readonly SerialByte[], clock: number) {
  function invalid(): never { throw new Error("Invalid Game Boy serial history."); }
  if (!Array.isArray(saved) || saved.length > capacity) invalid();
  let previous = clock + 1;
  for (const row of saved) {
    checkMachineSnapshot(row, ["clock", "driver", "first", "second", "bits"]);
    const { bits, driver, first, second, clock } = row;
    if (!Number.isSafeInteger(clock) || clock <= 0 || clock >= previous || clock % 4
      || (driver !== 1 && driver !== 2) || !Number.isInteger(bits) || bits < 1 || bits > 8
      || ![first, second].every(n => Number.isInteger(n) && n >= 0 && n < (1 << bits))) invalid();
    previous = clock;
  }
  const bytes: SerialByte[] = saved.map(row => ({ ...row }));
  return {
    bytes: bytes as readonly SerialByte[],
    capture(shift: LinkShift, count: number) {
      // The eighth bit clears the hardware counter. A fresh SC write can
      // restart a byte early. Never splice those bits onto a previous byte.
      const bits = count || 8;
      if (bits === 1) {
        bytes.unshift({ ...shift, bits });
        if (bytes.length > capacity) bytes.pop();
        return;
      }
      const partial = bytes[0];
      // Older checkpoints can start mid-byte with no preceding samples.
      if (partial?.bits !== bits - 1 || partial.driver !== shift.driver) return;
      bytes[0] = {
        clock: shift.clock, driver: shift.driver, bits,
        first: partial.first * 2 + shift.first, second: partial.second * 2 + shift.second,
      };
    },
  };
}
