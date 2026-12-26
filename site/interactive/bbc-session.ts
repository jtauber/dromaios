import { bbcKeyColumns, connectKeyboard, type BbcKey } from "../../src/machines/6502/bbc-micro/keyboard.js";
import { BbcMicro, type BbcRoms, type BbcSnapshot } from "../../src/machines/6502/bbc-micro/runtime.js";
import type { BbcAudio } from "../../src/machines/6502/bbc-micro/sound.js";
import { tapeLimit } from "../../src/machines/6502/bbc-micro/uef.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";
import { createKeyboardTransport, type KeyboardTransportState } from "./keyboard-transport.js";
import type { StateStorage } from "./named-state-storage.js";

export interface BbcCheckpoint {
  readonly board: BbcSnapshot;
  readonly keyboard: KeyboardTransportState<BbcKey>;
  readonly tapeName: string;
  readonly stop: string;
}

export function bbcCheckpoints(storage: () => StateStorage) {
  // A recorded byte carries two clock timestamps. A mounted image only needs its bytes.
  const maximum = 300_000 + 64 * tapeLimit;
  return namedCheckpoints<BbcCheckpoint>(storage, "dromaios:bbc:checkpoint:1",
    state => compressCheckpoint(JSON.stringify(state)), async text => {
      const json = await expandCheckpoint(text, maximum);
      if (json.length > maximum) throw new RangeError("BBC Micro checkpoint is too large.");
      return JSON.parse(json);
    });
}

const symbols: Record<string, BbcKey> = {
  " ": "SPACE", "\n": "RETURN", "-": "MINUS", "^": "HAT_TILDE", "@": "AT", "[": "LEFT_SQUARE_BRACKET",
  "]": "RIGHT_SQUARE_BRACKET", "_": "UNDERSCORE_POUND", ":": "COLON_STAR", ";": "SEMICOLON_PLUS",
  ",": "COMMA", ".": "PERIOD", "/": "SLASH", "\\": "PIPE_BACKSLASH",
};
const shifted: Record<string, BbcKey> = {
  "!": "K1", '"': "K2", "#": "K3", "$": "K4", "%": "K5", "&": "K6", "'": "K7", "(": "K8", ")": "K9",
  "=": "MINUS", "~": "HAT_TILDE", "{": "LEFT_SQUARE_BRACKET", "}": "RIGHT_SQUARE_BRACKET",
  "£": "UNDERSCORE_POUND", "*": "COLON_STAR", "+": "SEMICOLON_PLUS", "<": "COMMA", ">": "PERIOD",
  "?": "SLASH", "|": "PIPE_BACKSLASH",
};
const direct: Record<string, BbcKey> = {
  Enter: "RETURN", Escape: "ESCAPE", Backspace: "DELETE", Delete: "DELETE", Tab: "TAB", Insert: "COPY",
  ArrowLeft: "LEFT", ArrowRight: "RIGHT", ArrowUp: "UP", ArrowDown: "DOWN",
};

/** Translate characters, not host key positions. Shift + 2 produces a double quote on the BBC. */
export function bbcChord(key: string): BbcKey[] {
  if (Object.hasOwn(direct, key)) return [direct[key]!];
  if (/^F[0-9]$/.test(key)) return [key as BbcKey];
  if (/^[A-Za-z]$/.test(key)) return [key.toUpperCase() as BbcKey];
  if (/^[0-9]$/.test(key)) return [`K${key}` as BbcKey];
  if (Object.hasOwn(symbols, key)) return [symbols[key]!];
  if (Object.hasOwn(shifted, key)) return ["SHIFT", shifted[key]!];
  throw new Error(`The BBC keyboard cannot type ${key}.`);
}

export function bbcText(text: string) {
  return Array.from(text.replace(/\r\n?/g, "\n"), bbcChord);
}

export type BbcSession = ReturnType<typeof createBbcSession>;

export function createBbcSession(roms: BbcRoms, audio: BbcAudio = {}, saved?: BbcCheckpoint) {
  if (saved !== undefined) {
    checkMachineSnapshot(saved, ["board", "keyboard", "tapeName", "stop"]);
    if (typeof saved.tapeName !== "string" || saved.tapeName.length > 1024 || typeof saved.stop !== "string"
      || !saved.board || !saved.keyboard || !!saved.tapeName !== (saved.board.tape.mode !== "empty")) {
      throw new Error("Invalid BBC Micro checkpoint.");
    }
  }
  const bbc = new BbcMicro(roms, saved?.board, audio);
  const { machine, tape } = bbc;
  const keyboard = createKeyboardTransport<BbcKey>(140_000, {
    gapClocks: 120_000, current: machine.board.snapshot().keys, rows: bbcKeyColumns,
    apply(keys) {
      bbcKeyColumns(keys).forEach((value, i) => machine.board.setColumn(i, value));
      connectKeyboard(machine);
    },
  }, saved?.keyboard);
  let name = saved?.tapeName ?? "";
  return {
    bbc, machine, keyboard, tape,
    get tapeName() { return name; },
    mount(filename: string, image: Uint8Array) {
      tape.mount(image);
      name = filename;
    },
    eject() { tape.eject(); name = ""; },
    record() { tape.record(); name = "Recording.uef"; },
    step() {
      if (!keyboard.settled) keyboard.beforeStep();
      const record = bbc.step();
      if (!keyboard.settled) keyboard.afterStep(record.clocks);
      return record;
    },
    snapshot(stop = ""): BbcCheckpoint {
      return { board: bbc.snapshot(), keyboard: keyboard.snapshot(), tapeName: name, stop };
    },
  };
}
