import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacDrive } from "../../src/machines/68000/mac-128k/floppy.js";
import type { Cpu68000Snapshot } from "../../src/components/cpus/generated/68000-cpu.js";
import { decodeCaptured68000 } from "./68000-disassembly.js";
import { hex } from "./hex.js";
import type { DebugLocation } from "./instruction-debugger.js";
import type { MacResourceLocation } from "./mac-resources.js";

export interface MacLabStop {
  readonly address: number;
  readonly space: "rom" | "ram";
  readonly instruction: readonly number[];
  readonly application?: string;
  readonly pointer?: { readonly register: `a${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}`; readonly address: number };
  readonly dataRegister?: { readonly register: `d${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}`; readonly value: number };
  readonly ramWord?: { readonly address: number; readonly value: number };
  readonly ramLong?: { readonly address: number; readonly value: number };
  readonly resource?: MacResourceLocation;
  readonly label: string;
  readonly description: string;
}

export function macBoundaryText(record: ReturnType<typeof stepMac128k>, names: readonly (string | null)[]): string {
  const operation = record.instruction ? decodeCaptured68000(record.instruction, names).assembly
    : "level" in record ? `Level ${record.level} interrupt entry` : "Exception entry";
  return `$${hex(record.before.physicalPc, 6)} ${operation}`;
}

/** Only RAM and ROM are safe to inspect. In particular, reading the SCC can reset its register pointer. */
export function macStorage(pc: number, overlay: boolean): DebugLocation {
  const address = pc & 0xffffff;
  if (address < 0x400000) return { address, space: overlay ? "rom" : "ram" };
  if (address < 0x500000) return { address, space: "rom" };
  if (address >= 0x600000 && address < 0x800000 && overlay) return { address, space: "ram" };
  return { address, space: "unavailable" };
}

export function readMacStorage(board: Mac128k, pc: number): number | undefined {
  const { address, space } = macStorage(pc, board.via.overlay());
  if (space === "ram") return board.ram.read(address % board.ram.size);
  if (space === "rom" && board.firmware.loaded) {
    const value = board.firmware.read(address % board.firmware.size);
    if (typeof value === "number") return value;
  }
  return undefined;
}

function currentApplicationIs(board: Mac128k, name: string): boolean {
  const curApName = 0x910;
  if (board.via.overlay() || board.ram.read(curApName) !== name.length) return false;
  for (let i = 0; i < name.length; i++) {
    if (board.ram.read(curApName + 1 + i) !== name.charCodeAt(i)) return false;
  }
  return true;
}

export function macStopMatches(board: Mac128k, stop: MacLabStop, { cpu, bytes }: {
  readonly cpu?: Cpu68000Snapshot; readonly bytes?: readonly (number | undefined)[];
} = {}): boolean {
  if (macStorage(stop.address, board.via.overlay()).space !== stop.space) return false;
  if (stop.application && !currentApplicationIs(board, stop.application)) return false;
  if (stop.pointer && (!cpu || (cpu[stop.pointer.register] & 0xffffff) !== stop.pointer.address)) return false;
  if (stop.dataRegister && cpu?.[stop.dataRegister.register] !== stop.dataRegister.value) return false;
  if (stop.ramWord && ramWord(board, stop.ramWord.address) !== stop.ramWord.value) return false;
  if (stop.ramLong && ramLong(board, stop.ramLong.address) !== stop.ramLong.value) return false;
  if (bytes) return stop.instruction.length === bytes.length && stop.instruction.every((byte, i) => byte === bytes[i]);
  return stop.instruction.every((byte, i) => readMacStorage(board, stop.address + i) === byte);
}

export const ramWord = (board: Mac128k, a: number) => board.ram.read(a) * 256 + board.ram.read(a + 1);
export const ramSignedWord = (board: Mac128k, a: number) => ramWord(board, a) << 16 >> 16;
export const ramLong = (board: Mac128k, a: number) => ramWord(board, a) * 65536 + ramWord(board, a + 2);
export const ramPointer = (board: Mac128k, at: number) => ramLong(board, at) & 0xffffff;
const macRoman = new TextDecoder("macintosh");
export const decodeMacRoman = (bytes: Uint8Array) => macRoman.decode(bytes);
export const ramText = (board: Mac128k, at: number, length: number) =>
  decodeMacRoman(Uint8Array.from({ length }, (_, i) => board.ram.read(at + i)));

