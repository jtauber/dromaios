import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { hex } from "./hex.js";
import type { DebugLocation } from "./instruction-debugger.js";
import type { MacCall } from "./mac128k-call-stack.js";
import type { MacResourceKey } from "./mac-resources.js";
import {
  inspectMacWindows, macEventFields, macEventKind, macPoint, macRamOffset, macRect, macWindowLabel,
  ramLong, ramPointer, ramSignedWord, ramText, ramWord, readMacStorage, windowRecordSize,
} from "./mac128k-inspection.js";

const autoPopBit = 0x0400;
export const macInlineTrap = (opcode: number) => opcode & ~autoPopBit;

interface TrapArgument {
  readonly name: string;
  readonly offset: number;
  readonly size: 2 | 4;
  readonly representation: "signed word in ticks" | "hex word" | "signed word" | "Boolean byte" | "Point"
    | "WindowPtr" | "address of Rect" | "address of EventRecord" | "address of WindowPtr" | "resource type" | "resource ID";
}

type TrapResult = { readonly offset: number; readonly output?: string } & (
  | { readonly representation: "Boolean byte" }
  | { readonly representation: "window part word"; readonly parts: Readonly<Record<number, string>> }
  | { readonly representation: "resource handle" }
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
  const returns = new Map<number, { name: string; result: TrapResult; output?: TrapArgument }>();
  for (const { opcode: inline, name, arguments: args, result } of entries) {
    const autoPop = inline | autoPopBit;
    labels.set(inline, `${name} $${hex(inline, 4)}`);
    labels.set(autoPop, `${name} $${hex(autoPop, 4)} (auto-pop)`);
    if (args?.length) layouts.set(inline, args);
    if (result) {
      const output = result.output ? args?.find(arg => arg.name === result.output) : undefined;
      if (result.output && !output) throw new Error(`Missing Toolbox output ${name}.${result.output}`);
      returns.set(inline, { name, result, output });
    }
  }
  return { labels, layouts, returns };
}

/** The auto-pop stub's JSR leaves a longword above the Pascal arguments. */
export const macTrapStackPrefix = (opcode: number) => opcode & autoPopBit ? 4 : 0;

export interface TrapReading {
  name: string;
  value: string;
  slot?: number;
  target?: number;
  windowTitle?: string;
  resource?: MacResourceKey;
}

function booleanAt(board: Mac128k, slot: number): string {
  const byte = board.ram.read(slot);
  return `${Boolean(byte)} ($${hex(byte, 2)})`;
}

/** A window may have disappeared from the screen while its record is still in WindowList. */
function windowAt(board: Mac128k, name: string, slot: number): TrapReading {
  const address = ramPointer(board, slot);
  if (!address) return { name, slot, value: "NIL" };
  const target = macRamOffset(board, address, windowRecordSize);
  const reading: TrapReading = { name, slot, value: `WindowPtr $${hex(address, 6)}`, target };
  if (target === undefined) return reading;
  const window = inspectMacWindows(board).windows.find(entry => entry.record === target);
  if (window) reading.windowTitle = macWindowLabel(window);
  return reading;
}

export function inspectMacTrapArguments(board: Mac128k, opcode: number, sp: number,
  catalogue: MacToolboxCatalogue): TrapReading[] {
  const args = catalogue.layouts.get(macInlineTrap(opcode));
  if (!args) return [];
  const base = sp + macTrapStackPrefix(opcode);
  return args.map(({ name, offset, size, representation }): TrapReading => {
    const slot = macRamOffset(board, base + offset, size);
    if (slot === undefined) return { name, value: "unavailable" };
    switch (representation) {
      case "resource type": return { name, slot, value: `'${ramText(board, slot, 4)}'` };
      case "resource ID":
      case "signed word": return { name, slot, value: String(ramSignedWord(board, slot)) };
      case "signed word in ticks": return { name, slot, value: `${ramSignedWord(board, slot)} ticks` };
      case "hex word": return { name, slot, value: `$${hex(ramWord(board, slot), 4)}` };
      case "Boolean byte": return { name, slot, value: booleanAt(board, slot) };
      case "WindowPtr": return windowAt(board, name, slot);
      case "Point": {
        const { x, y } = macPoint(board, slot);
        return { name, slot, value: `(${x},${y})` };
      }
      case "address of Rect":
      case "address of EventRecord":
      case "address of WindowPtr": {
        const address = ramPointer(board, slot);
        if (!address) return { name, slot, value: "NIL" };
        if (representation === "address of Rect") {
          const target = macRamOffset(board, address, 8);
          const bounds = target === undefined ? "unavailable" : macRect(board, target).join(",");
          return { name, slot, target, value: `Rect $${hex(address, 6)} (${bounds})` };
        }
        const event = representation === "address of EventRecord";
        return { name, slot, value: `${event ? "EventRecord" : "WindowPtr slot"} $${hex(address, 6)}`,
          target: macRamOffset(board, address, event ? 16 : 4) };
      }
    }
  });
}

