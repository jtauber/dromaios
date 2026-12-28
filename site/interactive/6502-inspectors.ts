import type { Cpu6502Snapshot } from "../../src/components/cpus/generated/6502-cpu.js";
import { create6502InstructionView } from "./6502-instruction-view.js";
import { createCodeView } from "./code-view.js";
import { registerFields } from "./register-fields.js";
import { decode6502, type InstructionCatalogue } from "./6502-disassembly.js";

/** The 6502 and 6510 share registers, flags and documented instruction encodings. */
export function create6502Inspectors(panel: (id: string) => HTMLElement, catalogue: InstructionCatalogue,
  memory: { readonly address: number }, browse: (address: number) => void, breaks: Parameters<typeof createCodeView>[3]) {
  const code = create6502Code(panel("code"), catalogue, memory, browse, breaks);
  const registers = create6502Registers(panel("registers"));
  const instruction = create6502InstructionView(panel("instruction"), browse)!;
  return { code, instruction, registers };
}

export function create6502Code(panel: HTMLElement, catalogue: InstructionCatalogue,
  memory: { readonly address: number }, browse: (address: number) => void, breaks: Parameters<typeof createCodeView>[3]) {
  return createCodeView(panel, (address, read) => {
    const row = decode6502(catalogue, address, read);
    const opcode = row.bytes[0];
    return { ...row, controlFlow: opcode === undefined ? "sequential" : catalogue[opcode]?.controlFlow ?? "sequential" };
  }, { get address() { return memory.address; }, browse }, breaks);
}

export function create6502Registers(panel: HTMLElement) {
  const registers = registerFields<Cpu6502Snapshot>(panel);
  for (const key of ["pc", "sp", "a", "x", "y"] as const) {
    registers.field(key.toUpperCase(), cpu => cpu[key], key === "pc" ? 4 : 2);
  }
  for (const flag of ["n", "v", "d", "i", "z", "c"] as const) {
    registers.field(flag.toUpperCase(), cpu => +cpu.flags[flag], 1, true);
  }
  return registers;
}
