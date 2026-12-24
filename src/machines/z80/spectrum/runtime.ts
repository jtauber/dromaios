import type { createZ80Spectrum48k } from "../../generated/z80/spectrum-48k.js";
import type { SpectrumBorder } from "./border.js";
import { timeSpectrumCycles, type SpectrumTiming } from "./contention.js";
import { spectrumBus, type SpectrumBusSample } from "./floating-bus.js";

export type Spectrum = ReturnType<typeof createZ80Spectrum48k>;

/** Sample the ULA level before each instruction or HALT refresh period. */
export function stepSpectrum(machine: Spectrum, timing: SpectrumTiming = "nominal", border?: SpectrumBorder) {
  const { clock, ula } = machine;
  const start = clock.ticks, phase = start % ula.frameClocks();
  if (ula.interruptActive(phase)) {
    const record = machine.interrupt("irq", () => ula.interruptByte());
    if (record.outcome !== "ignored") return record;
  }
  let bus: SpectrumBusSample | undefined;
  const step = machine.step((port, value, before, bytes) => {
    if (!(port & 1)) return value; // The ULA drives even ports directly.
    const input = timeSpectrumCycles(ula, phase, { port, before, bytes }, timing);
    // Sample on the fourth port clock, after any wait on that clock.
    bus = spectrumBus(machine, start + input.clocks - 1);
    return bus.value;
  });
  const record = bus ? { ...step, bus } : step;
  // An OUT is always the last transfer, even when repeat clocks follow it.
  if (timing === "nominal" && (!border || record.accesses.at(-1)?.kind !== "output")) return record;
  const { waits, outputEnd, clocks } = timeSpectrumCycles(ula, phase, record, timing);
  if (outputEnd !== undefined) border?.write(start + outputEnd, ula.border());
  if (!waits.length) return record;
  // The generated step has already charged the nominal Z80 instruction.
  clock.advance(clocks - record.clocks);
  return { ...record, clocks, nominalClocks: record.clocks, waits };
}
