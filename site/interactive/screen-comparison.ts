/** A captured raster, either palette-indexed or in the canvas's RGBA format. */
export type MonitorFrame = {
  readonly width: number;
  readonly height: number;
} & ({ readonly pixels: Uint8Array; readonly palette: readonly number[] }
  | { readonly pixels: Uint8ClampedArray; readonly palette?: undefined });

export function pixelColour(frame: MonitorFrame, dot: number): number {
  if (frame.palette) return frame.palette[frame.pixels[dot]!]!;
  const offset = dot * 4, bytes = frame.pixels;
  return (bytes[offset]! << 16) | (bytes[offset + 1]! << 8) | bytes[offset + 2]!;
}

export function compareScreenFrames(before: MonitorFrame, after: MonitorFrame) {
  if (before.width !== after.width || before.height !== after.height) {
    throw new Error(`The checkpoint is ${before.width} × ${before.height} and the current screen is ${after.width} × ${after.height}.`);
  }
  const changed: number[] = [];
  for (let dot = 0; dot < after.width * after.height; dot++) {
    if (pixelColour(before, dot) !== pixelColour(after, dot)) changed.push(dot);
  }
  return { before, after, changed };
}
export type ScreenComparison = ReturnType<typeof compareScreenFrames>;
