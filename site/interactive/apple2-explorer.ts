import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import { disassemble6502, hex, type InstructionCatalogue } from "./6502-disassembly.js";
export { address6502Operand, direct6502Target, disassemble6502, hex } from "./6502-disassembly.js";
export type { BranchCondition6502, InstructionCatalogue, InstructionControlFlow } from "./6502-disassembly.js";

import type { AddressLabel } from "./rom-reference.js";
export type { AddressLabel, MemoryLabel, RomRegion } from "./rom-reference.js";

export interface Apple2TraceEntry {
  readonly record: Cpu6502StepRecord;
  /** Capture the mapping before execution; a later bank switch must not relabel history. */
  readonly romMapped: boolean;
}

export function parseApple2Address(value: string): number {
  if (!/^\$?[\da-f]{1,4}$/i.test(value.trim())) throw new RangeError("Use a hexadecimal address from 0000 to FFFF.");
  return parseInt(value.trim().replace(/^\$/, ""), 16);
}

export function romRoutine(address: number, romMapped: boolean, routines: readonly AddressLabel[]): AddressLabel | undefined {
  return romMapped && address >= 0xd000 ? routines.find(routine => parseInt(routine.address, 16) === address) : undefined;
}

/** A compact row and the detailed trace share the same captured instruction. */
export function formatApple2Instruction({ record }: Apple2TraceEntry, instructions: InstructionCatalogue): string {
  const { instruction } = record;
  return `${hex(instruction.address)}  ${instruction.bytes.map(byte => hex(byte, 2)).join(" ").padEnd(8)}  ${disassemble6502(instruction.address, instruction.bytes, instructions)}`;
}

/** Rendering has no machine connection: it cannot read a device or observe later RAM contents. */
export function formatApple2Trace({ record, romMapped }: Apple2TraceEntry, instructions: InstructionCatalogue, routines: readonly AddressLabel[]): string {
  const { instruction, before, after, accesses } = record;
  const routine = romRoutine(instruction.address, romMapped, routines);
  const heading = formatApple2Instruction({ record, romMapped }, instructions);
  const changes: string[] = [];
  for (const register of ["a", "x", "y", "sp"] as const) {
    if (before[register] !== after[register]) changes.push(`${register.toUpperCase()} ${hex(before[register], 2)}→${hex(after[register], 2)}`);
  }
  for (const flag of ["n", "v", "d", "i", "z", "c"] as const) {
    if (before.flags[flag] !== after.flags[flag]) changes.push(`${flag.toUpperCase()} ${+before.flags[flag]}→${+after.flags[flag]}`);
  }
  return [
    routine === undefined ? heading : `${heading}  · ${routine.name}\n  ${routine.description}`,
    `  PC → ${hex(after.pc)}${changes.length ? " · " + changes.join(" · ") : ""} · ${record.outcome}`,
    ...accesses.map(access => `  ${access.kind} $${hex(access.address)} = $${hex(access.value, 2)}`),
  ].join("\n");
}
