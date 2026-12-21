import type { createZ80Spectrum48k } from "../../generated/z80/spectrum-48k.js";
import { spectrumMemoryWaits } from "./contention.js";

export type Spectrum = ReturnType<typeof createZ80Spectrum48k>;

/** Sample the ULA level before each instruction or HALT refresh period. */
export function stepSpectrum(machine: Spectrum, ramContention = false) {
  const { clock, ula } = machine;
  const phase = clock.ticks % ula.frameClocks();
  if (ula.interruptActive(phase)) {
    const record = machine.interrupt("irq", () => ula.interruptByte());
    if (record.outcome !== "ignored") return record;
  }
  const record = machine.step();
  if (!ramContention) return record;
  const waits = spectrumMemoryWaits(ula, phase, record);
  if (!waits.length) return record;
  // The generated step has already charged the nominal Z80 instruction.
  const extra = waits.reduce((sum, wait) => sum + wait.delay, 0);
  clock.advance(extra);
  return { ...record, clocks: record.clocks + extra, nominalClocks: record.clocks, waits };
}
