import type { C64Board } from "../../../components/devices/generated/c64-board.ts";
import type { Mos6526 } from "../../../components/devices/generated/mos-6526.ts";

// PA selects the row, PB the column. RESTORE has its own wire.
const keys = [
  ["Delete", "Return", "Right", "F7", "F1", "F3", "F5", "Down"],
  ["3", "W", "A", "4", "Z", "S", "E", "LeftShift"],
  ["5", "R", "D", "6", "C", "F", "T", "X"],
  ["7", "Y", "G", "8", "B", "H", "U", "V"],
  ["9", "I", "J", "0", "M", "K", "O", "N"],
  ["+", "P", "L", "-", ".", ":", "@", ","],
  ["£", "*", ";", "Home", "RightShift", "=", "↑", "/"],
  ["1", "←", "Control", "2", "Space", "Commodore", "Q", "RunStop"],
] as const;
export type C64Key = (typeof keys)[number][number] | "Restore";

export function setContact(board: C64Board, key: C64Key, down: boolean) {
  if (key === "Restore") return board.restoreKey(down);
  for (const [row, names] of keys.entries()) {
    const column = names.findIndex(name => name === key);
    if (column < 0) continue;
    const mask = 1 << column, contacts = board.contacts(row);
    return board.close(row, down ? contacts | mask : contacts & ~mask);
  }
  throw new RangeError("Unknown Commodore 64 key.");
}

/** Pull a whole connected group low, even when scanning in reverse. */
export function connectKeyboard(board: C64Board, cia: Mos6526) {
  let a = cia.portA() & ~board.portTwo(), b = cia.portB() & ~board.portOne();
  for (;;) {
    const before = a << 8 | b;
    for (let row = 0; row < 8; row++) {
      const contacts = board.contacts(row);
      if (contacts & ~b) a &= ~(1 << row);
      if (!(a & 1 << row)) b &= ~contacts;
    }
    if (before === (a << 8 | b)) return cia.inputs(a, b);
  }
}
