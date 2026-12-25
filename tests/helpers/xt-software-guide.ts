import { readFileSync } from "node:fs";
import type { XtCheckpoint } from "../../site/interactive/xt-rom-guide.js";

type Observation = NonNullable<XtCheckpoint["expect"]>;

export function ultimaSteps<T extends Observation>(id: string) {
  return xtSoftwareSteps<T>("docs/machines/pc-xt-ultima-v.md", id);
}

export function xtSoftwareSteps<T extends Observation>(chapter: string, id: string) {
  const guide = readFileSync(chapter, "utf8");
  for (const [, json] of guide.matchAll(/^```json\n([\s\S]*?)^```$/gm)) {
    const tour: { id: string; steps: (XtCheckpoint & { execution: string; expect: T })[] } = JSON.parse(json!);
    if (tour.id === id) return tour.steps;
  }
  throw new Error(`Missing walkthrough in ${chapter}: ${id}`);
}
