import { hex } from "./hex.js";
import type { DisassemblyRow } from "./disassembly.js";

type Read = (address: number) => number | undefined;
type CapturedInstruction = { readonly address: number; readonly bytes: readonly number[] };
export type MacOpcodeRun = readonly [number, string | null];

export function expand68000Names(runs: readonly MacOpcodeRun[]): readonly (string | null)[] {
  const names = Array<string | null>(65536);
  runs.forEach(([start, name], i) => names.fill(name, start, runs[i + 1]?.[0] ?? 65536));
  return names;
}

const signed = (n: number, bits: 8 | 16) => (n << (32 - bits)) >> (32 - bits);
const dollar = (n: number, digits: number) => "$" + hex(n, digits);

export function decodeCaptured68000({ address, bytes }: CapturedInstruction, names: readonly (string | null)[]): DisassemblyRow {
  const row = decode68000(a => bytes[(a - address) >>> 0], address, names);
  return { ...row, bytes };
}

/** The chapter selects the instruction and its operand forms. Consume extension words in bus order. */
export function decode68000(read: Read, address: number, names: readonly (string | null)[]): DisassemblyRow {
  const bytes: (number | undefined)[] = [];
  function word(): number {
    const next = (address + bytes.length) >>> 0, hi = read(next), lo = read((next + 1) >>> 0);
    bytes.push(hi, lo);
    return (hi ?? 0) * 256 + (lo ?? 0);
  }
  const op = word(), name = names[op];
  function row(assembly: string): DisassemblyRow {
    const complete = bytes.every(b => b !== undefined);
    return { address, bytes, assembly: complete ? assembly : "Unavailable", complete };
  }
  if (address % 2 || bytes.includes(undefined)) return { address, bytes, assembly: address % 2 ? "Odd PC" : "Unavailable", complete: false };
  if (!name) return row("DC.W " + dollar(op, 4));
  if (name === "LINE_A" || name === "LINE_F") return row(name + " " + dollar(op, 4));
  const split = name.indexOf(" "), group = op >>> 12;
  let mnemonic = split === -1 ? name : name.slice(0, split);
  // These EA-immediate encodings share the chapter's ADDI/SUBI/etc. semantics.
  // Their opcode selects the ordinary ADD/SUB/etc. mnemonic.
  if (group >= 8 && group <= 13 && (op & 63) === 0x3c) mnemonic = mnemonic.replace(/I\./, ".");
  if (mnemonic === "STOP") return row("STOP #" + dollar(word(), 4));
  if (split === -1) return row(name);
  const operands = name.slice(split + 1), size = mnemonic.endsWith(".L") ? 4 : mnemonic.endsWith(".B") ? 1 : 2;
  const mode = (op >> 3) & 7, lower = op & 7, upper = (op >> 9) & 7;
  const move = group >= 1 && group <= 3;
  const movem = mnemonic.startsWith("MOVEM.");
  const mask = movem ? word() : 0; // Even memory-to-register fetches the mask before the EA.
  function immediate(width: number): string {
    let n = word();
    if (width === 1) n &= 255;
    if (width === 4) n = n * 65536 + word();
    return "#" + dollar(n, width * 2);
  }
  function indexed(base: string): string {
    const ext = word(), index = (ext & 0x8000 ? "A" : "D") + (ext >> 12 & 7) + (ext & 0x800 ? ".L" : ".W");
    return `${signed(ext & 255, 8)}(${base},${index})`;
  }
  function ea(m: number, r: number): string {
    const an = "A" + r;
    switch (m) {
      case 0: return "D" + r;
      case 1: return an;
      case 2: return `(${an})`;
      case 3: return `(${an})+`;
      case 4: return `-(${an})`;
      case 5: return `${signed(word(), 16)}(${an})`;
      case 6: return indexed(an);
      case 7:
        switch (r) {
          case 0: return dollar(word(), 4) + ".W";
          case 1: return dollar(word() * 65536 + word(), 8) + ".L";
          case 2: return `${signed(word(), 16)}(PC)`;
          case 3: return indexed("PC");
          case 4: return immediate(size);
        }
    }
    throw new Error("Invalid effective address in the 68000 catalogue.");
  }
  function operand(token: string, offset: number): string {
    switch (token) {
      case "control EA": case "MEMORY": case "PROGRAM":
        if (operands === "MEMORY,MEMORY" && !move) {
          const reg = "A" + (offset === 0 ? lower : upper);
          return mnemonic.startsWith("CMPM") ? `(${reg})+` : `-(${reg})`;
        }
        return move && offset > 0 ? ea(op >> 6 & 7, upper) : ea(mode, lower);
      case "IMMEDIATE":
        return immediate(mnemonic.startsWith("B") ? 1 : size);
      case "QUICK": return "#" + (upper || 8);
      case "#allocation": return "#" + signed(word(), 16);
      case "#n":
        if (mnemonic === "MOVEQ") return "#" + signed(op & 255, 8);
        if (mnemonic === "TRAP") return "#" + (op & 15);
        return immediate(operands.endsWith("CCR") ? 1 : 2);
      case "label": {
        const displacement = mnemonic.endsWith(".B") ? signed(op & 255, 8) : signed(word(), 16);
        return dollar((address + 2 + displacement) >>> 0, 6);
      }
      case "list": {
        const registers: string[] = [];
        const selected = (i: number) => mask & (1 << (mode === 4 ? 15 - i : i));
        const register = (i: number) => (i < 8 ? "D" : "A") + (i % 8);
        for (let i = 0; i < 16; i++) {
          if (!selected(i)) continue;
          const first = i;
          while (i % 8 !== 7 && selected(i + 1)) i++;
          registers.push(first === i ? register(i) : `${register(first)}-${register(i)}`);
        }
        return registers.join("/") || "#0";
      }
      default: return `${signed(word(), 16)}(A${lower})`; // MOVEP (d,An)
    }
  }
  const formatted = operands.replace(/control EA|MEMORY|PROGRAM|IMMEDIATE|QUICK|#allocation|#n|label|list|\(d,A[0-7]\)/g, operand);
  return row(mnemonic + " " + formatted);
}
