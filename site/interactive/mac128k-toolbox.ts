import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { hex } from "./hex.js";
import type { DebugLocation } from "./instruction-debugger.js";
import type { MacCall } from "./mac128k-call-stack.js";
import { macEventFields, macEventKind, macPoint, macRamOffset, ramPointer, ramWord, readMacStorage, windowRecordSize } from "./mac128k-inspection.js";

const autoPopBit = 0x0400;

interface TrapArgument {
  readonly name: string;
  readonly offset: number;
  readonly representation: "signed word in ticks" | "hex word" | "Point" | "address of EventRecord" | "address of WindowPtr";
}

type TrapResult = { readonly offset: number; readonly output: string } & (
  | { readonly representation: "Boolean byte" }
  | { readonly representation: "window part word"; readonly parts: Readonly<Record<number, string>> }
);

export interface MacToolboxTrap {
  readonly opcode: number;
  readonly name: string;
  readonly arguments?: readonly TrapArgument[];
  readonly result?: TrapResult;
}

export type MacToolboxCatalogue = ReturnType<typeof macToolboxCatalogue>;

/** Both forms of a trap share a stack layout and keep distinct disassembly labels. */
export function macToolboxCatalogue(entries: readonly MacToolboxTrap[]) {
  const labels = new Map<number, string>();
  const layouts = new Map<number, readonly TrapArgument[]>();
  const returns = new Map<number, { name: string; result: TrapResult; output: TrapArgument }>();
  for (const { opcode: inline, name, arguments: args, result } of entries) {
    const autoPop = inline | autoPopBit;
    labels.set(inline, `${name} $${hex(inline, 4)}`);
    labels.set(autoPop, `${name} $${hex(autoPop, 4)} (auto-pop)`);
    if (args?.length) layouts.set(inline, args);
    if (result) {
      const output = args?.find(arg => arg.name === result.output);
      if (!output) throw new Error(`Missing Toolbox output ${name}.${result.output}`);
      returns.set(inline, { name, result, output });
    }
  }
  return { labels, layouts, returns };
}

/** The auto-pop stub's JSR leaves a longword above the Pascal arguments. */
export const macTrapStackPrefix = (opcode: number) => opcode & autoPopBit ? 4 : 0;

export interface TrapReading { name: string; value: string; slot?: number; target?: number }

export function inspectMacTrapArguments(board: Mac128k, opcode: number, sp: number,
  catalogue: MacToolboxCatalogue): TrapReading[] {
  const args = catalogue.layouts.get(opcode & ~autoPopBit);
  if (!args) return [];
  const base = sp + macTrapStackPrefix(opcode);
  return args.map(({ name, offset, representation }) => {
    const wordSized = representation === "hex word" || representation === "signed word in ticks";
    const slot = macRamOffset(board, base + offset, wordSized ? 2 : 4);
    if (slot === undefined) return { name, value: "unavailable" };
    if (representation === "Point") {
      const { x, y } = macPoint(board, slot);
      return { name, slot, value: `(${x},${y})` };
    }
    if (!wordSized) {
      const address = ramPointer(board, slot);
      if (!address) return { name, slot, value: "NIL" };
      const event = representation === "address of EventRecord";
      return { name, slot, value: `${event ? "EventRecord" : "WindowPtr slot"} $${hex(address, 6)}`,
        target: macRamOffset(board, address, event ? 16 : 4) };
    }
    const word = ramWord(board, slot);
    const value = representation === "hex word" ? `$${hex(word, 4)}` : `${(word << 16) >> 16} ticks`;
    return { name, slot, value };
  });
}

/** Capture the caller's pointer before the ROM reuses its argument slots. */
export function macTrapOutputPointer(board: Mac128k, opcode: number, stack: number, catalogue: MacToolboxCatalogue) {
  const layout = catalogue.returns.get(opcode & ~autoPopBit);
  if (!layout) return;
  const slot = macRamOffset(board, stack + layout.output.offset, 4);
  return slot === undefined ? undefined : ramPointer(board, slot);
}

function inspectOutput(board: Mac128k, { name, representation }: TrapArgument, pointer?: number): TrapReading {
  if (pointer === 0) return { name, value: "NIL" };
  const event = representation === "address of EventRecord";
  const slot = pointer === undefined ? undefined : macRamOffset(board, pointer, event ? 16 : 4);
  if (slot === undefined) return { name, value: "unavailable" };
  if (event) {
    const { kind, x, y } = macEventFields(board, slot);
    return { name, slot, value: `${macEventKind(kind)} (${x},${y})` };
  }
  const window = ramPointer(board, slot);
  return window ? { name, slot, value: `WindowPtr $${hex(window, 6)}`, target: macRamOffset(board, window, windowRecordSize) }
    : { name, slot, value: "NIL" };
}

/** Read the reserved result only at the caller's continuation, after Pascal argument cleanup. */
export function inspectMacTrapReturn(board: Mac128k, call: MacCall, sp: number, catalogue: MacToolboxCatalogue): TrapReading[] {
  if (call.trapOpcode === undefined) return [];
  const layout = catalogue.returns.get(call.trapOpcode & ~autoPopBit);
  if (!layout || sp !== ((call.stack + layout.result.offset) >>> 0)) return [];
  const { name, result, output } = layout;
  const slot = macRamOffset(board, sp, 2);
  if (slot === undefined) return [];
  let value: string;
  if (result.representation === "Boolean byte") {
    const byte = board.ram.read(slot);
    value = `${Boolean(byte)} ($${hex(byte, 2)})`;
  } else {
    const part = ramWord(board, slot), label = result.parts[part];
    value = label ? `${label} (${part})` : String(part);
  }
  return [{ name: `${name} result`, value, slot }, inspectOutput(board, output, call.outputPointer)];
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
