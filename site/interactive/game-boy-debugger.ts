import type { CpuSm83Snapshot } from "../../src/components/cpus/generated/sm83-cpu.js";
import type { FetchedInstruction } from "../../src/components/cpus/execution-records.js";
import type { GameBoyAudio } from "../../src/machines/sm83/runtime.js";
import type { GameBoySession, GameBoyStop } from "./game-boy-session.js";
import { hex } from "./hex.js";
import { createInstructionDebugger, type InstructionBreakpoint } from "./instruction-debugger.js";
import { decodeZ80, type Z80Catalogue } from "./z80-disassembly.js";

export type GameBoyTarget = GameBoyStop | { kind: "frame"; frame: number };
const address = (n: number) => "$" + hex(n, 4);
function location(pc: number) {
  const space = pc < 0x8000 ? "ROM" : pc >= 0xff80 && pc < 0xffff ? "HRAM"
    : pc >= 0xff00 ? "I/O" : pc >= 0xfe00 ? "OAM" : pc < 0xa000 ? "VRAM" : pc < 0xc000 ? "Cartridge RAM" : "RAM";
  return { address: pc, space };
}

/** Break before a fetch, but only report a data access after observing it on the CPU bus. */
export function createGameBoyDebugger(current: () => GameBoySession, catalogue: Z80Catalogue) {
  // Even a four-clock instruction stream reaches the first piece inside this bound.
  const policy = createInstructionDebugger(12_000_000);
  const recent: FetchedInstruction[] = [];
  let reached: GameBoyStop | undefined;
  let reads = new Set<number>(), writes = new Set<number>();
  let cpu: CpuSm83Snapshot | undefined, target: GameBoyTarget | undefined;

  function nextLocation() {
    const { machine } = current();
    const { pc, halted, stopped, ime } = cpu ??= machine.cpu.snapshot();
    if (stopped) return { address: pc, space: "STOP" };
    if (ime || halted) {
      const pending = machine.chip.pending();
      if (ime && pending) return { address: pc, space: "INT" };
      if (halted && !pending) return { address: pc, space: "HALT" };
    }
    return location(pc);
  }
  function run(request?: GameBoyTarget) {
    reached = undefined;
    target = request;
    if (request) policy.stepUntil(nextLocation(), () => undefined);
    else policy.run(nextLocation());
  }

  function step(onSample?: GameBoyAudio) {
    const session = current(), frame = session.frame;
    const record = session.step(onSample);
    policy.observeBoundary();
    cpu = record.after;
    const pc = record.before.pc;
    const instruction = "source" in record ? null : record.instruction;
    if (instruction) {
      recent.push(instruction);
      if (recent.length > 3) recent.shift();
    }
    if (reads.size || writes.size || target && target.kind !== "frame" && target.pc === pc) {
      // The encoding precedes data accesses. Interrupt entry fetches no opcode.
      for (let i = instruction?.bytes.length ?? 0; i < record.accesses.length; i++) {
        const access = record.accesses[i]!;
        if (access.kind !== "read" && access.kind !== "write") continue;
        const { kind, address: at, value } = access;
        const named = target?.kind === kind && target.pc === pc && target.frame === frame
          && target.address === at && target.value === value ? target : undefined;
        if (!named && !(kind === "read" ? reads : writes).has(at)) continue;
        const caller = instruction
          ? decodeZ80(catalogue, pc, a => instruction.bytes[(a - pc) & 0xffff]).assembly : "Interrupt";
        const detail = `${address(pc)} ${caller} · ${kind} ${address(at)} = $${hex(value, 2)}`;
        reached = named;
        if (named) policy.event(location(cpu.pc), `${named.label} · ${detail}`);
        else policy.watchpoint(location(cpu.pc), detail);
        break;
      }
    }
    if (record.outcome === "unsupported") throw new Error(`Unsupported SM83 instruction at ${address(pc)}.`);
    if (!policy.stop && session.frame !== frame && target) {
      if (target.kind === "frame" && session.frame === target.frame) {
        policy.event(location(cpu.pc), `VBlank ${session.frame.toLocaleString()}`);
      } else if (target.kind !== "frame" && session.frame > target.frame) {
        policy.pause(location(cpu.pc), `Missed ${target.label}. Restore the first piece and try again.`);
      }
    }
    return record;
  }
  return {
    run, step, recent,
    beforeStep: () => policy.beforeStep(nextLocation),
    get reached() { return reached; },
    get stop() { return policy.stop; },
    setBreakpoints(points: readonly InstructionBreakpoint[]) {
      policy.setBreakpoints(points.map(point => ({ ...point, space: location(point.address).space })));
    },
    setReads(addresses: readonly number[]) { reads = new Set(addresses); },
    setWrites(addresses: readonly number[]) { writes = new Set(addresses); },
    reset() { policy.reset(); cpu = target = reached = undefined; recent.length = 0; },
  };
}

export type GameBoyDebugger = ReturnType<typeof createGameBoyDebugger>;
