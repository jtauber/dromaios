import type { Mos6581 } from "../../../components/devices/generated/mos-6581.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";

export const c64SampleRate = 48_000;
export interface C64FilterState {
  readonly band: number;
  readonly low: number;
  readonly dc: number;
}

// A monotone approximation with a shallow lower range. Real 6581s vary.
export function cutoffHz(code: number) {
  const x = code / 2047;
  return 30 + 12_000 * x * x;
}

const gain = 1 / (3 * 2048 * 255);
// Approximate the 6581's resting mixer level before the volume control.
// A 0 → 15 step with silent voices peaks near 0.29 in VICE's reSID.
const mixerBias = 0.30;
const coupling = 1 - Math.exp(-2 * Math.PI * 16 / c64SampleRate);

/** Two trapezoidal integrators share one resonant feedback loop. Only the
 * capacitor states belong in the machine. A host speaker can come and go.
 */
export class C64Sound {
  #band = 0;
  #low = 0;
  #dc = 0;
  sample?: (value: number) => void;

  constructor(saved?: C64FilterState) {
    if (saved !== undefined) {
      checkMachineSnapshot(saved, ["band", "low", "dc"]);
      if (![saved.band, saved.low, saved.dc].every(value => Number.isFinite(value) && Math.abs(value) <= 64)) {
        throw new RangeError("Invalid SID filter state.");
      }
      this.#band = saved.band;
      this.#low = saved.low;
      this.#dc = saved.dc;
    }
  }

  snapshot(): C64FilterState {
    return { band: this.#band, low: this.#low, dc: this.#dc };
  }

  tick(sid: Mos6581, ticks: number, hertz: number) {
    sid.tick();
    // Derive the fractional sample clock from absolute board time, even
    // while muted. The remainder also gives the preceding interval length.
    const remainder = ((ticks % hertz) * c64SampleRate) % hertz;
    if (remainder >= c64SampleRate) return;
    const clocks = Math.floor((hertz + remainder) / c64SampleRate);
    const input = (sid.filterInput() | 0) * gain / clocks;
    const direct = (sid.direct() | 0) * gain / clocks;
    sid.clearSample();

    const g = Math.tan(Math.PI * cutoffHz(sid.cutoff()) / c64SampleRate);
    const damping = 1.5 - (sid.routing() >>> 4) * 0.08;
    const high = (input - (damping + g) * this.#band - this.#low) / (1 + g * (damping + g));
    const band = this.#band + g * high;
    const low = this.#low + g * band;
    this.#band = band + g * high;
    this.#low = low + g * band;

    const mode = sid.mode();
    const mixed = direct + (mode & 16 ? low : 0) + (mode & 32 ? band : 0) + (mode & 64 ? high : 0);
    const output = (mixed + mixerBias) * (mode & 15) / 15;
    this.#dc += (output - this.#dc) * coupling;
    this.sample?.(Math.max(-1, Math.min(1, output - this.#dc)));
  }
}
