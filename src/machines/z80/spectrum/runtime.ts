import type { createZ80Spectrum48k } from "../../generated/z80/spectrum-48k.js";
import type { SpectrumBorder } from "./border.js";
import { timeSpectrumCycles, type SpectrumTiming } from "./contention.js";
import { spectrumBus, type SpectrumBusSample } from "./floating-bus.js";
import { isDisplayAddress, type SpectrumPicture } from "./picture.js";

export type Spectrum = ReturnType<typeof createZ80Spectrum48k>;

/** Sample the ULA level before each instruction or HALT refresh period. */
export function stepSpectrum(machine: Spectrum, timing: SpectrumTiming = "nominal", border?: SpectrumBorder,
  picture?: SpectrumPicture) {
  const { clock, ula } = machine;
  const start = clock.ticks, phase = start % ula.frameClocks();
  if (ula.interruptActive(phase)) {
    const record = machine.interrupt("irq", () => ula.interruptByte());
    if (record.outcome !== "ignored") {
      // Interrupt entry completes in the top border, well before any fetch.
      for (const access of record.accesses) {
        if (access.kind === "write") picture?.write(clock.ticks, access.address, access.value);
      }
      return record;
    }
  }
  let bus: SpectrumBusSample | undefined;
  const step = machine.step((port, value, before, bytes) => {
    // A connected Kempston drives only D0–D4 high. An undriven odd port reads $FF in the map.
    if (!(port & 1) || value !== 0xff) return value;
    const input = timeSpectrumCycles(ula, phase, { port, before, bytes }, timing);
    // Sample on the fourth port clock, after any wait on that clock.
    bus = spectrumBus(machine, start + input.clocks - 1);
    return bus.value;
  });
  const record = bus ? { ...step, bus } : step;
  // An OUT is always the last transfer. A word store can change two groups at different times.
  const output = border && record.accesses.at(-1)?.kind === "output";
  const store = picture && record.accesses.some(access => access.kind === "write" && isDisplayAddress(access.address));
  if (timing === "nominal" && !store && !output) return record;
  const { waits, outputEnd, clocks } = timeSpectrumCycles(ula, phase, record, timing,
    store ? (end, address, value) => picture.write(start + end, address, value) : undefined);
  if (outputEnd !== undefined) border?.write(start + outputEnd, ula.border());
  if (!waits.length) return record;
  // The generated step has already charged the nominal Z80 instruction.
  clock.advance(clocks - record.clocks);
  return { ...record, clocks, nominalClocks: record.clocks, waits };
}
