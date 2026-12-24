import type { SpectrumPicture } from "./picture.js";
import type { Spectrum } from "./runtime.js";

type Display = Pick<Spectrum, "ram" | "ula" | "clock">;
type Source = Display | { machine: Display; picture: SpectrumPicture };

/** A bare board projects the contents of RAM. A running display has a history of fetches. */
function display(source: Source, frame?: number) {
  if ("picture" in source) return { ula: source.machine.ula, group: source.picture.scan() };
  const { ram, ula, clock } = source;
  const sweep = frame ?? Math.floor(clock.ticks / ula.frameClocks());
  function group(_index: number, bitmap: number, attribute: number) {
    return { byte: ram.read(bitmap), colours: ram.read(attribute), frame: sweep >>> 0, phase: undefined };
  }
  return { ula, group };
}

/** Resolve one active dot to its CPU addresses and the bytes used to paint it. */
export function inspectSpectrumPixel(source: Source, x: number, y: number) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= 256 || y < 0 || y >= 192) {
    throw new RangeError("Choose a dot inside the 256 × 192 picture.");
  }
  const { ula, group } = display(source);
  const column = x >>> 3, bit = 7 - (x & 7);
  const bitmap = ula.bitmapRow(y) + column, attribute = ula.attributeRow(y) + column;
  const { byte, colours, frame, phase } = group(y * 32 + column, bitmap, attribute);
  return {
    x, y, bit, frame, phase, bitmap: 0x4000 + bitmap, attribute: 0x4000 + attribute, byte, colours,
    colour: ula.colour(colours, !!(byte & (1 << bit)), frame),
  };
}

/** One palette index per active dot, left to right and top to bottom. */
export function renderSpectrumScreen(source: Source, frame?: number): Uint8Array {
  const { ula, group } = display(source, frame);
  const pixels = new Uint8Array(256 * 192);
  let next = 0;
  for (let y = 0; y < 192; y++) {
    const bitmap = ula.bitmapRow(y);
    const attributes = ula.attributeRow(y);
    for (let column = 0; column < 32; column++) {
      const dots = group(y * 32 + column, bitmap + column, attributes + column);
      const set = ula.colour(dots.colours, true, dots.frame);
      const clear = ula.colour(dots.colours, false, dots.frame);
      for (let mask = 0x80; mask; mask >>= 1) pixels[next++] = dots.byte & mask ? set : clear;
    }
  }
  return pixels;
}
