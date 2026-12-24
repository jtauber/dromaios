import type { DisassemblyRow } from "./disassembly.js";
import type { InstructionControlFlow } from "./instruction-shape.js";
import { hex } from "./hex.js";

interface Z80Form {
  readonly name: string;
  readonly length: number;
  readonly controlFlow: InstructionControlFlow;
}
export interface Z80Catalogue {
  /** Prefix key to number of operand bytes before the next opcode. */
  readonly pages: Readonly<Record<number, number>>;
  readonly instructions: Readonly<Record<number, Z80Form>>;
}
export interface Z80Row extends DisassemblyRow {
  readonly controlFlow: InstructionControlFlow;
}

const signed = (byte: number) => byte < 128 ? byte : byte - 256;

/** The caller supplies observed bytes or a captured instruction, never a live I/O bus. */
export function decodeZ80(catalogue: Z80Catalogue, address: number, read: (address: number) => number | undefined): Z80Row {
  const bytes: (number | undefined)[] = [];
  function take() {
    const byte = read((address + bytes.length) & 0xffff);
    bytes.push(byte);
    return byte;
  }
  function unknown(): Z80Row {
    return { address, bytes, assembly: bytes.includes(undefined) ? "—" : "Undocumented",
      complete: false, controlFlow: "sequential" };
  }

  let opcode = take(), displacement: number | undefined;
  while (opcode !== undefined && catalogue.pages[opcode] !== undefined) {
    if (catalogue.pages[opcode]) displacement = take();
    const next = take();
    if (next === undefined) return unknown();
    opcode = opcode * 256 + next;
  }
  const form = opcode === undefined ? undefined : catalogue.instructions[opcode];
  if (!form) return unknown();
  let operand = bytes.length;
  while (bytes.length < form.length) take();
  if (bytes.includes(undefined)) return unknown();
  const next = () => bytes[operand++]!;
  const assembly = form.name.replace(/\+?d|nn|n|e|h/g, part => {
    switch (part) {
      case "d": case "+d": {
        const d = signed(displacement ?? next());
        return (d < 0 ? "−" : part === "d" ? "" : "+") + "$" + hex(Math.abs(d), 2);
      }
      case "h": return "$FF" + hex(next(), 2);
      case "nn": return "$" + hex(next() | next() << 8, 4);
      case "e": return "$" + hex((address + form.length + signed(next())) & 0xffff, 4);
      default: return "$" + hex(next(), 2);
    }
  });
  return { address, bytes, assembly, complete: true, controlFlow: form.controlFlow };
}
