import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { hex } from "./hex.js";
import type { DebugLocation } from "./instruction-debugger.js";
import type { MacCall } from "./mac128k-call-stack.js";
import { inspectFileRequest, inspectFileResult, type MacFileTrap } from "./mac128k-file-manager.js";
import type { MacResourceKey } from "./mac-resources.js";
import {
  macBitmap, macBitPreview, macDrawingFont, macDrawingPort, macDrawingText, macGlyphLabels,
  type MacBitmap, type MacBitPreview, type MacDrawingRect, type MacTextLayout,
} from "./mac128k-quickdraw.js";
import {
  inspectMacWindows, macEventFields, macEventKind, macPoint, macRamOffset, macRect, macWindowLabel,
  ramLong, ramPointer, ramSignedWord, ramText, ramWord, readMacStorage, windowRecordSize,
} from "./mac128k-inspection.js";

// Bit 10 on an OS file transfer means asynchronous I/O. Only Toolbox glue pops a return PC.
const autoPopBit = 0x0400;
const isAutoPop = (opcode: number) => (opcode & 0xfc00) === 0xac00;
export const macInlineTrap = (opcode: number) => isAutoPop(opcode) ? opcode & ~autoPopBit : opcode;

interface TrapArgument {
  readonly name: string;
  readonly offset: number;
  readonly size: 2 | 4;
  readonly representation: "signed word in ticks" | "hex word" | "signed word" | "Boolean byte" | "Point"
    | "address of Pattern" | "address of BitMap" | "source mode" | "region handle" | "text pointer"
    | "WindowPtr" | "address of Rect" | "address of EventRecord" | "address of WindowPtr" | "resource type" | "resource ID";
  readonly modes?: Readonly<Record<number, string>>;
  readonly drawing?: { readonly role: MacDrawingRect["role"]; readonly bitmap: string; readonly pattern: string | null };
}

type TrapResult = { readonly offset: number; readonly output?: string } & (
  | { readonly representation: "Boolean byte" }
  | { readonly representation: "signed width in pixels" }
  | { readonly representation: "window part word"; readonly parts: Readonly<Record<number, string>> }
  | { readonly representation: "resource handle" }
);

export interface MacToolboxTrap {
  readonly opcode: number;
  readonly name: string;
  readonly arguments?: readonly TrapArgument[];
  readonly result?: TrapResult;
  readonly text?: MacTextLayout;
}

export type MacTrapCatalogue = ReturnType<typeof macTrapCatalogue>;

/** Toolbox forms share a stack layout. File Manager words select their own A0 layout. */
export function macTrapCatalogue(entries: readonly MacToolboxTrap[], fileTraps: readonly MacFileTrap[] = []) {
  const labels = new Map<number, string>();
  const layouts = new Map<number, readonly TrapArgument[]>();
  const returns = new Map<number, { name: string; result: TrapResult; output?: TrapArgument }>();
  const text = new Map<number, MacTextLayout>();
  for (const { opcode: inline, name, arguments: args, result, text: drawing } of entries) {
    const autoPop = inline | autoPopBit;
    labels.set(inline, `${name} $${hex(inline, 4)}`);
    labels.set(autoPop, `${name} $${hex(autoPop, 4)} (auto-pop)`);
    if (args?.length) layouts.set(inline, args);
    if (drawing) text.set(inline, drawing);
    if (result) {
      const output = result.output ? args?.find(arg => arg.name === result.output) : undefined;
      if (result.output && !output) throw new Error(`Missing Toolbox output ${name}.${result.output}`);
      returns.set(inline, { name, result, output });
    }
  }
  const files = new Map<number, MacFileTrap>();
  for (const trap of fileTraps) {
    files.set(trap.opcode, trap);
    labels.set(trap.opcode, `${trap.name} $${hex(trap.opcode, 4)}`);
  }
  return { traps: [...entries, ...fileTraps], labels, layouts, returns, text, files };
}

