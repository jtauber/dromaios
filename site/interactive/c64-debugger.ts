import type { Cpu6510SampledRecord, Cpu6510Snapshot } from "../../src/components/cpus/generated/6510-cpu.js";
import type { C64Bus } from "../../src/machines/6510/commodore-64/bus.js";
import { createDriveDebugger, type DriveStep, type DriveTarget } from "./c64-drive-debugger.js";
import { debugStep6502 } from "./6502-debugger.js";
import { hex, type InstructionCatalogue } from "./6502-disassembly.js";
import { iecDetail, matchesIec, type IecCondition, type IecPoint } from "./c64-iec-stops.js";
import type { IecEdge } from "./c64-iec.js";
import { createC64FileWatches, type C64FileCondition } from "./c64-file-stops.js";
import type { C64Session } from "./c64-session.js";
import { matchesTrack, type TrackTarget } from "./c64-track.js";
import { createInstructionDebugger, decodeInstructionBreakpoints, type DebugLocation } from "./instruction-debugger.js";
import { parseMemoryAddress } from "./memory-window.js";

export interface C64Stop {
  readonly label: string;
  readonly pc: number;
  readonly kind: "read" | "write" | "execute";
  readonly address: number;
  readonly value: number;
  readonly line: number | null;
  readonly ram?: boolean;
  readonly accumulator?: boolean;
  readonly keys?: string;
  readonly actions?: readonly string[];
  readonly poll?: boolean;
  readonly blank?: boolean;
  readonly file?: string;
  readonly disk?: { first: string; writable: boolean };
  readonly seconds?: number;
  readonly input?: "Delete" | "K" | "J" | "Home" | "F1" | "Idle" | "Left + Fire" | null;
  readonly note: string;
}

export interface C64WriteStop {
  readonly label: string;
  readonly kind: "record";
  readonly track: number;
  readonly sector: number;
  readonly bits: number;
  readonly returnPc?: number | "basic";
  readonly keys?: string;
  readonly note: string;
}
type TransferStop = { readonly label: string; readonly note: string } & (
  { readonly kind: "file"; readonly condition: C64FileCondition } |
  { readonly kind: "iec"; readonly condition: IecCondition } |
  { readonly kind: "sid"; readonly keys?: string }
);
export type C64Target = C64Stop | C64WriteStop | TransferStop | DriveTarget | TrackTarget;
export interface C64Prompts {
  readonly kind: "prompts";
  readonly label: string;
  readonly stops: readonly C64Stop[];
  pollInput?(pc: number): void;
}
export type C64RunTarget = C64Target | C64Prompts;

export type MemoryView = "cpu" | "ram" | "vic" | "colour" | "drive";
export function inspectC64(bus: C64Bus, address: number, view: MemoryView) {
  if (view === "drive") return bus.drive?.peek(address);
  if (view === "ram") return bus.ram.read(address);
  if (view === "colour") return address >= 0xd800 && address < 0xdc00 ? bus.colour.read(address - 0xd800) : undefined;
  if (view === "vic") return (address & 0xc000) === bus.videoBank ? bus.videoRead(address) : undefined;
  return bus.peek(address);
}

function acceptsSpace(space: string, address: number) {
  switch (space) {
    case "RAM": return address >= 2;
    case "PORT": return address < 2;
    case "BASIC": return address >= 0xa000 && address < 0xc000;
    case "IO": case "CHAR": return address >= 0xd000 && address < 0xe000;
    case "KERNAL": return address >= 0xe000;
    default: return false;
  }
}

export const c64Breakpoints = {
  decode: (text: string | null) => decodeInstructionBreakpoints(text, acceptsSpace, 0xffff),
  parseAddress(text: string) {
    const parts = text.trim().toUpperCase().split(":");
    const address = parseMemoryAddress(parts.pop()!);
    if (!parts.length) return { address };
    const space = parts[0]!;
    if (parts.length !== 1 || !acceptsSpace(space, address)) throw new Error("Use a mapped address such as KERNAL:E5CD or RAM:E5CD.");
    return { address, space };
  },
  formatAddress: ({ space, address }: { space?: string; address: number }) => (space ? space + ":" : "$") + hex(address),
  defaultSpace: (_: number, space?: string) => space,
};

