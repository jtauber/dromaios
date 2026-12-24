import { checkUnsigned } from "../../../components/validation.js";
import type { Spectrum } from "./runtime.js";

type Display = Pick<Spectrum, "clock" | "ram" | "ula">;
const displayBytes = 0x1b00;
const pairs = 32 * 192;

export function isDisplayAddress(address: number) {
  return address >= 0x4000 && address < 0x4000 + displayBytes;
}

/** In display order, the chapter supplies a bitmap fetch followed by an attribute fetch. */
function fetches(ula: Spectrum["ula"]) {
  const phase: number[] = [], offset: number[] = [];
  const start = ula.fetchStart(), line = ula.lineClocks();
  for (let y = 0; y < 192; y++) {
    for (let t = 0; t < line; t++) {
      const address = ula.fetchAddress(y, t);
      if (address) {
        phase.push(start + y * line + t);
        offset.push(address - 0x4000);
      }
    }
  }
  return { phase, offset };
}

/** The active picture retains the last complete pair of bytes for each group of eight dots. */
export class SpectrumPicture {
  readonly #clock: Display["clock"];
  readonly #schedule: ReturnType<typeof fetches>;
  readonly #period: number;
  // The CPU has already completed the instruction when its bus cycles are timed.
  // Replay its stores against the display RAM as it stood before that instruction.
  readonly #ram: Uint8Array;
  readonly #bytes = new Uint8Array(pairs * 2);
  #bitmap = 0;
  #start: number;
  #next: number;

  constructor(machine: Display, saved?: readonly number[]) {
    const { clock, ram, ula } = machine;
    this.#clock = clock;
    this.#schedule = fetches(ula);
    this.#period = ula.frameClocks();
    this.#ram = Uint8Array.from({ length: displayBytes }, (_, i) => ram.read(i));
    const phase = clock.ticks % this.#period;
    this.#start = clock.ticks - phase;
    this.#next = 0;
    while (this.#next < this.#bytes.length && this.#schedule.phase[this.#next]! < phase) this.#next++;
    if (saved === undefined) {
      // A checkpoint predating beam capture contains just the current RAM.
      this.#bytes.set(this.#schedule.offset.map(offset => this.#ram[offset]!));
      if (this.#next & 1) this.#bitmap = this.#bytes[this.#next - 1]!;
    } else {
      if (!Array.isArray(saved) || saved.length !== this.#bytes.length + (this.#next & 1)) {
        throw new RangeError("Invalid Spectrum picture length.");
      }
      for (const byte of saved) checkUnsigned("Picture byte", byte, 0xff);
      this.#bytes.set(saved.slice(0, this.#bytes.length));
      if (this.#next & 1) this.#bitmap = saved.at(-1)!;
    }
  }

  // A store completing at T is visible to a fetch at T. Finish all earlier
  // fetches first, including a bitmap whose attribute has yet to arrive.
  #advance(ticks: number) {
    if (ticks >= this.#start + this.#period) {
      const start = ticks - ticks % this.#period;
      if (start > this.#start + this.#period) this.#next = 0; // A full sweep of unchanged RAM suffices.
      this.#fetchUntil(this.#period);
      this.#start = start;
      this.#next = 0;
    }
    this.#fetchUntil(ticks - this.#start);
  }

  #fetchUntil(end: number) {
    const { phase, offset } = this.#schedule;
    while (this.#next < phase.length && phase[this.#next]! < end) {
      const i = this.#next++;
      const value = this.#ram[offset[i]!]!;
      if (i & 1) {
        this.#bytes[i - 1] = this.#bitmap;
        this.#bytes[i] = value;
      } else this.#bitmap = value;
    }
  }

  write(ticks: number, address: number, value: number) {
    if (!isDisplayAddress(address)) return;
    const offset = address - 0x4000;
    if (this.#ram[offset] === value) return;
    this.#advance(ticks);
    this.#ram[offset] = value;
  }

  snapshot(): number[] {
    this.#advance(this.#clock.ticks);
    const bytes = Array.from(this.#bytes);
    if (this.#next & 1) bytes.push(this.#bitmap);
    return bytes;
  }

  /** FLASH changes as the beam replaces each group from the preceding sweep. */
  scan() {
    this.#advance(this.#clock.ticks);
    const sweep = this.#start / this.#period;
    return (index: number) => {
      const bitmap = 2 * index, attribute = bitmap + 1;
      const frame = attribute < this.#next || sweep === 0 ? sweep : sweep - 1;
      return {
        byte: this.#bytes[bitmap]!, colours: this.#bytes[attribute]!, frame: frame >>> 0,
        phase: this.#schedule.phase[attribute]!,
      };
    };
  }
}
