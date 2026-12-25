import type { CpuSm83Snapshot } from "../../src/components/cpus/generated/sm83-cpu.js";
import type { FetchedInstruction } from "../../src/components/cpus/execution-records.js";
import type { GameBoyAudio } from "../../src/machines/sm83/runtime.js";
import type { GameBoySession, GameBoyStop } from "./game-boy-session.js";
import { gameBoyBank, type BankSwitch } from "./game-boy-banks.js";
import { lcdShade } from "./game-boy-graphics.js";
import { hex } from "./hex.js";
import { createInstructionDebugger, type InstructionBreakpoint } from "./instruction-debugger.js";
import { decodeZ80, type Z80Catalogue } from "./z80-disassembly.js";

export type GameBoyTarget = GameBoyStop | { kind: "frame"; frame: number } | { kind: "bit" | "byte" }
  | { kind: "pixel"; x: number; y: number; shade: number };
const address = (n: number) => "$" + hex(n, 4);
function location(pc: number, bank?: string) {
  if (bank) return { address: pc, space: bank };
  const space = pc < 0x8000 ? "ROM" : pc >= 0xff80 && pc < 0xffff ? "HRAM"
    : pc >= 0xff00 ? "I/O" : pc >= 0xfe00 ? "OAM" : pc < 0xa000 ? "VRAM" : pc < 0xc000 ? "Cartridge RAM" : "RAM";
  return { address: pc, space };
}

