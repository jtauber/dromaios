import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import type { createApple2Session } from "./apple2-session.js";
import { apple2Directory } from "./apple2-file-stops.js";
import { mliFields, mliServices, word } from "./apple2-mli-parameters.js";
import { canChangeLayout, matchProdosWatch, prodosChanges, prodosLayout, validProdosChanges, validProdosLayout,
  validProdosWatch, type ProdosChanges, type ProdosLayout, type ProdosWatch } from "./apple2-prodos-changes.js";
import { prodosAllocation, prodosOpenFile, validProdosAllocation, type ProdosAllocation } from "./apple2-prodos-transfer.js";
import { matchesProdosBuffer, observeProdosRead, observeProdosSector, overlapsProdosBuffer, validProdosFill, validProdosRead,
  type ProdosFill, type ProdosReadTrace } from "./apple2-prodos-read.js";
import type { DosRead } from "./dos33-reads.js";
import { hex } from "./6502-disassembly.js";
import { captureProdosWrite, describeDifferences, describeWrite, matchesWrite, validProdosWrites, validWriteStop,
  writeLimit, type ProdosWrite, type ProdosWriteStop } from "./apple2-prodos-writes.js";
import type { Dos33SectorWrite } from "../../src/components/devices/dos33-disk.js";
import { sectorLabel } from "./dos33-catalogue.js";

export { mliFields, mliServices };

type Machine = ReturnType<typeof createApple2Session>["machine"];
type Bytes = readonly number[];
const errors: Record<number, string> = {
  0x27: "I/O error", 0x2b: "Write protected", 0x44: "Path not found", 0x45: "Volume not found",
  0x46: "File not found", 0x47: "Duplicate filename", 0x48: "Disk full", 0x4c: "End of file", 0x4d: "Position out of range",
  0x51: "Invalid directory structure",
};
function capture(machine: Machine, address: number, length: number) {
  if (address + length > 0xc000) return [];
  return Array.from({ length }, (_, i) => machine.ram.read(address + i));
}
function pathAt(machine: Machine, address: number) {
  if (address >= 0xc000) return "";
  const size = machine.ram.read(address);
  if (!size || size > 64) return "";
  const name = String.fromCharCode(...capture(machine, address + 1, size).map(b => b & 127));
  return /^[ -~]+$/.test(name) ? name.toUpperCase() : "";
}

export interface OpenFile { ref: number; path: string; buffer: number; mark: number; eof?: number; fill?: ProdosFill }
interface Request {
  pc: number; sp: number; command: number; params: number; input: Bytes; path: string; mark: number; sample: Bytes;
  newPath?: string;
  writes?: ProdosWrite[];
}
const historyLimit = 64;

function needsWriteMap(command: number) {
  // WRITE_BLOCK and SET_FILE_INFO can touch metadata. A READ or SET_MARK
  // that changes the resident block can first flush a dirty buffer.
  return canChangeLayout(command) || [0x81, 0xc3, 0xca, 0xce].includes(command);
}
export interface MliState {
  active?: Request; files: OpenFile[]; prefix: string; history?: MliCall[];
  read?: ProdosReadTrace;
  layout?: ProdosLayout;
}
export interface MliCall extends Request {
  result?: { error: number; output: Bytes; sample: Bytes };
  allocation?: ProdosAllocation;
  changes?: ProdosChanges;
}
export type MliStop = ProdosWatch | ProdosWriteStop | { phase: "call" | "return" | "error"; command?: number; path?: string };

type MliPoint = MliStop & { enabled: boolean };

export function describeMliStop(point: MliStop) {
  if (point.phase === "filename") return `Watch filename · ${point.path}`;
  if (point.phase === "block") return `Watch block ${point.block} · ${point.volume}`;
  const action = point.phase === "write"
    ? [point.role ?? "Any sector", "write", point.changedOnly && "(changed only)",
      point.number && `#${point.number} ${sectorLabel(point.index!)}`].filter(Boolean).join(" ")
    : point.phase;
  return [action, point.command === undefined ? "any service" : mliServices[point.command]?.[0], point.path].filter(Boolean).join(" · ");
}

export function decodeMliStops(text: string | null): MliPoint[] {
  try {
    const saved = JSON.parse(text ?? "[]");
    return Array.isArray(saved) ? saved.filter(p => p && typeof p.enabled === "boolean" &&
      (validProdosWatch(p) || (p.phase === "write" ? validWriteStop(p) : ["call", "return", "error"].includes(p.phase)) &&
      (p.command === undefined || Number.isInteger(p.command) && mliServices[p.command]) &&
      (p.path === undefined || typeof p.path === "string" && /^[A-Z0-9./]{1,129}$/.test(p.path)))) : [];
  } catch { return []; }
}

