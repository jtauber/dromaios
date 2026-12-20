import type { Spectrum } from "./runtime.js";

type Display = Pick<Spectrum, "ram" | "ula" | "clock">;

/** Resolve one active dot to its CPU addresses and the colour currently sent to the display. */
export function inspectSpectrumPixel({ ram, ula, clock }: Display, x: number, y: number) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= 256 || y < 0 || y >= 192) {
    throw new RangeError("Choose a dot inside the 256 × 192 picture.");
  }
  const column = x >>> 3, bit = 7 - (x & 7);
  const bitmap = ula.bitmapRow(y) + column, attribute = ula.attributeRow(y) + column;
  const byte = ram.read(bitmap), colours = ram.read(attribute);
  const frame = Math.floor(clock.ticks / ula.frameClocks()) >>> 0;
  return {
    x, y, bit, bitmap: 0x4000 + bitmap, attribute: 0x4000 + attribute, byte, colours,
    colour: ula.colour(colours, !!(byte & (1 << bit)), frame),
  };
}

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
