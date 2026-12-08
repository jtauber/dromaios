import { MacRaster } from "../../../components/devices/generated/mac-raster.ts";

// These fixed quantities come from the machine chapter. Only the board's live raster advances.
const geometry = new MacRaster();
const clocksPerLine = geometry.clocksPerLine(), clocksPerE = geometry.clocksPerE();
const frameLines = geometry.frameLines();
export const macVisibleLines = geometry.visibleLines();
export const macSoundSampleRate = geometry.clockHz() / clocksPerLine;
export const macViaHz = geometry.clockHz() / clocksPerE;
export const macFramePeriods = frameLines * clocksPerLine / clocksPerE;

/** Whole E periods since entry into vertical blank, used to space host mouse transitions. */
export function periodsSinceMacBlank(raster: MacRaster): number {
  const lines = (raster.line() - macVisibleLines + frameLines) % frameLines;
  return Math.floor((lines * clocksPerLine + raster.phase()) / clocksPerE);
}
