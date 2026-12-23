import { checkUnsigned } from "../../../components/validation.js";
import type { Spectrum } from "./runtime.js";

/** One turn of the beam, including retrace, at one colour per eight dots. */
export class SpectrumBorder {
  readonly #clock: Spectrum["clock"];
  readonly #period: number;
  readonly #phase: number;
  readonly #line: number;
  readonly #picture: number;
  readonly #groups: Uint8Array;
  #next: number;
  #colour: number;

  constructor({ ula, clock }: Pick<Spectrum, "ula" | "clock">, saved?: readonly number[]) {
    this.#clock = clock;
    this.#period = ula.borderGroupClocks();
    this.#phase = ula.borderPhase();
    this.#line = ula.lineClocks() / this.#period;
    this.#picture = ula.pictureStart() / this.#period;
    this.#groups = new Uint8Array(ula.frameClocks() / this.#period);
    this.#next = this.#group(clock.ticks) + 1;
    this.#colour = ula.border();
    if (saved === undefined) {
      // Older checkpoints only have the output latch.
      this.#groups.fill(this.#colour);
    } else {
      if (!Array.isArray(saved) || saved.length !== this.#groups.length) {
        throw new RangeError("Invalid Spectrum border length.");
      }
      for (const colour of saved) checkUnsigned("Border colour", colour, 7);
      this.#groups.set(saved);
    }
  }

  #group(ticks: number) {
    return Math.floor((ticks - this.#phase) / this.#period);
  }

  // Only a change of colour, a refresh or a checkpoint needs to paint.
  // Count groups continuously so a skipped frame costs just one fill.
  #paintUntil(end: number) {
    const groups = this.#groups;
    if (end <= this.#next) return;
    if (end - this.#next >= groups.length) {
      groups.fill(this.#colour);
    } else {
      const start = this.#next % groups.length, stop = end % groups.length;
      if (stop < start) {
        groups.fill(this.#colour, start);
        groups.fill(this.#colour, 0, stop);
      } else {
        groups.fill(this.#colour, start, stop);
      }
    }
    this.#next = end;
  }

  write(ticks: number, colour: number) {
    if (colour === this.#colour) return;
    this.#paintUntil(this.#group(ticks));
    this.#colour = colour;
  }

  snapshot(): number[] {
    this.#paintUntil(this.#group(this.#clock.ticks) + 1);
    return Array.from(this.#groups);
  }

  /** Crop to 320 × 240 and place the current bitmap over the middle. */
  frame(picture: Uint8Array): Uint8Array {
    this.#paintUntil(this.#group(this.#clock.ticks) + 1);
    const pixels = new Uint8Array(320 * 240);
    for (let y = 0; y < 240; y++) {
      const row = y - 24;
      const start = this.#picture + row * this.#line - 4;
      for (let x = 0; x < 320; x += 8) {
        const index = y * 320 + x;
        pixels.fill(this.#groups[start + x / 8]!, index, index + 8);
      }
      if (row >= 0 && row < 192) pixels.set(picture.subarray(row * 256, (row + 1) * 256), y * 320 + 32);
    }
    return pixels;
  }
}
