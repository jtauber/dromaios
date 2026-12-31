import { decodeGcr, fields, locateByte, trackCell, trackLayout, validData,
  type D64Sector } from "../../src/machines/6502/commodore-1541/disk.js";
import type { ChannelSignal, Drive1541 } from "../../src/machines/6502/commodore-1541/drive.js";
import { hex } from "./6502-disassembly.js";
import { sectorLabel } from "./c64-files.js";
import { C64SectorWrites, type C64SectorWrite } from "./c64-sector-writes.js";

export type TrackCondition = D64Sector & (
  | { kind: "sync"; field: "header" | "data" }
  | { kind: "ready"; field: "header" | "data"; offset: number }
  | { kind: "decoded" | "written" }
);
export type TrackPoint = TrackCondition & { enabled: boolean };
export type TrackEvent = TrackCondition & { clock: number; pc: number; value?: number };
export type TrackTarget = { kind: "track"; label: string; note: string; condition: TrackCondition; boot?: boolean };
type Activity = D64Sector & { reads: number; writes: number; last: TrackEvent };
type PartialRead = D64Sector & { bytes: number[] };
export interface TrackSnapshot {
  readonly activity: readonly Activity[];
  readonly recent: readonly TrackEvent[];
  readonly pending: boolean;
  readonly partial?: PartialRead;
}

const dataLength = fields.gap - fields.data;
function sectorValid(p: D64Sector) {
  return !!p && Number.isInteger(p.track) && Number.isInteger(p.sector) &&
    p.sector >= 0 && p.sector < (trackLayout(p.track)?.sectors ?? 0);
}
function valid(p: TrackCondition) {
  if (!sectorValid(p)) return false;
  if (p.kind === "decoded" || p.kind === "written") return true;
  if (p.kind !== "sync" && p.kind !== "ready") return false;
  if (p.field !== "header" && p.field !== "data") return false;
  return p.kind === "sync" || Number.isInteger(p.offset) && p.offset >= 0 &&
    p.offset < (p.field === "header" ? fields.headerGap - fields.header : dataLength);
}
export function decodeTrackStops(text: string | null): TrackPoint[] {
  try {
    const points = JSON.parse(text ?? "[]");
    return Array.isArray(points) ? points.filter(p => valid(p) && typeof p.enabled === "boolean") : [];
  } catch { return []; }
}
export function describeTrackStop(p: TrackCondition) {
  const name = sectorLabel(p) + " · ";
  if (p.kind === "sync") return name + p.field + " SYNC";
  if (p.kind === "ready") return name + p.field + " GCR +$" + hex(p.offset);
  return name + (p.kind === "decoded" ? "sector decoded" : "write accepted");
}
export function matchesTrack(point: TrackCondition, event: TrackEvent) {
  return point.track === event.track && point.sector === event.sector && point.kind === event.kind &&
    (!("field" in point) || "field" in event && point.field === event.field) &&
    (point.kind !== "ready" || event.kind === "ready" && point.offset === event.offset);
}
export function trackEventDetail(event: TrackEvent) {
  return describeTrackStop(event) + (event.value === undefined ? "" : " = $" + hex(event.value, 2)) +
    " · 1541 $" + hex(event.pc) + " · clock " + event.clock.toLocaleString("en-US");
}

const limit = 16;
function validate(saved: TrackSnapshot, drive: Drive1541) {
  if (!saved) throw new Error("Missing 1541 track history.");
  const count = (v: number) => Number.isSafeInteger(v) && v >= 0 && v <= drive.clock;
  const byte = (v: number) => Number.isInteger(v) && v >= 0 && v <= 255;
  const event = (e: TrackEvent) => valid(e) && count(e.clock) && Number.isInteger(e.pc) && e.pc >= 0 && e.pc <= 0xffff &&
    (e.kind === "ready" ? e.value !== undefined && byte(e.value) : e.value === undefined);
  const { activity, recent, partial } = saved;
  if (!drive.disk || !Array.isArray(activity) || activity.length > 683 || !Array.isArray(recent) ||
      recent.length > limit || !recent.every(event) || typeof saved.pending !== "boolean" ||
      saved.pending && recent.at(-1)?.kind !== "ready" ||
      activity.some(a => !sectorValid(a) || !count(a.reads) || !count(a.writes) || !event(a.last) ||
        a.last.track !== a.track || a.last.sector !== a.sector || a.last.kind !== "decoded" && a.last.kind !== "written") ||
      new Set(activity.map(sectorLabel)).size !== activity.length ||
      partial !== undefined && (!sectorValid(partial) || !Array.isArray(partial.bytes) || partial.bytes.length >= dataLength ||
        !partial.bytes.every(byte))) throw new Error("Invalid 1541 track history.");
}

