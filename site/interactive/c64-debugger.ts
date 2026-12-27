import type { Cpu6510SampledRecord, Cpu6510Snapshot } from "../../src/components/cpus/generated/6510-cpu.js";
import type { C64Bus } from "../../src/machines/6510/commodore-64/bus.js";
import { debugStep6502 } from "./6502-debugger.js";
import { hex, type InstructionCatalogue } from "./6502-disassembly.js";
import type { C64Session } from "./c64-session.js";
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
  readonly keys?: string;
  readonly poll?: boolean;
  readonly blank?: boolean;
  readonly file?: string;
  readonly input?: "Delete" | "K" | "Home" | "F1" | "Idle" | "Left + Fire" | null;
  readonly note: string;
}

export interface C64WriteStop {
  readonly label: string;
  readonly kind: "record";
  readonly track: number;
  readonly sector: number;
  readonly bits: number;
  readonly returnPc?: number;
  readonly note: string;
}
export type C64Target = C64Stop | C64WriteStop;

export type MemoryView = "cpu" | "ram" | "vic" | "colour";
export function inspectC64(bus: C64Bus, address: number, view: MemoryView) {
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
  const policy = createInstructionDebugger();
  let cpu: Cpu6510Snapshot;
  let reads = new Set<number>(), writes = new Set<number>();
  let target: C64Target | undefined, started = 0, deadline = 0;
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
  function beforeStep() {
    if (policy.beforeStep(location)) return true;
    if (!target) return false;
    const { bus } = current();
    if (target.kind === "record") {
      const drive = bus.drive;
      if (drive && drive.writtenBits >= target.bits && drive.track === target.track && drive.sector === target.sector) {
        reached(target, `Drive 8 · track ${drive.track}, sector ${drive.sector} · ${drive.writtenBits} bits written`);
        return true;
      }
      const returned = target.returnPc === undefined ? !current().diskStep
        : !cpu.pendingInterrupt && cpu.pc === target.returnPc && bus.readSpace(cpu.pc) === "RAM";
      if (returned) {
        policy.pause(location(), "SAVE returned before this sector was written. Check the disk and DOS status.");
        target = undefined;
        return true;
      }
    }
    // A poll can run back to itself. A disk exchange can span many such
    // visits to the keyboard loop before the new disk reaches the head.
    if (target.kind === "execute" && !current().diskStep && !cpu.pendingInterrupt && cpu.pc === target.pc &&
        (!target.poll || current().keyboard.settled) &&
        (!(target.blank || target.file) || (bus.drive?.disk && !bus.drive.changing)) &&
        (!target.ram || bus.clock !== started) && inCode(target, bus.readSpace(cpu.pc)) &&
        (target.line === null || bus.video.raster() === target.line) && bus.peek(target.address) === target.value) {
      reached(target, "before $" + hex(cpu.pc));
      return true;
    }
    if (bus.clock < deadline) return false;
    policy.pause(location(), target.label + " was not reached within twelve seconds of machine time.");
    target = undefined;
    return true;
  }
  function step() {
    const session = current(), bank = session.bus.readSpace(cpu.pc);
    const record = session.step();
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
    const at = instruction && target?.kind !== "record" && target?.pc === before.pc && inCode(target, bank) ? target : undefined;
    if (!policy.stop && (at || reads.size || writes.size)) {
      for (let i = 0; i < record.accesses.length; i++) {
        const { address, kind, value } = record.accesses[i]!;
        if (isC64Fetch(record, i)) continue;
        const match = at?.kind === kind && at.address === address && at.value === value &&
          (address < 0xd000 || address >= 0xe000 || session.bus.readSpace(address) === "IO");
        if (!match && !(kind === "read" ? reads : writes).has(address)) continue;
        const message = bank + ":" + hex(before.pc) + (kind === "read" ? " read $" : " wrote $") + hex(value, 2) + " at $" + hex(address);
        if (match) reached(at, message);
        else policy.watchpoint(location(), message);
        break;
      }
    }
    return { record, bank };
  }

  return {
    get stop() { return policy.stop; },
    get request() { return policy.request; },
    get canStepOut() { return policy.canStepOut; },
    get frames() { return policy.frames; },
    get trackingNote() { return policy.trackingNote; },
    get cpu() { return cpu; },
    get target() { return target; },
    setBreakpoints: policy.setBreakpoints,
    setReads(values: readonly number[]) { reads = new Set(values); },
    setWrites(values: readonly number[]) { writes = new Set(values); },
    beforeStep, step,
    start(next?: C64Target) {
      policy.run(location());
      target = next;
      started = current().bus.clock;
      deadline = started + 12 * current().bus.timing.hertz!;
    },
    over() { target = undefined; policy.overBoundary(location()); },
    out() { target = undefined; policy.out(location()); },
    reset() { policy.reset(); cpu = current().bus.cpu.snapshot(); target = undefined; },
  };
}
