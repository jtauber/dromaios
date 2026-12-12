import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { hex } from "./hex.js";
import type { DebugLocation } from "./instruction-debugger.js";
import { macRamOffset, ramPointer, ramWord, readMacStorage } from "./mac128k-inspection.js";

const autoPopBit = 0x0400;

interface TrapArgument {
  readonly name: string;
  readonly offset: number;
  readonly representation: "signed word in ticks" | "hex word" | "EventRecord pointer";
}

export interface MacToolboxTrap {
  readonly opcode: number;
  readonly name: string;
  readonly arguments?: readonly TrapArgument[];
}

/** Both forms of a trap share an argument layout and keep distinct disassembly labels. */
export function macToolboxCatalogue(entries: readonly MacToolboxTrap[]) {
  const labels = new Map<number, string>();
  const layouts = new Map<number, readonly TrapArgument[]>();
  for (const { opcode: inline, name, arguments: args } of entries) {
    const autoPop = inline | autoPopBit;
    labels.set(inline, `${name} $${hex(inline, 4)}`);
    labels.set(autoPop, `${name} $${hex(autoPop, 4)} (auto-pop)`);
    if (args?.length) layouts.set(inline, args);
  }
  return { labels, layouts };
}

/** The auto-pop stub's JSR leaves a longword above the Pascal arguments. */
export const macTrapStackPrefix = (opcode: number) => opcode & autoPopBit ? 4 : 0;

interface ArgumentReading { name: string; value: string; slot?: number; target?: number }

export function inspectMacTrapArguments(board: Mac128k, opcode: number, sp: number,
  catalogue: ReturnType<typeof macToolboxCatalogue>): ArgumentReading[] {
  const args = catalogue.layouts.get(opcode & ~autoPopBit);
  if (!args) return [];
  const base = sp + macTrapStackPrefix(opcode);
  return args.map(({ name, offset, representation }) => {
    const pointer = representation === "EventRecord pointer";
    const slot = macRamOffset(board, base + offset, pointer ? 4 : 2);
    if (slot === undefined) return { name, value: "unavailable" };
    if (pointer) {
      const address = ramPointer(board, slot);
      return address ? { name, slot, value: `EventRecord $${hex(address, 6)}`, target: macRamOffset(board, address, 16) }
        : { name, slot, value: "NIL" };
    }
    const word = ramWord(board, slot);
    const value = representation === "hex word" ? `$${hex(word, 4)}` : `${(word << 16) >> 16} ticks`;
    return { name, slot, value };
  });
}

/** Inspect the pending instruction in the current mapping, without reading any devices. */
export function macToolboxBreakpoint(inline: number, labels: ReadonlyMap<number, string>, currentBoard: () => Mac128k) {
  return ({ address }: DebugLocation): string | undefined => {
    if (address & 1) return;
    const board = currentBoard(), high = readMacStorage(board, address);
    if (high === undefined || (high & 0xf0) !== 0xa0) return;
    const low = readMacStorage(board, address + 1);
    if (low === undefined) return;
    const word = (high << 8) | low;
    return (word & ~autoPopBit) === inline ? labels.get(word) : undefined;
  };
}
