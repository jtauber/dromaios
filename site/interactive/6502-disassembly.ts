import { disassemblyRows, type DisassemblyRow } from "./disassembly.js";
import type { StackFlow } from "./instruction-debugger.js";
import type { InstructionControlFlow } from "./instruction-shape.js";
export type { DisassemblyRow } from "./disassembly.js";
export type { InstructionControlFlow } from "./instruction-shape.js";

export interface BranchCondition6502 {
  readonly flag: "n" | "v" | "c" | "z";
  readonly set: boolean;
}
export type InstructionCatalogue = Readonly<Partial<Record<number, {
  readonly name: string;
  readonly length: 1 | 2 | 3;
  readonly controlFlow: InstructionControlFlow;
  readonly stackFlow?: StackFlow;
  readonly branchCondition?: BranchCondition6502;
  readonly explanation?: string;
  readonly calculations?: readonly string[];
  readonly accesses?: readonly ("fetch" | "read" | "write")[];
  readonly writes?: { readonly registers: readonly string[]; readonly flags: readonly string[] };
}>>>;
export const hex = (value: number, width = 4): string => value.toString(16).toUpperCase().padStart(width, "0");

function relative6502Target(address: number, offset: number): number {
  return (address + 2 + (offset < 128 ? offset : offset - 256)) & 0xffff;
}

/** A destination encoded in the instruction, not an indirect pointer or a prediction of a branch. */
export function direct6502Target(address: number, bytes: readonly (number | undefined)[], instructions: InstructionCatalogue): number | undefined {
  const instruction = bytes[0] === undefined ? undefined : instructions[bytes[0]];
  if (instruction === undefined || instruction.controlFlow === "sequential") return undefined;
  const low = bytes[1], high = bytes[2];
  if (low === undefined) return undefined;
  if (instruction.name.endsWith(" relative")) return relative6502Target(address, low);
  if (instruction.name.endsWith(" absolute") && high !== undefined) return low | high << 8;
  return undefined;
}

/** The encoded address or base, without consulting registers, pointers, or device state. */
export function address6502Operand(address: number, bytes: readonly (number | undefined)[], instructions: InstructionCatalogue) {
  const instruction = bytes[0] === undefined ? undefined : instructions[bytes[0]];
  if (!instruction || bytes.length < instruction.length || bytes.slice(0, instruction.length).some(byte => byte === undefined)) return undefined;
  const mode = instruction.name.slice(instruction.name.indexOf(" ") + 1);
  const target = direct6502Target(address, bytes, instructions);
  if (target !== undefined) return { address: target, mode, target: true };
  if (mode.includes("zero page")) return { address: bytes[1]!, mode, target: false };
  if (mode.includes("absolute") || mode === "indirect") return { address: bytes[1]! | bytes[2]! << 8, mode, target: false };
  return undefined;
}

/** Format chapter notation from supplied bytes, without fetching operands or following pointers. */
export function disassemble6502(address: number, bytes: readonly (number | undefined)[], instructions: InstructionCatalogue): string {
  const name = bytes[0] === undefined ? undefined : instructions[bytes[0]]?.name;
  if (name === undefined) return "Unknown instruction";
  const byte = bytes[1], high = bytes[2];
  if (/absolute|indirect/.test(name)) {
    const word = byte === undefined || high === undefined ? "????" : hex(byte | high << 8);
    return name.replace("absolute", `$${word}`).replace("indirect", `($${word})`);
  }
  if (name.includes("relative")) {
    const target = byte === undefined ? "????" : hex(relative6502Target(address, byte));
    return name.replace("relative", `$${target}`);
  }
  const operand = byte === undefined ? "??" : hex(byte, 2);
  return name.replace("#byte", `#$${operand}`).replace("zero page", `$${operand}`);
}

export function decode6502(instructions: InstructionCatalogue, address: number, read: (address: number) => number | undefined) {
  const opcode = read(address), instruction = opcode === undefined ? undefined : instructions[opcode];
  const bytes = [opcode];
  for (let offset = 1; offset < (instruction?.length ?? 1); offset++) bytes.push(read((address + offset) & 0xffff));
  return { address, bytes, complete: instruction !== undefined && bytes.every(byte => byte !== undefined),
    assembly: opcode === undefined ? "Unavailable" : instruction === undefined ? `.byte $${hex(opcode, 2)}`
      : disassemble6502(address, bytes, instructions) };
}

/** Decode forwards through observable storage. Data accesses and CPU execution are never needed. */
export function disassemble6502Rows(read: (address: number) => number | undefined, start: number,
  instructions: InstructionCatalogue, count = 16): readonly DisassemblyRow[] {
  return disassemblyRows(start, count, address => decode6502(instructions, address, read));
}