/** Follow the shift register and actual VIA2 reads independently of the DOS job queue. */
export function observeTrack(drive?: Drive1541, saved?: TrackSnapshot) {
  if (!drive) {
    if (saved !== undefined) throw new Error("Missing drive for 1541 track history.");
    return;
  }
  if (saved !== undefined) validate(saved, drive);
  const activity = new Map<string, Activity>(saved?.activity.map(a => [sectorLabel(a), a]));
  const recent = saved?.recent.slice() ?? [];
  const writes = new C64SectorWrites();
  let partial = saved?.partial && { ...saved.partial, bytes: saved.partial.bytes.slice() };
  const last = recent.at(-1);
  let ready = saved?.pending && last?.kind === "ready" ? last : undefined;
  const observer = {
    activity, recent, writes,
    observe: undefined as ((event: TrackEvent, write?: C64SectorWrite) => void) | undefined,
    snapshot(): TrackSnapshot {
      return { activity: [...activity.values()], recent: recent.slice(), pending: !!ready,
        ...(partial && { partial: { ...partial, bytes: partial.bytes.slice() } }) };
    },
  };
  function publish(event: TrackEvent) {
    if (event.kind === "decoded" || event.kind === "written") {
      const key = sectorLabel(event), previous = activity.get(key);
      activity.set(key, { track: event.track, sector: event.sector, last: event,
        reads: (previous?.reads ?? 0) + (event.kind === "decoded" ? 1 : 0),
        writes: (previous?.writes ?? 0) + (event.kind === "written" ? 1 : 0) });
    }
    recent.push(event);
    if (recent.length > limit) recent.shift();
    const write = event.kind === "written" && drive?.disk ? writes.record(drive.disk, event.pc, event.clock) : undefined;
    observer.observe?.(event, write);
  }
  function observe(signal: ChannelSignal, pc: number) {
    const { clock } = signal;
    if (signal.kind === "input") {
      // The spindle keeps turning while the 6502 polls V. Attribute the read
      // to the latched byte, never to the head's position at the LDA.
      const source = ready;
      ready = undefined;
      if (!source || source.field !== "data" || source.value !== signal.value) return;
      const { track, sector, offset } = source;
      if (clock - source.clock > trackLayout(track)!.byteClocks) return;
      if (offset === 0) partial = { track, sector, bytes: [] };
      if (!partial || partial.track !== track || partial.sector !== sector || partial.bytes.length !== offset) {
        partial = undefined;
        return;
      }
      partial.bytes.push(signal.value);
      if (partial.bytes.length !== dataLength) return;
      const bytes = decodeGcr(partial.bytes);
      partial = undefined;
      if (bytes && validData(bytes)) publish({ kind: "decoded", track, sector, clock, pc });
      return;
    }
    ready = undefined;
    if (signal.kind === "written") {
      partial = undefined;
      publish({ ...signal, pc });
      return;
    }
    const { track, position } = signal;
    const cell = trackCell(track, position);
    const { field, sector, offset } = locateByte(track, cell >> 3);
    if (signal.kind === "sync") {
      partial = undefined;
      if (field === "headerSync" || field === "dataSync") {
        publish({ kind: "sync", field: field === "headerSync" ? "header" : "data", track, sector, clock, pc });
      }
    } else if ((cell & 7) === 7 && (field === "header" || field === "data")) {
      ready = { kind: "ready", track, sector, field, offset, clock, pc, value: signal.value };
      publish(ready);
    }
  }
  drive.channel = {
    observe,
    mount() { activity.clear(); writes.clear(); recent.length = 0; ready = partial = undefined; },
  };
  return observer;
}
