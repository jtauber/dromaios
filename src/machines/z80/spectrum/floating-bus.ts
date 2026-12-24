import type { Spectrum } from "./runtime.js";

/** The ULA reads physical RAM independently of CPU memory transfers. */
export function spectrumBus({ ula, ram }: Pick<Spectrum, "ula" | "ram">, ticks: number) {
  const phase = ticks % ula.frameClocks();
  const elapsed = phase - ula.fetchStart(), line = ula.lineClocks();
  const address = elapsed < 0 ? 0 : ula.fetchAddress(Math.floor(elapsed / line), elapsed % line);
  if (!address) return { phase, kind: "idle", value: 0xff } as const;
  return {
    phase, kind: address < 0x5800 ? "bitmap" : "attribute", address,
    value: ram.read(address - 0x4000),
  } as const;
}

export type SpectrumBusSample = ReturnType<typeof spectrumBus>;
