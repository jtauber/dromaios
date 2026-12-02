import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { DebugLocation } from "./instruction-debugger.js";

export interface MacRomStop { readonly address: number; readonly opcode: number; readonly label: string; readonly description: string }

/** Only RAM and ROM are safe to inspect. In particular, reading the SCC can reset its register pointer. */
export function macStorage(board: Mac128k, pc: number): DebugLocation {
  const address = pc & 0xffffff;
  if (address < 0x400000) return { address, space: board.via.overlay() ? "rom" : "ram" };
  if (address < 0x500000) return { address, space: "rom" };
  if (address >= 0x600000 && address < 0x800000 && board.via.overlay()) return { address, space: "ram" };
  return { address, space: "unavailable" };
}

export function readMacStorage(board: Mac128k, pc: number): number | undefined {
  const { address, space } = macStorage(board, pc);
  if (space === "ram") return board.ram.read(address % board.ram.size);
  if (space === "rom" && board.firmware.loaded) {
    const value = board.firmware.read(address % board.firmware.size);
    if (typeof value === "number") return value;
  }
  return undefined;
}

export function macQueuedEvent(board: Mac128k) {
  if (board.via.overlay()) return undefined;
  const word = (a: number) => board.ram.read(a) * 256 + board.ram.read(a + 1);
  const long = (a: number) => word(a) * 65536 + word(a + 2);
  const address = long(0x150); // Event queue header's qTail, pointing to an EvQEl in RAM.
  if (!address || (address & 1) || address + 20 > board.ram.size) return undefined;
  const coordinate = (a: number) => word(a) << 16 >> 16;
  return { address, kind: word(address + 6), ticks: long(address + 12), x: coordinate(address + 18), y: coordinate(address + 16) };
}
