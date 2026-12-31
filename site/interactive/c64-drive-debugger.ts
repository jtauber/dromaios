import type { Cpu6502SampledRecord, Cpu6502Snapshot } from "../../src/components/cpus/generated/6502-cpu.js";
import type { Drive1541 } from "../../src/machines/6502/commodore-1541/drive.js";
import { hex, type InstructionCatalogue } from "./6502-disassembly.js";
import { debugStep6502 } from "./6502-debugger.js";
import { matchesTrack, trackEventDetail, type TrackEvent, type TrackPoint, type TrackTarget } from "./c64-track.js";
import { matchesSectorWrite, type C64SectorStop, type C64SectorWrite } from "./c64-sector-writes.js";
import { createInstructionDebugger, type DebugLocation } from "./instruction-debugger.js";

export interface DriveTarget {
  readonly kind: "drive";
  readonly label: string;
  readonly note: string;
  readonly condition: {
    readonly pc: number;
    readonly kind: "execute" | "read" | "write";
    readonly address: number;
    readonly value: number;
  };
}

export function driveSpace(address: number) {
  if (address >= 0x8000) return "DOS";
  const offset = address & 0x1fff;
  if (offset < 0x800) return "RAM";
  if (offset < 0x1800) return "Open bus";
  return offset < 0x1c00 ? "VIA1" : "VIA2";
}

function location(cpu: Cpu6502Snapshot): DebugLocation {
  return { address: cpu.pc, space: "1541 " + driveSpace(cpu.pc), fetch: !cpu.pendingInterrupt };
}

// Unlike the clocked 6510, the 6502 records logical accesses. An interrupt
// starts with stack stores. JSR fetches its high operand after both stores.
function fetch(record: Cpu6502SampledRecord, index: number) {
  if (!record.instruction) return false;
  const bytes = record.instruction.bytes;
  return bytes[0] === 0x20 ? index < 2 || index === record.accesses.length - 1 : index < bytes.length;
}

export type DriveStep = "step" | "over" | "out";
export function createDriveDebugger(catalogue: InstructionCatalogue) {
  const policy = createInstructionDebugger();
  const recent: Cpu6502SampledRecord[] = [];
  let reads = new Set<number>(), writes = new Set<number>();
  let drive: Drive1541 | undefined, target: DriveTarget | undefined;
  let disconnect: (() => void) | undefined;
  let entered = false;
  let points: readonly TrackPoint[] = [], enabled: readonly TrackPoint[] = [];
  let guided: TrackTarget | undefined;
  let hit: TrackEvent | undefined;
  let writeStop: C64SectorStop = "off";
  function signal(event: TrackEvent, write?: C64SectorWrite) {
    if (hit) return;
    if (guided && matchesTrack(guided.condition, event) ||
        write && matchesSectorWrite(writeStop, write) ||
        enabled.some(point => matchesTrack(point, event))) hit = event;
  }

  function boundary(cpu: Cpu6502Snapshot) {
    if (policy.beforeStep(() => location(cpu))) return;
    if (!target || !drive) return;
    const at = target.condition;
    if (at.kind === "execute" && !cpu.pendingInterrupt && cpu.pc === at.pc && drive.peek(at.address) === at.value) {
      policy.event(location(cpu), target.label + " · before $" + hex(cpu.pc));
    }
  }

  function observe(record: Cpu6502SampledRecord) {
    recent.push(record);
    if (recent.length > 3) recent.shift();
    const { before, after, instruction } = record;
    if (record.outcome === "accepted") {
      policy.observe({ before: location(before), after: location(after), flow: "interrupt", returnAddress: before.pc,
        stackBefore: before.sp, stackAfter: after.sp, resetsStack: false });
    } else if (instruction) {
      const info = catalogue[instruction.bytes[0]!];
      if (info?.stackFlow || info?.writes?.registers.includes("sp")) {
        policy.observe(debugStep6502(record, location(before), location(after), catalogue));
      } else policy.observeBoundary();
    }
    if (hit) {
      const label = guided && matchesTrack(guided.condition, hit) ? guided.label + " · " : "";
      policy.event(location(after), label + trackEventDetail(hit));
      return;
    }
    const at = target?.condition;
    if (reads.size || writes.size || at?.pc === before.pc) {
      for (let i = 0; i < record.accesses.length; i++) {
        const { address, kind, value } = record.accesses[i]!;
        if (fetch(record, i)) continue;
        const match = at?.pc === before.pc && at.kind === kind && at.address === address && at.value === value;
        if (!match && !(kind === "read" ? reads : writes).has(address)) continue;
        const detail = "1541 $" + hex(before.pc) + (kind === "read" ? " read $" : " wrote $") + hex(value, 2) + " at $" + hex(address);
        if (match) policy.event(location(after), target!.label + " · " + detail);
        else policy.watchpoint(location(after), detail);
        return;
      }
    }
    boundary(after);
  }

  return {
    track: {
      values: () => points,
      set(next: readonly TrackPoint[]) { points = next; enabled = next.filter(point => point.enabled); },
      get hit() { return hit; },
      set writeStop(stop: C64SectorStop) { writeStop = stop; },
      signal,
    },
    get recent(): readonly Cpu6502SampledRecord[] { return recent; },
    get stop() { return policy.stop; },
    get request() { return policy.request; },
    get canStepOut() { return policy.canStepOut; },
    setBreakpoints: policy.setBreakpoints,
    setReads(values: readonly number[]) { reads = new Set(values); },
    setWrites(values: readonly number[]) { writes = new Set(values); },
    get watching() {
      return !!drive && !!(target || guided || writeStop !== "off" || enabled.length || policy.request ||
        reads.size || writes.size || policy.breakpoints.length);
    },
    reset(next?: Drive1541) {
      disconnect?.();
      drive = next;
      disconnect = drive?.observeSteps(observe);
      policy.reset();
      recent.length = 0;
      hit = guided = undefined;
      target = undefined;
      entered = false;
    },
    start(next?: DriveTarget | TrackTarget, action?: DriveStep) {
      target = next?.kind === "drive" ? next : undefined;
      guided = next?.kind === "track" ? next : undefined;
      hit = undefined;
      entered = false;
      if (!drive) return;
      const at = location(drive.machine.cpu.snapshot());
      if (action === "over") policy.overBoundary(at);
      else if (action === "out") policy.out(at);
      else if (action === "step") policy.step(at);
      else policy.run(at);
    },
    // The host can retire several instructions between two drive fetches.
    // Only check the initial PC once, then check every actual 6502 boundary.
    beforeStep() {
      if (!entered && drive) { entered = true; boundary(drive.machine.cpu.snapshot()); }
      return !!policy.stop;
    },
    stopped: () => !!policy.stop,
  };
}
