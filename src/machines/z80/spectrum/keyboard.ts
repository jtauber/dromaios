import type { Spectrum } from "./runtime.js";

// Address lines A8–A15 select half-rows. The five switches pull D0–D4 low.
export const spectrumHalfRows = [
  ["Caps Shift", "Z", "X", "C", "V"],
  ["A", "S", "D", "F", "G"],
  ["Q", "W", "E", "R", "T"],
  ["1", "2", "3", "4", "5"],
  ["0", "9", "8", "7", "6"],
  ["P", "O", "I", "U", "Y"],
  ["Enter", "L", "K", "J", "H"],
  ["Space", "Symbol Shift", "M", "N", "B"],
] as const;
export type SpectrumKey = typeof spectrumHalfRows[number][number];

const positions = new Map<SpectrumKey, { row: number; mask: number }>();
spectrumHalfRows.forEach((keys, row) => keys.forEach((key, column) => positions.set(key, { row, mask: 1 << column })));

/** Convert a set of switches to ULA half-row masks without touching the machine. */
export function spectrumKeyRows(keys: readonly SpectrumKey[]) {
  const masks: [...ReturnType<Spectrum["ula"]["snapshot"]>["keys"]] = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const key of keys) {
    const position = positions.get(key);
    if (!position) throw new RangeError(`Unknown Spectrum key: ${key}`);
    const { row, mask } = position;
    masks[row] = masks[row]! | mask;
  }
  return masks;
}

/** Replace the held switches as one chord. No arguments releases every key. */
export function setSpectrumKeys({ ula }: Pick<Spectrum, "ula">, ...keys: SpectrumKey[]): void {
  spectrumKeyRows(keys).forEach((mask, row) => ula.setKeys(row, mask));
}