/** Validate a whole object before inspecting the physical RAM behind its logical address. */
export function macRamOffset(board: Mac128k, address: number, length: number, aligned = true): number | undefined {
  if (macStorage(address, board.via.overlay()).space !== "ram" || (aligned && address % 2 !== 0)) return undefined;
  const offset = (address & 0xffffff) % board.ram.size;
  return offset + length <= board.ram.size ? offset : undefined;
}

export function mountedMacDisk(board: Mac128k, drive: MacDrive) {
  return drive === "internal" ? board.iwm.disk : board.iwm.externalDisk;
}

export function macWindowList(board: Mac128k): number | undefined {
  return board.via.overlay() ? undefined : ramLong(board, 0x9d6);
}

interface MacWindow {
  readonly record: number;
  readonly visible: boolean;
  readonly handle?: number;
  readonly titleAddress?: number;
  readonly title?: string;
}

export const windowRecordSize = 156;

export function macWindowLabel(window: MacWindow): string {
  const title = window.title === undefined ? "Title unavailable" : window.title || "Untitled";
  return window.visible ? title : `${title} (hidden)`;
}

/** Follow WindowList in guest order, sampling only the physical RAM backing each pointer. */
export function inspectMacWindows(board: Mac128k): { windows: MacWindow[]; notice?: string } {
  const windows: MacWindow[] = [], seen = new Set<number>();
  const head = macWindowList(board);
  if (head === undefined) return { windows, notice: "Low memory is covered by the ROM overlay." };
  const { ram } = board;
  const pointer = (at: number) => ramPointer(board, at);
  function readTitle(titleHandle: number) {
    if (!titleHandle) return { title: "" };
    const handle = macRamOffset(board, titleHandle, 4);
    if (handle === undefined) return {};
    const address = pointer(handle);
    const start = address ? macRamOffset(board, address, 1, false) : undefined;
    if (start === undefined) return { handle };
    const length = ram.read(start);
    if (start + 1 + length > ram.size) return { handle };
    return { handle, titleAddress: start, title: ramText(board, start + 1, length) };
  }
  let next = head & 0xffffff;
  while (next !== 0) {
    const record = macRamOffset(board, next, windowRecordSize);
    if (record === undefined) return { windows, notice: `Invalid window record at $${hex(next, 6)}.` };
    if (seen.has(record)) return { windows, notice: `Repeated window record at $${hex(record, 6)}.` };
    if ((windows.length + 1) * windowRecordSize > ram.size) return { windows, notice: "Window records exceed available RAM." };
    seen.add(record);
    windows.push({ record, visible: ram.read(record + 110) !== 0, ...readTitle(pointer(record + 134)) });
    next = pointer(record + 144);
  }
  return { windows };
}

const eventKinds = ["nullEvent", "mouseDown", "mouseUp", "keyDown", "keyUp", "autoKey", "updateEvt", "diskEvt", "activateEvt"];
export const macEventKind = (kind: number) => eventKinds[kind] ?? "event";

export function macPoint(board: Mac128k, at: number) {
  return { y: ramSignedWord(board, at), x: ramSignedWord(board, at + 2) };
}

export type MacRect = readonly [top: number, left: number, bottom: number, right: number];
export function macRect(board: Mac128k, at: number): MacRect {
  return [ramSignedWord(board, at), ramSignedWord(board, at + 2), ramSignedWord(board, at + 4), ramSignedWord(board, at + 6)];
}

/** Both an EventRecord and the payload of an event queue element have these 16 bytes. */
export function macEventFields(board: Mac128k, at: number) {
  return { kind: ramWord(board, at), message: ramLong(board, at + 2), ticks: ramLong(board, at + 6),
    ...macPoint(board, at + 10), modifiers: ramWord(board, at + 14) };
}

export function macQueuedEvent(board: Mac128k) {
  if (board.via.overlay()) return undefined;
  const address = ramLong(board, 0x150); // Event queue header's qTail, pointing to an EvQEl in RAM.
  if (!address || (address & 1) || address + 22 > board.ram.size) return undefined;
  return { address, ...macEventFields(board, address + 6) };
}
