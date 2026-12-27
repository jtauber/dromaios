import { xtTextPage } from "./xt-screen.js";
import type { XtMachine } from "./xt-session.js";
import type { Cpu8088Snapshot } from "../../src/components/cpus/generated/8088-cpu.js";

type Register = "ax" | "bx" | "cx" | "dx" | "ds" | "es" | "ss" | "sp" | "si" | "di";
export type XtRegisterValues = Readonly<Partial<Record<Register, string>>>;

export function matchesXtRegisters(registers: XtRegisterValues | undefined, cpu: Cpu8088Snapshot): boolean {
  return Object.entries(registers ?? {}).every(([key, value]) => cpu[key as Register] === parseInt(value, 16));
}

/** Guards for the chapter's audited DOS load layout, checked only at the selected stop. */
export interface XtDosObservation {
  readonly bytes: { readonly address: string; readonly value: string };
  readonly ramByte?: { readonly address: string; readonly value: string };
  readonly registers?: XtRegisterValues;
  readonly egaPixel?: { readonly mode?: "04h" | "0Dh" | "10h"; readonly x: number; readonly y: number; readonly index: number; readonly pins: number };
  readonly egaPlane?: { readonly plane: number; readonly offset: string; readonly value: string };
  readonly screen?: { readonly contains: string; readonly lastLine: string };
}

export function matchesXtDosObservation(expect: XtDosObservation, machine: XtMachine, cpu = machine.cpu.snapshot()): boolean {
  const { ram } = machine;
  const address = parseInt(expect.bytes.address, 16), bytes = expect.bytes.value.split(" ").map(b => parseInt(b, 16));
  if (address + bytes.length > ram.size || bytes.some((byte, i) => ram.read(address + i) !== byte)) return false;
  if (!matchesXtRegisters(expect.registers, cpu)) return false;
  if (expect.ramByte) {
    const operand = parseInt(expect.ramByte.address, 16);
    if (operand >= ram.size || ram.read(operand) !== parseInt(expect.ramByte.value, 16)) return false;
  }
  if (expect.egaPlane) {
    const { plane, offset, value } = expect.egaPlane;
    if (!("ega" in machine) || machine.ega.planeByte(plane, parseInt(offset, 16)) !== parseInt(value, 16)) return false;
  }
  if (expect.egaPixel) {
    const { mode, x, y, index, pins } = expect.egaPixel;
    if (!("ega" in machine) || machine.ega.interleavedShift !== (mode === "04h")
      || machine.ega.displayLines !== (mode === "10h" ? 350 : 200)) return false;
    const pixel = machine.ega.inspectGraphicsPixel(x, y);
    if (!pixel || (mode === "04h" ? pixel.paletteIndex : pixel.index) !== index || pixel.pins !== pins) return false;
  }
  if (!expect.screen) return true;
  const lines = xtTextPage(machine)?.split("\n").filter(Boolean);
  return !!lines && lines.includes(expect.screen.contains) && lines.at(-1) === expect.screen.lastLine;
}
