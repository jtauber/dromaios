import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import type { createApple2Session } from "./apple2-session.js";
import { apple2Directory } from "./apple2-file-stops.js";
import { mliFields, mliServices, word } from "./apple2-mli-parameters.js";
import { prodosAllocation, prodosOpenFile, validProdosAllocation, type ProdosAllocation } from "./apple2-prodos-transfer.js";
import { observeProdosRead, validProdosRead, type ProdosReadTrace } from "./apple2-prodos-read.js";
import type { DosRead } from "./dos33-reads.js";
import { hex } from "./6502-disassembly.js";

export { mliFields, mliServices };

type Machine = ReturnType<typeof createApple2Session>["machine"];
type Bytes = readonly number[];
const errors: Record<number, string> = {
  0x27: "I/O error", 0x2b: "Write protected", 0x44: "Path not found", 0x45: "Volume not found",
  0x46: "File not found", 0x47: "Duplicate filename", 0x48: "Disk full", 0x4c: "End of file", 0x4d: "Position out of range",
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

export interface OpenFile { ref: number; path: string; buffer: number; mark: number; eof?: number }
interface Request {
  pc: number; sp: number; command: number; params: number; input: Bytes; path: string; mark: number; sample: Bytes;
}
const historyLimit = 64;
export interface MliState {
  active?: Request; files: OpenFile[]; prefix: string; history?: MliCall[];
  read?: ProdosReadTrace;
}
export interface MliCall extends Request {
  result?: { error: number; output: Bytes; sample: Bytes };
  allocation?: ProdosAllocation;
}
export type MliStop = { phase: "call" | "return" | "error"; command?: number; path?: string };

type MliPoint = MliStop & { enabled: boolean };

export function describeMliStop(point: MliStop) {
  return [point.phase, point.command === undefined ? "any service" : mliServices[point.command]?.[0], point.path].filter(Boolean).join(" · ");
}

export function decodeMliStops(text: string | null): MliPoint[] {
  try {
    const saved = JSON.parse(text ?? "[]");
    return Array.isArray(saved) ? saved.filter(p => p && typeof p.enabled === "boolean" &&
      ["call", "return", "error"].includes(p.phase) &&
      (p.command === undefined || Number.isInteger(p.command) && mliServices[p.command]) &&
      (p.path === undefined || typeof p.path === "string" && /^[A-Z0-9./]{1,64}$/.test(p.path))) : [];
  } catch { return []; }
}

export function checkMliState(state: MliState) {
  const valid = (value: number, max: number) => Number.isInteger(value) && value >= 0 && value <= max;
  const path = (value: string) => typeof value === "string" && /^[ -~]{0,129}$/.test(value);
  const bytes = (value: Bytes, length: number) => Array.isArray(value) && value.length <= length && value.every(b => valid(b, 255));
  const request = (call: Request) => call && valid(call.pc, 0xbffa) && valid(call.sp, 255) && valid(call.command, 255) &&
    valid(call.params, 65535) && path(call.path) && valid(call.mark, 0xffffff) && bytes(call.input, 18) &&
    (!call.input.length || call.input.length === (mliServices[call.command]?.[1] ?? 1)) && bytes(call.sample, 16);
  const returned = (call: MliCall) => request(call) && call.result && valid(call.result.error, 255) &&
    bytes(call.result.output, 18) && call.result.output.length === call.input.length && bytes(call.result.sample, 16) &&
    (call.allocation === undefined || validProdosAllocation(call, call.allocation));
  if (!state || !path(state.prefix) || !Array.isArray(state.files) || state.files.length > 255 ||
    !state.files.every(f => f && f.ref !== 0 && valid(f.ref, 255) && path(f.path) && valid(f.buffer, 65535) &&
      valid(f.mark, 0xffffff) && (f.eof === undefined || valid(f.eof, 0xffffff))) ||
    new Set(state.files.map(f => f.ref)).size !== state.files.length ||
    state.active !== undefined && (!request(state.active) || "result" in state.active || "allocation" in state.active) ||
    state.read !== undefined && (state.active?.command !== 0xca || !validProdosRead(state.read) ||
      !state.files.some(f => f.ref === state.active!.input[1] && f.path === state.active!.path && f.buffer === state.read!.buffer)) ||
    state.history !== undefined && (!Array.isArray(state.history) || state.history.length > historyLimit || !state.history.every(returned))) {
    throw new Error("Invalid ProDOS inspector state.");
  }
}

export function mliDescription(call: MliCall, showStatus = true) {
  const { command, path, result } = call;
  const status = !result ? "call" : !result.error ? "OK" : `$${hex(result.error, 2)} ${errors[result.error] ?? "error"}`;
  const label = `${mliServices[command]?.[0] ?? "MLI"} $${hex(command, 2)}`;
  const { ref } = mliFields(call);
  return [label, ref ? `#${ref}` : "", path, showStatus && status].filter(Boolean).join(" · ");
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
  let active: Request | undefined, prefix = "", points: readonly MliPoint[] = [], reason: string | undefined;
  let revision = 0, event: MliCall | undefined;

  function begin(machine: Machine, pc: number, sp: number): Request {
    const command = machine.ram.read(pc + 3), params = word(capture(machine, pc + 4, 2), 0);
    const input = capture(machine, params, mliServices[command]?.[1] ?? 1);
    const call: Request = { command, params, pc, sp, input, path: "", mark: 0, sample: [] };
    if (!input.length) return call;
    const { pathAddress, ref, buffer, count } = mliFields(call);
    if (pathAddress !== undefined) {
      const name = pathAt(machine, pathAddress);
      call.path = name && !name.startsWith("/") && prefix ? prefix + name : name;
    } else if (ref) {
      const file = files.get(ref);
      if (file) { call.path = file.path; call.mark = file.mark; }
      if (command === 0xca && file && file.buffer <= 0xbc00) {
        const image = machine.disk.inspectMedium()?.snapshot();
        const volume = image && apple2Directory(image).volume;
        const live = volume && prodosOpenFile(machine, volume, file);
        reading = { buffer: file.buffer, sectors: [], copies: [] };
        if (live && live.mark === file.mark && live.data && live.blocks[Math.floor(file.mark / 512)] === live.data) {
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
      if (buffer !== undefined && (command === 0xd2 || command === 0xd3)) file.buffer = buffer;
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

  return {
    get history(): readonly MliCall[] { return history; },
    get active() { return active; },
    get readSectors() { return reading?.sectors; },
    get files() { return files.values(); },
    get revision() { return revision; },
    get event() { return event; },
    get reason() { return reason; },
    get points() { return points; },
    setPoints(next: readonly MliPoint[]) { points = next; },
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
          read: structuredClone(reading) };
      }
    },
    reset(state?: MliState) {
      history.length = 0; files.clear(); reason = undefined; event = undefined; revision++;
      active = state?.active; prefix = state?.prefix ?? "";
      reading = structuredClone(state?.read);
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
      } else if (active && after.pc === active.pc + 6 && after.sp === active.sp && record.instruction.bytes[0] === 0x40) {
        call = finish(machine, active, after.flags.c ? after.a : 0);
        active = undefined;
        if (call.path) {
          const image = machine.disk.inspectMedium()?.snapshot();
          const volume = image && apple2Directory(image).volume;
          if (image && volume) {
            const { ref } = mliFields(call);
            call.allocation = prodosAllocation(machine, image, volume, call, ref ? files.get(ref) : undefined, reading);
          }
        }
        reading = undefined;
        history.unshift(call);
        if (history.length > historyLimit) history.pop();
      } else {
        if (reading) observeProdosRead(reading, machine, record, sector);
        return;
      }
      event = call;
      revision++;
      const match = points.find(stop => stop.enabled && (stop.command === undefined || stop.command === call.command) &&
        (!stop.path || stop.path === call.path || call.path.endsWith("/" + stop.path)) &&
        (stop.phase === "error" ? call.result?.error : stop.phase === (call.result ? "return" : "call")));
      if (match) {
        reason = `ProDOS ${match.phase} · ${mliDescription(call, !!call.result)} · $${hex(before.pc)} → $${hex(after.pc)}`;
      }
      return call;
    },
  };
}
export type Apple2Mli = ReturnType<typeof createApple2Mli>;