export function checkMliState(state: MliState) {
  const valid = (value: number, max: number) => Number.isInteger(value) && value >= 0 && value <= max;
  const path = (value: string) => typeof value === "string" && /^[ -~]{0,129}$/.test(value);
  const bytes = (value: Bytes, length: number) => Array.isArray(value) && value.length <= length && value.every(b => valid(b, 255));
  const request = (call: Request) => call && valid(call.pc, 0xbffa) && valid(call.sp, 255) && valid(call.command, 255) &&
    (call.writes === undefined || validProdosWrites(call.writes)) &&
    (call.newPath === undefined || call.command === 0xc2 && path(call.newPath)) &&
    valid(call.params, 65535) && path(call.path) && valid(call.mark, 0xffffff) && bytes(call.input, 18) &&
    (!call.input.length || call.input.length === (mliServices[call.command]?.[1] ?? 1)) && bytes(call.sample, 16);
  const returned = (call: MliCall) => request(call) && call.result && valid(call.result.error, 255) &&
    (call.changes === undefined || !call.result.error && canChangeLayout(call.command) && validProdosChanges(call.changes)) &&
    bytes(call.result.output, 18) && call.result.output.length === call.input.length && bytes(call.result.sample, 16) &&
    (call.allocation === undefined || validProdosAllocation(call, call.allocation));
  function validTrace(call: Request, trace: ProdosReadTrace) {
    if (!validProdosRead(trace) || !call.input.length) return false;
    if (call.command !== 0xca && (trace.cached !== undefined || trace.load || trace.copies.length)) return false;
    if (call.command === 0xc8) return mliFields(call).buffer === trace.buffer;
    return (call.command === 0xca || call.command === 0xce) && state.files.some(f =>
      f.ref === call.input[1] && f.path === call.path && f.buffer === trace.buffer);
  }
  if (!state || !path(state.prefix) || !Array.isArray(state.files) || state.files.length > 255 ||
    !state.files.every(f => f && f.ref !== 0 && valid(f.ref, 255) && path(f.path) && valid(f.buffer, 65535) &&
      valid(f.mark, 0xffffff) && (f.eof === undefined || valid(f.eof, 0xffffff)) &&
      (f.fill === undefined || validProdosFill(f.fill) && f.fill.buffer === f.buffer)) ||
    new Set(state.files.map(f => f.ref)).size !== state.files.length ||
    state.active !== undefined && (!request(state.active) || "result" in state.active || "allocation" in state.active || "changes" in state.active) ||
    state.layout !== undefined && (!state.active || !needsWriteMap(state.active.command) || !validProdosLayout(state.layout)) ||
    state.read !== undefined && (!state.active || !validTrace(state.active, state.read)) ||
    state.history !== undefined && (!Array.isArray(state.history) || state.history.length > historyLimit || !state.history.every(returned))) {
    throw new Error("Invalid ProDOS inspector state.");
  }
}

export function mliDescription(call: MliCall, showStatus = true) {
  const { command, path, result } = call;
  const status = !result ? "call" : !result.error ? "OK" : `$${hex(result.error, 2)} ${errors[result.error] ?? "error"}`;
  const label = `${mliServices[command]?.[0] ?? "MLI"} $${hex(command, 2)}`;
  const { ref } = mliFields(call);
  const names = call.newPath ? `${path} → ${call.newPath}` : path;
  return [label, ref ? `#${ref}` : "", names, showStatus && status].filter(Boolean).join(" · ");
}

function stopReason(stop: MliPoint, call: MliCall, write?: ProdosWrite) {
  if (!stop.enabled) return;
  if (stop.phase === "filename" || stop.phase === "block") {
    return call.changes && matchProdosWatch(stop, call.changes);
  }
  if (stop.command !== undefined && stop.command !== call.command) return;
  if (stop.path && ![call.path, call.newPath].some(path => path === stop.path || path?.endsWith("/" + stop.path))) return;
  if (write) {
    if (stop.phase === "write" && matchesWrite(stop, write)) return describeMliStop(stop);
    return;
  }
  if (stop.phase === "error" ? call.result?.error : stop.phase === (call.result ? "return" : "call")) {
    return `ProDOS ${stop.phase}`;
  }
}

function mliEntry(machine: Machine, pc: number) {
  const { ram } = machine;
  return pc <= 0xbffa && ram.read(pc) === 0x20 && ram.read(pc + 1) === 0 && ram.read(pc + 2) === 0xbf
    && ram.read(0xbf00) === 0x4c && ram.read(0xbf02) === 0xbf;
}

