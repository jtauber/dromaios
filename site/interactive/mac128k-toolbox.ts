import { hex } from "./hex.js";

/** Both panels index the catalogue by the word that was fetched, including the auto-pop bit. */
export function macToolboxLabels(entries: readonly (readonly [number, string])[]): ReadonlyMap<number, string> {
  const labels = new Map<number, string>();
  for (const [inline, name] of entries) {
    const autoPop = inline | 0x0400;
    labels.set(inline, `${name} $${hex(inline, 4)}`);
    labels.set(autoPop, `${name} $${hex(autoPop, 4)} (auto-pop)`);
  }
  return labels;
}
