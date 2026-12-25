import type { Cpu8080StepRecord } from "../../src/components/cpus/generated/8080-cpu.js";
import type { AltairSession } from "./altair-session.js";
import { hex } from "./hex.js";
import { createInstructionDebugger } from "./instruction-debugger.js";

export interface AltairStop {
  readonly name: string;
  readonly pc: number;
  readonly register: "a" | "d";
  readonly value: number;
}

export function createAltairDebugger(current: () => AltairSession) {
  const debug = createInstructionDebugger(800_000);
  const location = () => ({ space: "RAM", address: current().cpu.pc });
  let reads = new Set<number>(), writes = new Set<number>();
  let target: AltairStop | undefined;

  function observe(record: Cpu8080StepRecord) {
    debug.observeBoundary();
    if (record.outcome === "unsupported") {
      const opcode = hex(record.instruction.bytes[0]!, 2);
      debug.fail(location(), `Unsupported opcode $${opcode} at $${hex(record.before.pc, 4)}.`);
      return;
    }
    if (!reads.size && !writes.size) return;
    // The first accesses are the instruction's own opcode and operand bytes.
    for (let i = record.instruction?.bytes.length ?? 0; i < record.accesses.length; i++) {
      const access = record.accesses[i]!;
      if (!("address" in access) || !(access.kind === "read" ? reads : writes).has(access.address)) continue;
      const verb = access.kind === "read" ? "read" : "wrote";
      debug.watchpoint(location(), `$${hex(record.before.pc, 4)} ${verb} $${hex(access.value, 2)} at $${hex(access.address, 4)}.`);
      return;
    }
  }

  return {
    get stop() { return debug.stop; },
    get target() { return target; },
    setBreakpoints: debug.setBreakpoints,
    setReads(addresses: readonly number[]) { reads = new Set(addresses); },
    setWrites(addresses: readonly number[]) { writes = new Set(addresses); },
    start(stop?: AltairStop) {
      target = stop;
      if (stop) debug.runTo(location(), stop.pc, "RAM", { when: () => current().cpu[stop.register] === stop.value });
      else debug.run(location());
    },
    beforeStep: () => debug.beforeStep(location),
    observe,
    reset() { target = undefined; debug.reset(); },
  };
}
