import { deviceModels } from "../src/components/devices/models.ts";
import type { CompositionDefinition } from "../src/machines/language/composition.ts";
import type { XtStorageRegion } from "./interactive/xt-inspection.ts";

/** Publish only unconditional reads of physical RAM and ROM declared on the XT board. */
export function xtStorageRegions(machine: CompositionDefinition): XtStorageRegion[] {
  if (machine.connection.kind !== "mapped") throw new Error("Expected an XT memory map.");
  return machine.connection.regions.flatMap<XtStorageRegion>(region => {
    const window = "window" in region ? region.window : undefined;
    const route = window?.read[0];
    if (window && (window.read.length !== 1 || route?.when.length)) throw new Error("XT inspector needs a static read mapping.");
    const target = "component" in region ? { component: region.component, offset: 0 } : route?.target;
    if (!target || typeof target === "string") return [];
    const component = machine.components.find(part => part.name === target.component);
    if (component?.kind === "ibm-ega") return [{ start: region.start, size: deviceModels["ibm-ega"].size, component: "ega", offset: 0 } satisfies XtStorageRegion];
    if (!component || !("size" in component)) return [];
    const { name } = component;
    if (name !== "ram" && name !== "video" && name !== "bios" && name !== "basic" && name !== "option" && name !== "adapter") throw new Error("Unknown XT storage: " + name);
    return [{ start: region.start, size: window?.size ?? component.size, component: name, offset: target.offset }];
  });
}
