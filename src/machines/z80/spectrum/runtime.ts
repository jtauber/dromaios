import type { createZ80Spectrum48k } from "../../generated/z80/spectrum-48k.js";
import type { SpectrumBorder } from "./border.js";
import { timeSpectrumCycles, type SpectrumTiming } from "./contention.js";

export type Spectrum = ReturnType<typeof createZ80Spectrum48k>;

/** Sample the ULA level before each instruction or HALT refresh period. */
export function stepSpectrum(machine: Spectrum, timing: SpectrumTiming = "nominal", border?: SpectrumBorder) {
  const { clock, ula } = machine;
  const start = clock.ticks, phase = start % ula.frameClocks();
  if (ula.interruptActive(phase)) {
    const record = machine.interrupt("irq", () => ula.interruptByte());
    if (record.outcome !== "ignored") return record;
  }
  const record = machine.step();
  // An OUT is always the last transfer, even when repeat clocks follow it.
  if (timing === "nominal" && (!border || record.accesses.at(-1)?.kind !== "output")) return record;
  const { waits, outputEnd, clocks } = timeSpectrumCycles(ula, phase, record, timing);
  if (outputEnd !== undefined) border?.write(start + outputEnd, ula.border());
  if (!waits.length) return record;
  // The generated step has already charged the nominal Z80 instruction.
  clock.advance(clocks - record.clocks);
  return { ...record, clocks, nominalClocks: record.clocks, waits };
}