/** The auto-pop stub's JSR leaves a longword above the Pascal arguments. */
export const macTrapStackPrefix = (opcode: number) => isAutoPop(opcode) ? 4 : 0;

export interface TrapReading {
  name: string;
  value: string;
  slot?: number;
  target?: number;
  windowTitle?: string;
  resource?: MacResourceKey;
  glyphs?: { file: string; id: number; bytes: Uint8Array; truncated: boolean };
  bitmap?: MacBitmap;
  baseTarget?: number;
  preview?: MacBitPreview;
  drawing?: MacDrawingRect;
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

function patternAt(board: Mac128k, name: string, address: number, slot?: number): TrapReading {
  const preview = macBitPreview(board, address, 1, 8, 8);
  const bytes = preview ? Array.from(preview.bytes, byte => hex(byte, 2)).join(" ") : "unavailable";
  return { name, slot, target: preview && macRamOffset(board, address, 8, false), preview,
    value: `Pattern $${hex(address, 6)} (${bytes})` };
}

function bitmapAt(board: Mac128k, name: string, address: number, slot: number): TrapReading {
  const target = macRamOffset(board, address, 14), label = `BitMap $${hex(address, 6)}`;
  if (target === undefined) return { name, slot, value: label + " (unavailable)" };
  const bitmap = macBitmap(board, target);
  const { base, bounds, rowBytes } = bitmap, [top, left, bottom, right] = bounds;
  return { name, slot, target, bitmap, value: `${label} · ${rowBytes} bytes/row · (${bounds.join(",")})`,
    baseTarget: base ? macRamOffset(board, base, 1, false) : undefined,
    preview: base ? macBitPreview(board, base, rowBytes, right - left, bottom - top) : undefined };
}

function penAt(board: Mac128k, port: number | undefined, when: "before" | "after"): TrapReading {
  const name = "pnLoc " + when;
  if (port === undefined || port + 52 > board.ram.size) return { name, value: "unavailable" };
  const slot = port + 48, { x, y } = macPoint(board, slot);
  return { name, slot, value: `(${x},${y})` };
}

function textAt(board: Mac128k, stack: number, layout: MacTextLayout, font?: { file: string; id: number }): TrapReading {
  const source = macDrawingText(board, stack, layout);
  if (!source) return { name: "text", value: "unavailable" };
  const { start, count, bytes } = source;
  const truncated = bytes.length < count;
  const value = `“${macGlyphLabels(bytes).join("")}”` + (truncated ? "…" : "");
  const reading: TrapReading = { name: "text", slot: count ? start : undefined, value };
  if (font && count) reading.glyphs = { ...font, bytes, truncated };
  return reading;
}

export function inspectMacTrapArguments(board: Mac128k, opcode: number, sp: number,
  catalogue: MacTrapCatalogue, parameterBlock?: number): TrapReading[] {
  const file = catalogue.files.get(opcode);
  if (file) return inspectFileRequest(board, file, parameterBlock ?? board.cpu.snapshot().a0);
  const inline = macInlineTrap(opcode), args = catalogue.layouts.get(inline);
  if (!args) return [];
  const base = sp + macTrapStackPrefix(opcode);
  const readings = args.map(({ name, offset, size, representation, modes, drawing }): TrapReading => {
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
      case "source mode": {
        const code = ramWord(board, slot);
        return { name, slot, value: modes?.[code] ? `${modes[code]} (${code})` : String(code) };
      }
      case "Point": {
        const { x, y } = macPoint(board, slot);
        return { name, slot, value: `(${x},${y})` };
      }
      case "address of Rect":
      case "address of Pattern":
      case "address of BitMap":
      case "text pointer":
      case "region handle":
      case "address of EventRecord":
      case "address of WindowPtr": {
        const address = ramPointer(board, slot);
        if (!address) return { name, slot, value: "NIL" };
        if (representation === "text pointer") {
          return { name, slot, value: `$${hex(address, 6)}`, target: macRamOffset(board, address, 1, false) };
        }
        if (representation === "address of Pattern") return patternAt(board, name, address, slot);
        if (representation === "address of BitMap") return bitmapAt(board, name, address, slot);
        if (representation === "region handle") {
          return { name, slot, target: macRamOffset(board, address, 4), value: `RgnHandle $${hex(address, 6)}` };
        }
        if (representation === "address of Rect") {
          const target = macRamOffset(board, address, 8);
          const label = `Rect $${hex(address, 6)}`;
          if (target === undefined) return { name, slot, value: label + " (unavailable)" };
          const bounds = macRect(board, target);
          const rect: TrapReading = { name, slot, target, value: `${label} (${bounds.join(",")})` };
          if (drawing) rect.drawing = { role: drawing.role, address: target, bounds };
          return rect;
        }
        const event = representation === "address of EventRecord";
        return { name, slot, value: `${event ? "EventRecord" : "WindowPtr slot"} $${hex(address, 6)}`,
          target: macRamOffset(board, address, event ? 16 : 4) };
      }
    }
  });
  // Resolve named arguments only after decoding the stack. Bitmap and rectangle order is immaterial.
  for (const [i, arg] of args.entries()) {
    if (!arg.drawing) continue;
    const { bitmap, pattern } = arg.drawing, reading = readings[i]!;
    const port = bitmap === "portBits" ? macDrawingPort(board) : undefined;
    if (reading.drawing) {
      const bits = port === undefined ? readings.find(r => r.name === bitmap)?.bitmap : macBitmap(board, port + 2);
      reading.drawing = { ...reading.drawing, bitmap: bits };
    }
    if (pattern === "pnPat") {
      readings.push(port !== undefined && port + 66 <= board.ram.size
        ? patternAt(board, pattern, port + 58) : { name: pattern, value: "unavailable" });
    }
  }
  const text = catalogue.text.get(inline);
  if (text) {
    // The ROM can draw before startup has set CurA5.
    const port = macDrawingPort(board, board.cpu.snapshot().a5);
    const settings = port === undefined ? undefined : macDrawingFont(board, port, text.styles);
    readings.push(textAt(board, base, text, settings?.bitmap));
    if (!catalogue.returns.has(inline)) readings.push(penAt(board, port, "before"));
    if (settings) readings.push(settings.font, settings.size, settings.style);
    else readings.push({ name: "font", value: "unavailable" });
  }
  return readings;
}

