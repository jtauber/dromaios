import type { createZ80Spectrum48k } from "../../generated/z80/spectrum-48k.js";

export type Spectrum = ReturnType<typeof createZ80Spectrum48k>;

/** Sample the ULA level before each instruction or HALT refresh period. */
export function stepSpectrum(machine: Spectrum) {
  const { clock, ula } = machine;
  const phase = clock.ticks % ula.frameClocks();
  if (ula.interruptActive(phase)) {
    const record = machine.interrupt("irq", () => ula.interruptByte());
    if (record.outcome !== "ignored") return record;
  }
  return machine.step();
}