// The JSR high operand follows both stack writes. A 6510 also records
// discarded data reads, so a flat count of initial reads is insufficient.
export function isC64Fetch(record: Cpu6510SampledRecord, index: number) {
  const { instruction } = record;
  if (!instruction) return index < 2; // discarded PC reads on IRQ/NMI
  if (instruction.bytes[0] === 0x20) return index < 2 || index === record.accesses.length - 1;
  return index < instruction.bytes.length;
}

export function createC64Debugger(current: () => C64Session, catalogue: InstructionCatalogue) {
  const policy = createInstructionDebugger(), files = createC64FileWatches(() => current().relocatedLoad);
  const drive = createDriveDebugger(catalogue);
  let points: readonly IecPoint[] = [];
  let serial: { edge: IecEdge; detail: string; guided: boolean } | undefined;
  function observe(edge: IecEdge) {
    if (serial) return;
    const guide = target?.kind === "iec" && matchesIec(target.condition, edge) ? target.condition : undefined;
    const point = guide ?? points.find(p => p.enabled && matchesIec(p, edge));
    if (point) serial = { edge, detail: iecDetail(point, edge), guided: !!guide };
  }
  function prepare(next?: C64RunTarget, action?: DriveStep) {
    drive.start(next?.kind === "drive" || next?.kind === "track" ? next : undefined, action);
    target = next;
    serial = undefined;
    files.until(next?.kind === "file" ? next.condition : undefined);
  }
  let cpu: Cpu6510Snapshot;
  let reads = new Set<number>(), writes = new Set<number>();
  let target: C64RunTarget | undefined, started = 0, seconds = 12, deadline = 0;
  const location = (): DebugLocation => ({
    address: cpu.pc, space: current().bus.readSpace(cpu.pc), fetch: !cpu.pendingInterrupt,
  });
  function reached(point: C64Target, detail: string) {
    current().stop = point.label;
    policy.event(location(), point.label + " · " + detail);
    target = undefined;
  }
  function inCode(stop: C64Stop, bank: string) {
    return stop.ram ? bank === "RAM" : bank === "BASIC" || bank === "KERNAL";
  }
  function matches(stop: C64Stop) {
    if (cpu.pc !== stop.pc || cpu.pendingInterrupt) return false;
    const { bus, keyboard, diskStep } = current();
    return !diskStep && (!stop.poll || keyboard.settled) &&
      (!(stop.blank || stop.file || stop.disk) || (bus.drive?.disk && !bus.drive.changing)) &&
      (!stop.ram || bus.clock !== started) && inCode(stop, bus.readSpace(cpu.pc)) &&
      (stop.line === null || bus.video.raster() === stop.line) &&
      (stop.accumulator ? cpu.a : bus.peek(stop.address)) === stop.value;
  }
  function beforeStep() {
    if (drive.beforeStep()) {
      const event = drive.track.hit;
      if (drive.stop?.kind === "event" && (target?.kind === "drive" && !event ||
          target?.kind === "track" && event && matchesTrack(target.condition, event))) {
        current().stop = target.label;
        target = undefined;
      }
      return true;
    }
    if (current().bus.interrupted) return false;
    if (policy.beforeStep(location)) return true;
    if (!target) return false;
    const { bus } = current();
    if (target.kind === "record") {
      const drive = bus.drive;
      if (drive && drive.writtenBits >= target.bits && drive.track === target.track && drive.sector === target.sector) {
        reached(target, `Drive 8 · track ${drive.track}, sector ${drive.sector} · ${drive.writtenBits} bits written`);
        return true;
      }
      const returned = target.returnPc === "basic" ? !current().diskStep
        : !cpu.pendingInterrupt && cpu.pc === target.returnPc && bus.readSpace(cpu.pc) === "RAM";
      if (returned) {
        policy.pause(location(), "SAVE returned before this sector was written. Check the disk and DOS status.");
        target = undefined;
        return true;
      }
    }
    // A poll can run back to itself. A disk exchange can span many such
    // visits to the keyboard loop before the new disk reaches the head.
    let hit: C64Stop | undefined;
    if (target.kind === "prompts") hit = target.stops.find(matches);
    if (target.kind === "execute" && matches(target)) hit = target;
    if (hit) {
      reached(hit, "before $" + hex(cpu.pc));
      return true;
    }
    if (target.kind === "prompts") target.pollInput?.(cpu.pc);
    if (bus.clock < deadline) return false;
    policy.pause(location(), `${target.label} was not reached within ${seconds} seconds of machine time.`);
    target = undefined;
    return true;
  }
  function step() {
    const session = current(), bank = session.bus.readSpace(cpu.pc);
    files.clear();
    const record = drive.watching ? session.stepUntilDrive(drive.stopped) : session.step();
    if (!record) return;
    if (session.loadStore) files.loaded(session.loadStore);
    const { before, after, instruction } = record;
    cpu = after;
    const from = { address: before.pc, space: bank };
    if (record.outcome === "unsupported") {
      policy.fail(location(), "Unsupported opcode at $" + hex(before.pc));
    } else if (record.outcome === "accepted") {
      policy.observe({ before: from, after: location(), flow: "interrupt", returnAddress: before.pc,
        stackBefore: before.sp, stackAfter: after.sp, resetsStack: false });
    } else if (instruction) {
      const info = catalogue[instruction.bytes[0]!];
      if (info?.stackFlow || info?.writes?.registers.includes("sp")) {
        policy.observe(debugStep6502(record, from, location(), catalogue));
      } else policy.observeBoundary();
    }
    const at = instruction && target && "pc" in target && target.pc === before.pc && inCode(target, bank) ? target : undefined;
    const sound = target?.kind === "sid" ? target : undefined;
    if (!policy.stop && (at || sound || reads.size || writes.size)) {
      for (let i = 0; i < record.accesses.length; i++) {
        const { address, kind, value } = record.accesses[i]!;
        if (isC64Fetch(record, i)) continue;
        const sid = sound && kind === "write" && address >= 0xd400 && address < 0xd800 &&
          (address & 31) <= 0x18 && session.bus.readSpace(address) === "IO";
        const match = at?.kind === kind && at.address === address && at.value === value &&
          (address < 0xd000 || address >= 0xe000 || session.bus.readSpace(address) === "IO");
        if (!sid && !match && !(kind === "read" ? reads : writes).has(address)) continue;
        const message = bank + ":" + hex(before.pc) + (kind === "read" ? " read $" : " wrote $") + hex(value, 2) + " at $" + hex(address);
        if (sid) reached(sound, message);
        else if (match) reached(at, message);
        else policy.watchpoint(location(), message);
        break;
      }
    }
    if (!policy.stop && files.hit) {
      const hit = files.hit;
      if (target?.kind === "file" && hit.direction === target.condition.direction &&
          hit.name === target.condition.name && hit.offset === target.condition.offset) reached(target, hit.detail);
      else policy.event(location(), hit.detail);
    }
    if (!policy.stop && serial) {
      if (serial.guided && target?.kind === "iec") reached(target, serial.detail);
      else policy.event(location(), serial.detail);
    }
    return { record, bank };
  }

  return {
    files, drive,
    iec: {
      values: () => points,
      set(next: readonly IecPoint[]) { points = next; },
      get hit() { return serial?.edge; },
    },
    get stop() { return drive.stop ?? policy.stop; },
    get request() { return drive.request ?? policy.request; },
    get canStepOut() { return policy.canStepOut; },
    get frames() { return policy.frames; },
    get trackingNote() { return policy.trackingNote; },
    get cpu() { return cpu; },
    get target() { return target; },
    setBreakpoints: policy.setBreakpoints,
    setReads(values: readonly number[]) { reads = new Set(values); },
    setWrites(values: readonly number[]) { writes = new Set(values); },
    beforeStep, step,
    start(next?: C64RunTarget) {
      policy.run(location());
      prepare(next);
      started = current().bus.clock;
      seconds = next?.kind === "execute" ? next.seconds ?? 12 : 12;
      deadline = started + seconds * current().bus.timing.hertz!;
    },
    startDrive(action: DriveStep) {
      if (!current().bus.drive) throw new Error("Connect Drive 8 before stepping its CPU.");
      policy.run(location());
      prepare(undefined, action);
    },
    over() { prepare(); policy.overBoundary(location()); },
    out() { prepare(); policy.out(location()); },
    reset() {
      const { bus, iec, track } = current();
      policy.reset();
      files.reset(bus);
      drive.reset(bus.drive);
      cpu = bus.interrupted?.before ?? bus.cpu.snapshot();
      target = serial = undefined;
      if (iec) iec.observe = observe;
      if (track) track.observe = drive.track.signal;
    },
  };
}