/** Break before a fetch, but only report a data access after observing it on the CPU bus. */
export function createGameBoyDebugger(current: () => GameBoySession, catalogue: Z80Catalogue) {
  // Allow the longest guided link step (1,710 VBlanks) even at four clocks per instruction.
  const policy = createInstructionDebugger(32_000_000);
  const recent: (FetchedInstruction & { bank?: string })[] = [];
  const switches: BankSwitch[] = [];
  let reached: GameBoyStop | undefined;
  let reads = new Set<number>(), writes = new Set<number>();
  let cpu: CpuSm83Snapshot | undefined, target: GameBoyTarget | undefined;

  function describe(instruction: FetchedInstruction | null) {
    if (!instruction) return "Interrupt";
    const { address, bytes } = instruction;
    return decodeZ80(catalogue, address, at => bytes[(at - address) & 0xffff]).assembly;
  }

  function nextLocation() {
    const { machine } = current();
    const { pc, halted, stopped, ime } = cpu ??= machine.cpu.snapshot();
    if (stopped) return { address: pc, space: "STOP", fetch: false };
    if ("color" in machine && machine.color.videoActive() && machine.color.videoCycle(machine.chip.mode(), halted)) {
      return { address: pc, space: "Video DMA", fetch: false };
    }
    if (ime || halted) {
      const pending = machine.chip.pending();
      if (ime && pending) return { address: pc, space: "INT", fetch: false };
      if (halted && !pending) return { address: pc, space: "HALT", fetch: false };
    }
    return location(pc, gameBoyBank(machine.cartridge.banks, pc));
  }
  function run(request?: GameBoyTarget) {
    reached = undefined;
    target = request;
    if (request) policy.stepUntil(nextLocation(), () => undefined);
    else policy.run(nextLocation());
  }

  function step(onSample?: GameBoyAudio) {
    const session = current(), frame = session.frame;
    const before = session.machine.cartridge.banks;
    const previousShift = session.lastShift;
    const record = session.step(onSample);
    const after = session.machine.cartridge.banks;
    policy.observeBoundary();
    cpu = record.after;
    const pc = record.before.pc;
    const instruction = "source" in record ? null : record.instruction;
    const bank = gameBoyBank(before, pc);
    if (instruction) {
      recent.push(bank ? { ...instruction, bank } : instruction);
      if (recent.length > 3) recent.shift();
    }
    // A single instruction can write two adjacent registers. Group its bus
    // writes and show the mapping a fetch would see on either side of it.
    if (before && after && before !== after
      && (before.lower !== after.lower || before.upper !== after.upper || before.ram !== after.ram || before.rtc !== after.rtc)) {
      const writes = record.accesses.flatMap(access => access.kind === "write" && access.address < 0x8000
        ? [{ address: access.address, value: access.value }] : []);
      switches.unshift({ frame, pc, bank, instruction: describe(instruction), writes, before, after });
      if (switches.length > 64) switches.pop();
    }
    if (reads.size || writes.size || target && "pc" in target && target.pc === pc) {
      // The encoding precedes data accesses. Interrupt entry fetches no opcode.
      for (let i = instruction?.bytes.length ?? 0; i < record.accesses.length; i++) {
        const access = record.accesses[i]!;
        if (access.kind !== "read" && access.kind !== "write") continue;
        const { kind, address: at, value } = access;
        const named = target?.kind === kind && target.pc === pc && target.frame === frame
          && target.address === at && target.value === value ? target : undefined;
        if (!named && !(kind === "read" ? reads : writes).has(at)) continue;
        const caller = bank ? `${bank}:${hex(pc, 4)}` : address(pc);
        const detail = `${caller} ${describe(instruction)} · ${kind} ${address(at)} = $${hex(value, 2)}`;
        const next = location(cpu.pc, gameBoyBank(after, cpu.pc));
        reached = named;
        if (named) policy.event(next, `${named.label} · ${detail}`);
        else policy.watchpoint(next, detail);
        break;
      }
    }
    if (record.outcome === "unsupported") throw new Error(`Unsupported SM83 instruction at ${address(pc)}.`);
    if (!policy.stop && target?.kind === "pixel") {
      const { x, y, shade } = target;
      const current = lcdShade(session.machine, x, y);
      if (current !== shade) {
        const change = session.model === "cgb" ? `RGB555 ${address(shade)} → ${address(current)}` : `shade ${shade} → ${current}`;
        policy.event(location(cpu.pc, gameBoyBank(after, cpu.pc)),
          `LCD (${x},${y}) · ${change} · frame ${session.frame.toLocaleString()}`);
      }
    }
    const shift = session.lastShift;
    if (!policy.stop && target?.kind === "bit" && shift && shift !== previousShift) {
      policy.event(location(cpu.pc, gameBoyBank(after, cpu.pc)),
        `P${shift.driver} clock · P1 sent ${shift.first} · P2 sent ${shift.second} · ${shift.clock.toLocaleString()} T-cycles`);
    }
    if (!policy.stop && target?.kind === "byte" && shift && shift !== previousShift) {
      const sender = shift.driver === 1 ? session.machine : session.peer!;
      if (sender.chip.serialBits() === 0) {
        const byte = session.serial[0];
        const data = byte?.clock === shift.clock && byte.bits === 8
          ? `P1 sent $${hex(byte.first, 2)} · P2 sent $${hex(byte.second, 2)}`
          : "Byte complete · earlier bits unavailable";
        policy.event(location(cpu.pc, gameBoyBank(after, cpu.pc)),
          `P${shift.driver} clock · ${data} · ${shift.clock.toLocaleString()} T-cycles`);
      }
    }
    if (!policy.stop && session.frame !== frame && target && "frame" in target) {
      if (target.kind === "frame" && session.frame === target.frame) {
        policy.event(location(cpu.pc, gameBoyBank(after, cpu.pc)), `VBlank ${session.frame.toLocaleString()}`);
      } else if (target.kind !== "frame" && session.frame > target.frame) {
        policy.pause(location(cpu.pc, gameBoyBank(after, cpu.pc)), `Missed ${target.label}. Restore the first piece and try again.`);
      }
    }
    return record;
  }
  return {
    run, step, recent, switches,
    beforeStep: () => policy.beforeStep(nextLocation),
    get reached() { return reached; },
    get stop() { return policy.stop; },
    setBreakpoints(points: readonly InstructionBreakpoint[]) {
      policy.setBreakpoints(points);
    },
    setReads(addresses: readonly number[]) { reads = new Set(addresses); },
    setWrites(addresses: readonly number[]) { writes = new Set(addresses); },
    reset() { policy.reset(); cpu = target = reached = undefined; recent.length = switches.length = 0; },
  };
}

export type GameBoyDebugger = ReturnType<typeof createGameBoyDebugger>;
