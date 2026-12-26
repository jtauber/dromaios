import type { BbcHardware } from "./runtime.ts";

// The row and column are the address on PA6..0, not the order of the keycaps.
const contacts = [
  ["SHIFT", "CTRL"],
  ["Q", "K3", "K4", "K5", "F4", "K8", "F7", "MINUS", "HAT_TILDE", "LEFT"],
  ["F0", "W", "E", "T", "K7", "I", "K9", "K0", "UNDERSCORE_POUND", "DOWN"],
  ["K1", "K2", "D", "R", "K6", "U", "O", "P", "LEFT_SQUARE_BRACKET", "UP"],
  ["CAPSLOCK", "A", "X", "F", "Y", "J", "K", "AT", "COLON_STAR", "RETURN"],
  ["SHIFTLOCK", "S", "C", "G", "H", "N", "L", "SEMICOLON_PLUS", "RIGHT_SQUARE_BRACKET", "DELETE"],
  ["TAB", "Z", "SPACE", "V", "B", "M", "COMMA", "PERIOD", "SLASH", "COPY"],
  ["ESCAPE", "F1", "F2", "F3", "F5", "F6", "F8", "F9", "PIPE_BACKSLASH", "RIGHT"],
] as const;
export type BbcKey = (typeof contacts)[number][number];

function contact(key: BbcKey) {
  for (const [row, keys] of contacts.entries()) {
    const column = keys.findIndex(name => name === key);
    if (column >= 0) return { column, mask: 1 << row };
  }
  throw new RangeError(`Unknown BBC key: ${key}`);
}

export function setKey(machine: BbcHardware, key: BbcKey, pressed: boolean): void {
  const { column, mask } = contact(key);
  const held = machine.board.column(column);
  machine.board.setColumn(column, pressed ? held | mask : held & ~mask);
  connectKeyboard(machine);
}

export function bbcKeyColumns(keys: readonly BbcKey[]) {
  const columns: [...ReturnType<BbcHardware["board"]["snapshot"]>["keys"]] =
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const key of keys) {
    const { column, mask } = contact(key);
    columns[column] = columns[column]! | mask;
  }
  return columns;
}

export function connectKeyboard({ board, system }: BbcHardware): void {
  if (board.autoscan()) {
    system.inputs(0xff, 0xff);
    for (let column = 0; column < 10; column++) {
      if (board.column(column) & 0xfe) {
        system.scanning(true);
        return;
      }
    }
    system.scanning(false);
  } else {
    const pins = system.portA();
    const rows = board.column(pins & 15);
    const pressed = rows & (1 << ((pins >> 4) & 7));
    system.inputs(pressed ? 0xff : 0x7f, 0xff);
    system.keyboard(!!(rows & 0xfe));
  }
}

/** The scanner advances one column per 1 MHz cycle, including six empty columns. */
export function scanKeyboard({ board, system }: BbcHardware, tick: number): void {
  if (!board.autoscan()) return;
  const column = (tick >>> 1) & 15;
  const before = !!(board.column((column - 1) & 15) & 0xfe);
  const after = !!(board.column(column) & 0xfe);
  if (before !== after && after === system.risingKey()) system.keyPulse();
}
