import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import { decodeCaptured68000 } from "./68000-disassembly.js";
import { hex } from "./hex.js";
import type { DebugLocation } from "./instruction-debugger.js";

export interface MacLabStop {
  readonly address: number;
  readonly space: "rom" | "ram";
  readonly instruction: readonly number[];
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

const finderName = [6, 0x46, 0x69, 0x6e, 0x64, 0x65, 0x72]; // Pascal string at CurApName.

export function macStopMatches(board: Mac128k, stop: MacLabStop, bytes?: readonly (number | undefined)[]): boolean {
  if (macStorage(stop.address, board.via.overlay()).space !== stop.space) return false;
  if (stop.space === "ram" && !finderName.every((byte, i) => board.ram.read(0x910 + i) === byte)) return false;
  if (bytes) return stop.instruction.length === bytes.length && stop.instruction.every((byte, i) => byte === bytes[i]);
  return stop.instruction.every((byte, i) => readMacStorage(board, stop.address + i) === byte);
}

const ramWord = (board: Mac128k, a: number) => board.ram.read(a) * 256 + board.ram.read(a + 1);
const ramLong = (board: Mac128k, a: number) => ramWord(board, a) * 65536 + ramWord(board, a + 2);

export function macWindowList(board: Mac128k): number | undefined {
  return board.via.overlay() ? undefined : ramLong(board, 0x9d6);
}

export function macQueuedEvent(board: Mac128k) {
  if (board.via.overlay()) return undefined;
  const address = ramLong(board, 0x150); // Event queue header's qTail, pointing to an EvQEl in RAM.
  if (!address || (address & 1) || address + 22 > board.ram.size) return undefined;
  const coordinate = (a: number) => ramWord(board, a) << 16 >> 16;
  return { address, kind: ramWord(board, address + 6), message: ramLong(board, address + 8), modifiers: ramWord(board, address + 20), ticks: ramLong(board, address + 12), x: coordinate(address + 18), y: coordinate(address + 16) };
}