/** Keep only the inputs needed on return. The dispatcher can reuse the argument slots. */
export function captureMacTrapInputs(board: Mac128k, call: MacCall, catalogue: MacToolboxCatalogue): MacCall {
  if (call.trapOpcode === undefined) return call;
  const inline = macInlineTrap(call.trapOpcode), layout = catalogue.returns.get(inline);
  if (!layout) return call;
  if (layout.output) {
    const slot = macRamOffset(board, call.stack + layout.output.offset, 4);
    if (slot !== undefined) return { ...call, outputPointer: ramPointer(board, slot) };
  }
  if (layout.result.representation === "resource handle") {
    const args = catalogue.layouts.get(inline);
    const type = args?.find(arg => arg.representation === "resource type");
    const id = args?.find(arg => arg.representation === "resource ID");
    const typeSlot = type && macRamOffset(board, call.stack + type.offset, 4);
    const idSlot = id && macRamOffset(board, call.stack + id.offset, 2);
    if (typeSlot !== undefined && idSlot !== undefined) {
      return { ...call, resource: { type: ramText(board, typeSlot, 4), id: ramSignedWord(board, idSlot) } };
    }
  }
  return call;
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
  return windowAt(board, name, slot);
}

function inspectResourceHandle(board: Mac128k, name: string, slot: number, resource?: MacResourceKey): TrapReading[] {
  const handle = ramPointer(board, slot);
  if (resource) name += `('${resource.type}', ${resource.id})`;
  if (!handle) return [{ name, slot, value: "NIL" }];
  const target = macRamOffset(board, handle, 4);
  const result = { name, slot, value: `Handle $${hex(handle, 6)}`, target };
  if (target === undefined) return [result, { name: "master pointer", value: "unavailable" }];
  const master = ramLong(board, target), data = master & 0xffffff;
  const pointer = { name: "master pointer", value: `$${hex(master, 8)}` };
  if (!data) return [result, pointer, { name: "data", value: "not resident" }];
  const address = macRamOffset(board, data, 1, false);
  return [result, pointer, { name: "data", value: `$${hex(data, 6)}`, target: address,
    resource: address === undefined ? undefined : resource }];
}

/** Read the reserved result only at the caller's continuation, after Pascal argument cleanup. */
export function inspectMacTrapReturn(board: Mac128k, call: MacCall, sp: number, catalogue: MacToolboxCatalogue): TrapReading[] {
  if (call.trapOpcode === undefined) return [];
  const layout = catalogue.returns.get(macInlineTrap(call.trapOpcode));
  if (!layout || sp !== ((call.stack + layout.result.offset) >>> 0)) return [];
  const { name, result, output } = layout;
  const slot = macRamOffset(board, sp, result.representation === "resource handle" ? 4 : 2);
  if (slot === undefined) return [];
  if (result.representation === "resource handle") return inspectResourceHandle(board, name, slot, call.resource);
  let value: string;
  if (result.representation === "Boolean byte") {
    value = booleanAt(board, slot);
  } else {
    const part = ramWord(board, slot), label = result.parts[part];
    value = label ? `${label} (${part})` : String(part);
  }
  const readings: TrapReading[] = [{ name: `${name} result`, value, slot }];
  if (output) readings.push(inspectOutput(board, output, call.outputPointer));
  return readings;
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
    return macInlineTrap(word) === inline ? labels.get(word) : undefined;
  };
}
