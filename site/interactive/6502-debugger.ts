import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import type { DebugLocation, DebugStep } from "./instruction-debugger.js";
import type { InstructionCatalogue } from "./6502-disassembly.js";

/** Completed records supply all call tracking; never decode arbitrary stack bytes as callers. */
export function debugStep6502(record: Cpu6502StepRecord, before: DebugLocation, after: DebugLocation, catalogue: InstructionCatalogue): DebugStep {
  const info = catalogue[record.instruction.bytes[0]!];
  return {
    before, after, stackBefore: record.before.sp, stackAfter: record.after.sp, flow: info?.stackFlow,
    returnAddress: (record.instruction.address + (info?.length ?? 1)) & 0xffff,
    resetsStack: record.before.sp !== record.after.sp && !!info?.writes?.registers.includes("sp") && !info.stackFlow
      && !info.accesses?.some(access => access !== "fetch"),
  };
}