/** Keep only the inputs needed on return. The dispatcher can reuse the argument slots. */
export function captureMacTrapInputs(board: Mac128k, call: MacCall, catalogue: MacTrapCatalogue): MacCall {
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

/** Inspect the caller's parameter block or the Toolbox result after Pascal argument cleanup. */
export function inspectMacTrapReturn(board: Mac128k, call: MacCall, sp: number, catalogue: MacTrapCatalogue): TrapReading[] {
  if (call.trapOpcode === undefined) return [];
  const file = catalogue.files.get(call.trapOpcode);
  if (file && call.parameterBlock !== undefined && sp === call.stack) return inspectFileResult(board, file, call.parameterBlock);
  const inline = macInlineTrap(call.trapOpcode), text = catalogue.text.get(inline);
  const layout = catalogue.returns.get(inline);
  if (!layout) {
    if (!text || sp !== ((call.stack + text.stackBytes) >>> 0)) return [];
    return [penAt(board, macDrawingPort(board, board.cpu.snapshot().a5), "after")];
  }
  if (sp !== ((call.stack + layout.result.offset) >>> 0)) return [];
  const { name, result, output } = layout;
  const slot = macRamOffset(board, sp, result.representation === "resource handle" ? 4 : 2);
  if (slot === undefined) return [];
  if (result.representation === "resource handle") return inspectResourceHandle(board, name, slot, call.resource);
  let value: string;
  if (result.representation === "signed width in pixels") {
    value = `${ramSignedWord(board, slot)} px`;
  } else if (result.representation === "Boolean byte") {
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
export function macTrapBreakpoint(inline: number, labels: ReadonlyMap<number, string>, currentBoard: () => Mac128k) {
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
