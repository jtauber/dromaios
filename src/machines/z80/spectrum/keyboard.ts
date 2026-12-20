import type { Spectrum } from "./runtime.js";

// Address lines A8–A15 select half-rows. The five switches pull D0–D4 low.
const rows = [
  ["Caps Shift", "Z", "X", "C", "V"],
  ["A", "S", "D", "F", "G"],
  ["Q", "W", "E", "R", "T"],
  ["1", "2", "3", "4", "5"],
  ["0", "9", "8", "7", "6"],
  ["P", "O", "I", "U", "Y"],
  ["Enter", "L", "K", "J", "H"],
  ["Space", "Symbol Shift", "M", "N", "B"],
] as const;
export type SpectrumKey = typeof rows[number][number];

const positions = new Map<SpectrumKey, { row: number; mask: number }>();
rows.forEach((keys, row) => keys.forEach((key, column) => positions.set(key, { row, mask: 1 << column })));

/** Replace the held switches as one chord. No arguments releases every key. */
export function setSpectrumKeys({ ula }: Pick<Spectrum, "ula">, ...keys: SpectrumKey[]): void {
  const masks = new Uint8Array(rows.length);
  for (const key of keys) {
    const position = positions.get(key);
    if (!position) throw new RangeError(`Unknown Spectrum key: ${key}`);
    const { row, mask } = position;
    masks[row] = masks[row]! | mask;
  }
  masks.forEach((mask, row) => ula.setKeys(row, mask));
}
