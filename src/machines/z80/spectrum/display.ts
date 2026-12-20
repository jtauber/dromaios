import type { Spectrum } from "./runtime.js";

type Display = Pick<Spectrum, "ram" | "ula" | "clock">;

/** One palette index per active dot, left to right and top to bottom. */
export function renderSpectrumScreen({ ram, ula, clock }: Display,
  frame = Math.floor(clock.ticks / ula.frameClocks()) >>> 0): Uint8Array {
  const pixels = new Uint8Array(256 * 192);
  let next = 0;
  for (let y = 0; y < 192; y++) {
    const bitmap = ula.bitmapRow(y);
    const attributes = ula.attributeRow(y);
    for (let column = 0; column < 32; column++) {
      const dots = ram.read(bitmap + column);
      const attribute = ram.read(attributes + column);
      const set = ula.colour(attribute, true, frame);
      const clear = ula.colour(attribute, false, frame);
      for (let mask = 0x80; mask; mask >>= 1) pixels[next++] = dots & mask ? set : clear;
    }
  }
  return pixels;
}
