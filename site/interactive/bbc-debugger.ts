import type { Cpu6502Snapshot } from "../../src/components/cpus/generated/6502-cpu.js";
import type { BbcHardware, BbcTransfer } from "../../src/machines/6502/bbc-micro/runtime.js";
import { debugStep6502 } from "./6502-debugger.js";
import { hex, type InstructionCatalogue } from "./6502-disassembly.js";
import { createBbcFileStops } from "./bbc-file-stops.js";
import { matchesSectorWrite, sectorLabel, type BbcSectorStop } from "./bbc-sector-writes.js";
import type { BbcSession } from "./bbc-session.js";
import { createInstructionDebugger, decodeInstructionBreakpoints, type DebugLocation } from "./instruction-debugger.js";
import { parseMemoryAddress } from "./memory-window.js";

export interface BbcStop {
  readonly label: string;
  readonly pc: number;
  readonly bank: string | null;
  readonly earliest: number;
  readonly kind: "read" | "write" | "execute";
  readonly address: number;
  readonly value: number;
  readonly note: string;
}

export type BbcTarget = BbcStop | { label: string; tick: number };
const paged = (address: number) => address >= 0x8000 && address < 0xc000;
const io = (address: number) => address >= 0xfc00 && address < 0xff00;
const sockets = ["BASIC", "DFS", "S2", "S3"] as const;
export const bbcBank = (address: number, socket: number) => paged(address) ? sockets[socket] : undefined;

export function bbcLocation(cpu: Cpu6502Snapshot, socket: number): DebugLocation {
  const address = cpu.pc;
  return { address, fetch: !cpu.pendingInterrupt, space: bbcBank(address, socket)
    ?? (address < 0x8000 ? "RAM" : io(address) ? "I/O" : "OS") };
}

export const bbcBreakpoints = {
  decode: (text: string | null) => decodeInstructionBreakpoints(text,
    (space, at) => paged(at) && sockets.some(name => name === space), 0xffff),
  parseAddress(text: string) {
    const parts = text.trim().toUpperCase().split(":");
    const address = parseMemoryAddress(parts.pop()!);
    if (!parts.length) return { address };
    const space = parts[0]!;
    if (parts.length !== 1 || !paged(address) || !sockets.some(name => name === space)) {
      throw new Error("Use BASIC:8000 or DFS:8000 for a paged ROM address.");
    }
    return { address, space };
  },
  formatAddress: ({ space, address }: { space?: string; address: number }) => (space ? space + ":" : "$") + hex(address),
  defaultSpace: (_: number, space?: string) => space,
};

/** Memory can show the VIA pins and ACIA latches without acknowledging either interrupt.
 * Leave open sockets, write-only latches and unobservable I/O blank. */
export function inspectBbc(machine: BbcHardware, address: number): number | undefined {
  if (address < 0x8000) return machine.ram.read(address);
  if (io(address)) {
    if (address >= 0xfe80 && address < 0xfea0) return machine.fdc.inspect(address & 7);
    if (address >= 0xfe40 && address < 0xfe80) {
      return (address < 0xfe60 ? machine.system : machine.user).inspect(address & 15);
    }
    if (address >= 0xfe08 && address < 0xfe10) {
      return address & 1 ? machine.serial.snapshot().rx : machine.serial.status();
    }
    return undefined;
  }
  const rom = !paged(address) ? machine.os : machine.board.basicSelected() ? machine.basic
    : machine.board.dfsSelected() ? machine.dfs : undefined;
  const byte = rom?.read(address & 0x3fff);
  return byte === "bus-error" ? undefined : byte;
}

export function previewBbc(machine: BbcHardware, address: number) {
  return io(address) ? undefined : inspectBbc(machine, address);
}

const describe = (pc: number, kind: string, address: number, value: number) =>
  `$${hex(pc)} ${kind === "read" ? "read" : "wrote"} $${hex(value, 2)} at $${hex(address)}`;