/** Observe JSR and the matching RTI. Never dispatch an MLI command on behalf of the guest. */
export function createApple2Mli() {
  const history: MliCall[] = [], files = new Map<number, OpenFile>();
  let reading: ProdosReadTrace | undefined;
  let layout: ProdosLayout | undefined;
  let active: Request | undefined, prefix = "", points: readonly MliPoint[] = [], reason: string | undefined;
  let revision = 0, event: MliCall | undefined;

  function begin(machine: Machine, pc: number, sp: number): Request {
    const command = machine.ram.read(pc + 3), params = word(capture(machine, pc + 4, 2), 0);
    const input = capture(machine, params, mliServices[command]?.[1] ?? 1);
    const call: Request = { command, params, pc, sp, input, path: "", mark: 0, sample: [] };
    if (!input.length) return call;
    const { pathAddress, newPathAddress, ref, buffer, count } = mliFields(call);
    if (pathAddress !== undefined) {
      const resolve = (address: number) => {
        const name = pathAt(machine, address);
        return name && !name.startsWith("/") && prefix ? prefix + name : name;
      };
      call.path = resolve(pathAddress);
      if (newPathAddress !== undefined) call.newPath = resolve(newPathAddress);
      if (command === 0xc8 && buffer !== undefined && buffer <= 0xbc00) {
        reading = { buffer, sectors: [], copies: [] };
      }
    } else if (ref) {
      const file = files.get(ref);
      if (file) { call.path = file.path; call.mark = file.mark; }
      if ((command === 0xca || command === 0xce) && file && file.buffer <= 0xbc00) {
        const image = machine.disk.inspectMedium()?.snapshot();
        const volume = image && apple2Directory(image).volume;
        const live = volume && prodosOpenFile(machine, volume, file);
        reading = { buffer: file.buffer, sectors: [], copies: [] };
        if (file.fill && (!live || !image || file.fill.block !== live.data ||
            !matchesProdosBuffer(machine, image, file.buffer, live.data))) delete file.fill;
        if (command === 0xca && live && live.mark === file.mark && live.data && live.blocks[Math.floor(file.mark / 512)] === live.data) {
          reading.cached = live.data;
        }
      }
    }
    if (command === 0xcb && buffer !== undefined && count !== undefined) call.sample = capture(machine, buffer, Math.min(count, 16));
    return call;
  }

  function finish(machine: Machine, request: Request, error: number): MliCall {
    const { command, params, path } = request;
    const output = capture(machine, params, request.input.length);
    const result = { error, output, sample: [] as Bytes };
    const call: MliCall = { ...request, result };
    if (error || !output.length) return call;
    const { ref, buffer, actual, position } = mliFields(call);
    if (command === 0xc6 || command === 0xc7) {
      const name = command === 0xc6 ? path : pathAt(machine, word(output, 1));
      prefix = name ? name.replace(/\/?$/, "/") : "";
    }
    if (command === 0xca && buffer !== undefined && actual !== undefined) {
      result.sample = capture(machine, buffer, Math.min(16, actual));
    }
    if (ref === undefined) return call;
    const file = files.get(ref);
    if (command === 0xc8 && ref) files.set(ref, { ref, path, buffer: buffer!, mark: 0 });
    else if (command === 0xcc) {
      if (ref) files.delete(ref); else files.clear();
    } else if (file) {
      if (command === 0xcb || command === 0xd0 || command === 0xd2) delete file.fill;
      if (buffer !== undefined && (command === 0xd2 || command === 0xd3)) {
        if (buffer !== file.buffer) delete file.fill;
        file.buffer = buffer;
      }
      if (actual !== undefined) file.mark += actual;
      if (command === 0xcb) file.eof = Math.max(file.eof ?? 0, file.mark);
      if (command === 0xce || command === 0xcf) file.mark = position!;
      if (command === 0xd0 || command === 0xd1) {
        file.eof = position!;
        file.mark = Math.min(file.mark, position!);
      }
    }
    return call;
  }

  function captureAllocation(machine: Machine, call: MliCall) {
    if (!call.path && !layout) return;
    const image = machine.disk.inspectMedium()?.snapshot();
    const volume = image && apple2Directory(image).volume;
    const { ref } = mliFields(call);
    const file = ref ? files.get(ref) : undefined;
    if (image && volume) {
      if (layout && canChangeLayout(call.command) && !call.result?.error) {
        const current = prodosLayout(volume);
        if (current) call.changes = prodosChanges(layout, current);
      }
      if (call.path) call.allocation = prodosAllocation(machine, image, volume, call, file, reading);
    }
    // Keep the entry evidence until the earlier copies in this call have
    // been attributed. Even an unsuccessful refill can damage the old block.
    if (!file || !reading) return;
    const cache = call.allocation?.cache;
    if (cache?.fill) file.fill = cache.fill;
    else if (cache?.zeroed || reading.sectors.some(s => overlapsProdosBuffer(s.buffer, file.buffer))) delete file.fill;
  }

  function sectorReturned(sector: DosRead) {
    // A transfer for another file or a raw READ_BLOCK can reuse these pages.
    const ref = reading && active && mliFields(active).ref;
    for (const file of files.values()) {
      if (file.fill && file.ref !== ref && overlapsProdosBuffer(sector.buffer, file.buffer)) delete file.fill;
    }
    if (reading && sector.driver === "ProDOS") observeProdosSector(reading, sector);
  }

  return {
    get history(): readonly MliCall[] { return history; },
    fillCall(origin: ProdosFill) {
      return history.find(call => {
        const fill = call.allocation?.cache?.fill;
        return fill && fill.ticks === origin.ticks && fill.pc === origin.pc && fill.command === origin.command &&
          fill.buffer === origin.buffer && fill.block === origin.block;
      });
    },
    get active() { return active; },
    get readSectors() { return reading?.sectors; },
    get files() { return files.values(); },
    get revision() { return revision; },
    get event() { return event; },
    get reason() { return reason; },
    get points() { return points; },
    setPoints(next: readonly MliPoint[]) { points = next; },
    sectorWritten(machine: Machine, sector: Dos33SectorWrite, previous: readonly number[], buffer: number) {
      if (!active) return;
      const writes = active.writes ?? [];
      const number = (writes.at(-1)?.number ?? 0) + 1;
      const write = captureProdosWrite(machine, layout, files.values(), number, sector, previous, buffer);
      const call = { ...active, writes: [...writes, write].slice(-writeLimit) };
      active = call;
      revision++;
      if (points.some(point => stopReason(point, call, write))) {
        reason = `${mliDescription(call, false)} at $${hex(call.pc)} · ${describeWrite(write)} · ${describeDifferences(write)} · $D5DF → $D5E2`;
      }
      return write;
    },
    writer(write: ProdosWrite) {
      return active?.writes?.includes(write) ? active : history.find(call => call.writes?.includes(write));
    },
    flushing(buffer: number) {
      // A WRITE that crosses a block boundary can flush the previous block.
      if (!active || ![0xcb, 0xcc, 0xcd].includes(active.command)) return;
      const { ref } = mliFields(active);
      if (ref === undefined || (!ref && active.command === 0xcb)) return;
      const matches = Array.from(files.values()).filter(f => (!ref || f.ref === ref) && f.buffer === buffer);
      return matches.length === 1 ? matches[0] : undefined;
    },
    snapshot(): MliState | undefined {
      if (active || files.size || prefix || history.length) {
        return { active, files: Array.from(files.values(), f => ({ ...f })), prefix, history: history.slice(),
          read: structuredClone(reading), layout };
      }
    },
    reset(state?: MliState) {
      history.length = 0; files.clear(); reason = undefined; event = undefined; revision++;
      active = state?.active; prefix = state?.prefix ?? "";
      reading = structuredClone(state?.read);
      layout = state?.layout;
      history.push(...state?.history ?? []);
      for (const file of state?.files ?? []) files.set(file.ref, { ...file });
    },
    observe(machine: Machine, record: Cpu6502StepRecord, sector?: DosRead): MliCall | undefined {
      reason = undefined; event = undefined;
      const { before, after } = record;
      let call: MliCall;
      if (after.pc === 0xbf00 && record.instruction.bytes[0] === 0x20 && mliEntry(machine, before.pc)) {
        reading = undefined;
        call = active = begin(machine, before.pc, before.sp);
        layout = undefined;
        if (needsWriteMap(call.command)) {
          const image = machine.disk.inspectMedium()?.snapshot();
          const volume = image && apple2Directory(image).volume;
          if (volume) layout = prodosLayout(volume);
        }
      } else if (active && after.pc === active.pc + 6 && after.sp === active.sp && record.instruction.bytes[0] === 0x40) {
        call = finish(machine, active, after.flags.c ? after.a : 0);
        active = undefined;
        captureAllocation(machine, call);
        layout = undefined;
        reading = undefined;
        history.unshift(call);
        if (history.length > historyLimit) history.pop();
      } else {
        if (sector) sectorReturned(sector);
        if (reading && active?.command === 0xca) observeProdosRead(reading, machine, record);
        return;
      }
      event = call;
      revision++;
      const matches = points.map(stop => stopReason(stop, call)).filter(Boolean);
      if (matches.length) {
        reason = `${matches.join(" · ")} · ${mliDescription(call, !!call.result)} · $${hex(before.pc)} → $${hex(after.pc)}`;
      }
      return call;
    },
  };
}
export type Apple2Mli = ReturnType<typeof createApple2Mli>;
