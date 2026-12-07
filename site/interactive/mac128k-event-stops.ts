import { checkUnsigned } from "../../src/components/validation.js";
import { hex } from "./hex.js";
import { macEventKind } from "./mac128k-inspection.js";
import type { MacDeliveredEvent } from "./mac128k-events.js";

type EventCondition = { readonly kind: number; readonly windowPointer?: number };
type EventStop = EventCondition & { readonly enabled: boolean };
const hasWindowMessage = (kind: number) => kind === 6 || kind === 8; // updateEvt, activateEvt
const key = (point: EventCondition) => `${point.kind}:${point.windowPointer ?? "*"}`;

/** Window messages carry a guest pointer. Their high byte is outside the 68000 address bus. */
export function macEventCondition(event: MacDeliveredEvent, onlyThisWindow: boolean): EventCondition {
  const pointer = event.message & 0xffffff;
  return onlyThisWindow && hasWindowMessage(event.kind) && pointer
    ? { kind: event.kind, windowPointer: pointer } : { kind: event.kind };
}

function describe({ kind, windowPointer }: EventCondition): string {
  const name = macEventKind(kind);
  return (name === "event" ? `event $${hex(kind, 4)}` : name)
    + (windowPointer === undefined ? "" : ` · window $${hex(windowPointer, 6)}`);
}

export function createMacEventStops() {
  let points: readonly EventStop[] = [];
  function validate(values: readonly EventStop[]): readonly EventStop[] {
    if (!Array.isArray(values) || values.length > 64) throw new RangeError("Keep at most 64 event stops.");
    const seen = new Set<string>();
    return values.map(({ kind, windowPointer, enabled }) => {
      checkUnsigned("Macintosh event kind", kind, 0xffff);
      if (!kind || typeof enabled !== "boolean") throw new Error("Invalid delivered event stop.");
      if (windowPointer !== undefined) {
        checkUnsigned("Window pointer", windowPointer, 0xffffff);
        if (!windowPointer || !hasWindowMessage(kind)) throw new Error("Only window events have a window pointer.");
      }
      const point = { kind, windowPointer, enabled }, id = key(point);
      if (seen.has(id)) throw new Error("Event stops must be distinct.");
      seen.add(id);
      return point;
    });
  }
  return {
    key, describe, values: () => points,
    set(values: readonly EventStop[]) { points = validate(values); },
    decode(saved: string | null): readonly EventStop[] {
      try { return validate(JSON.parse(saved ?? "[]")); }
      catch { return []; }
    },
    /** The inspector keeps its last capture across idle polls. Only a fresh return can stop execution. */
    hit(previous: MacDeliveredEvent | undefined, current: MacDeliveredEvent | undefined): string | undefined {
      if (!current || current === previous || !points.length) return;
      const event = macEventCondition(current, true);
      if (points.some(p => p.enabled && p.kind === event.kind && (p.windowPointer === undefined || p.windowPointer === event.windowPointer))) {
        return `Delivered ${describe(event)} · _GetNextEvent returned to $${hex(current.returnPc, 6)}`;
      }
    },
  };
}