/** Before a fetch use the selected socket. After execution use the recorded bus byte, even for destructive reads. */
export function createBbcDebugger(current: () => BbcSession, catalogue: InstructionCatalogue) {
  const policy = createInstructionDebugger();
  const fileStops = createBbcFileStops();
  let sectorStop: BbcSectorStop = "off";
  let bank = current().machine.board.socket(), cpu = current().machine.cpu.snapshot();
  let reads = new Set<number>(), writes = new Set<number>();
  let target: BbcTarget | undefined, deadline = 0;
  let last: (BbcTransfer & { pc: number }) | undefined;
  const location = () => bbcLocation(cpu, bank);

  function step() {
    const previous = bank, session = current();
    const history = sectorStop === "off" ? undefined : session.sectorWrites.history;
    const latest = history?.[0], record = session.step();
    const { instruction, transfers, before, after } = record;
    cpu = after;
    if (transfers.length) {
      last = { ...transfers.at(-1)!, pc: before.pc };
      bank = session.machine.board.socket();
    }
    const info = instruction ? catalogue[instruction.bytes[0]!] : undefined;
    if (record.outcome === "unsupported") {
      policy.fail(location(), `Unsupported opcode at $${hex(before.pc)}.`);
    } else if (record.outcome === "accepted") {
      policy.observe({ before: bbcLocation(before, previous), after: location(), flow: "interrupt",
        returnAddress: before.pc, stackBefore: before.sp, stackAfter: after.sp, resetsStack: false });
    } else if (instruction) {
      if (info?.stackFlow || info?.writes?.registers.includes("sp")) {
        policy.observe(debugStep6502(record, bbcLocation(before, previous), location(), catalogue));
      } else policy.observeBoundary();
    }
    const write = history?.[0];
    if (!policy.stop && write && write !== latest && matchesSectorWrite(sectorStop, write)) {
      policy.event(location(), `${sectorLabel(write.sector)} · write complete at clock ${write.tick.toLocaleString("en-US")}`);
    }
    if (!policy.stop && session.discTransfer) {
      const detail = fileStops.match(session);
      if (detail) policy.event(location(), detail);
    }
    if (!policy.stop && (reads.size || writes.size || target)) {
      const at = target && "pc" in target && target.pc === before.pc && instruction
        && (!target.bank || target.bank === bbcBank(before.pc, previous))
        && session.bbc.ticks >= target.earliest ? target : undefined;
      function observe(kind: "read" | "write", address: number, value: number) {
        if (at && at.kind === kind && at.address === address && at.value === value) {
          policy.event(location(), `${at.label} · ${describe(before.pc, kind, address, value)}.`);
        } else if ((kind === "read" ? reads : writes).has(address)) {
          policy.watchpoint(location(), describe(before.pc, kind, address, value) + ".");
        }
      }
      if (at || reads.size || writes.size) {
        // JSR fetches its high operand *after* the two pushes. Use the chapter's
        // access order instead of skipping the first three bus cycles.
        let peripheralFetches = 0;
        for (let i = 0; i < record.accesses.length && !policy.stop; i++) {
          const access = record.accesses[i]!;
          const fetch = info?.accesses?.[i] === "fetch";
          if (io(access.address)) {
            if (fetch) peripheralFetches++;
          } else if (!fetch) observe(access.kind, access.address, access.value);
        }
        // The real I/O bus also sees provisional reads during indexed address correction.
        for (let i = peripheralFetches; i < transfers.length && !policy.stop; i++) {
          const access = transfers[i]!;
          observe(access.kind, access.address, access.value);
        }
      }
      if (target && !policy.stop) {
        if ("tick" in target && session.bbc.ticks >= target.tick && !cpu.pendingInterrupt) policy.event(location(), target.label);
        else if (session.bbc.ticks >= deadline) policy.pause(location(), `${target.label} was not reached within 20 seconds of machine time.`);
      }
    }
    return { record, bank: bbcBank(before.pc, previous) };
  }

  return {
    fileStops,
    set sectorStop(stop: BbcSectorStop) { sectorStop = stop; },
    get stop() { return policy.stop; },
    get request() { return policy.request; },
    get canStepOut() { return policy.canStepOut; },
    get cpu() { return cpu; },
    get socket() { return bank; },
    get lastTransfer() { return last; },
    setBreakpoints: policy.setBreakpoints,
    setReads(values: readonly number[]) { reads = new Set(values); },
    setWrites(values: readonly number[]) { writes = new Set(values); },
    beforeStep() {
      if (policy.beforeStep(location)) return true;
      if (target && "pc" in target && target.kind === "execute" && !cpu.pendingInterrupt && cpu.pc === target.pc
        && (!target.bank || target.bank === bbcBank(cpu.pc, bank)) && current().bbc.ticks >= target.earliest
        && previewBbc(current().machine, target.address) === target.value) {
        policy.event(location(), `${target.label} · stopped before executing $${hex(cpu.pc)}.`);
        return true;
      }
      return false;
    },
    step,
    start(next?: BbcTarget) {
      policy.run(location());
      target = next;
      deadline = current().bbc.ticks + 20 * current().machine.clock.hertz!;
    },
    over() { target = undefined; policy.overBoundary(location()); },
    out() { target = undefined; policy.out(location()); },
    reset() {
      policy.reset(); cpu = current().machine.cpu.snapshot(); bank = current().machine.board.socket();
      target = last = undefined;
    },
  };
}
