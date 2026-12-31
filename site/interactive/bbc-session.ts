import { bbcKeyColumns, connectKeyboard, type BbcKey } from "../../src/machines/6502/bbc-micro/keyboard.js";
import { BbcMicro, type BbcRoms, type BbcSnapshot } from "../../src/machines/6502/bbc-micro/runtime.js";
import type { BbcAudio } from "../../src/machines/6502/bbc-micro/sound.js";
import { tapeLimit } from "../../src/machines/6502/bbc-micro/uef.js";
import { BbcDrive } from "../../src/machines/6502/bbc-micro/drive.js";
import { Intel8271 } from "../../src/components/devices/generated/intel-8271.js";
import { dfsCatalogue } from "./bbc-disc.js";
import { createDfsTrace, type DfsTraceState, type DfsTransfer } from "./bbc-disc-trace.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";
import { createKeyboardTransport, type KeyboardTransportState } from "./keyboard-transport.js";
import type { StateStorage } from "./named-state-storage.js";

export interface BbcStroke {
  readonly key: BbcKey;
  readonly down: number;
  readonly up: number;
}

export interface BbcCheckpoint {
  readonly dfs?: DfsTraceState;
  readonly sequence?: readonly BbcStroke[];
  readonly board: BbcSnapshot;
  readonly keyboard: KeyboardTransportState<BbcKey>;
  readonly tapeName: string;
  readonly discName: string;
  readonly stop: string;
}

/** Pre-disc laboratory saves had a parameter counter in the board's I/O latch. */
function upgradeCheckpoint(saved: BbcCheckpoint): BbcCheckpoint {
  // Earlier versions displayed only teletext and kept no raster buffers.
  if (!Object.hasOwn(saved.board, "bitmap")) {
    const bitmap = { displayed: null, scanning: null, pending: 0, data: 0 };
    saved = { ...saved, board: { ...saved.board, bitmap } };
  }
  if (Object.hasOwn(saved, "discName")) {
    // All SSDs in the original drive were protected. No byte could be waiting to be written.
    const { fdc } = saved.board;
    if (!Object.hasOwn(fdc, "writable") && !Object.hasOwn(fdc, "shifter")) {
      return { ...saved, board: { ...saved.board, fdc: { ...fdc, writable: false, shifter: 0 } } };
    }
    return saved;
  }
  checkMachineSnapshot(saved, ["board", "keyboard", "tapeName", "stop"]);
  const { board, ...hardware } = saved.board;
  const { command, parameters, ...io } = board as typeof board & { command: boolean; parameters: number };
  if (command !== false || parameters !== 0 || "fdc" in hardware || "drive" in hardware) {
    throw new Error("Cannot recover an incomplete legacy disc command.");
  }
  const fdc = new Intel8271();
  const drive = new BbcDrive(fdc, 0);
  return { ...saved, discName: "", board: { ...saved.board, board: io, fdc: fdc.snapshot(), drive: drive.snapshot() } };
}

export function bbcCheckpoints(storage: () => StateStorage) {
  // A recorded byte carries two clock timestamps. A mounted image only needs its bytes.
  const maximum = 300_000 + 64 * tapeLimit;
  return namedCheckpoints<BbcCheckpoint>(storage, "dromaios:bbc:checkpoint:1",
    state => compressCheckpoint(JSON.stringify(state)), async text => {
      const json = await expandCheckpoint(text, maximum);
      if (json.length > maximum) throw new RangeError("BBC Micro checkpoint is too large.");
      return upgradeCheckpoint(JSON.parse(json));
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
  F10: "F0", Enter: "RETURN", Escape: "ESCAPE", Backspace: "DELETE", Delete: "DELETE", Tab: "TAB", Insert: "COPY",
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
    checkMachineSnapshot(saved, ["board", "keyboard", "tapeName", "discName", "stop",
      ...(saved.dfs === undefined ? [] : ["dfs"]),
      ...(saved.sequence === undefined ? [] : ["sequence"])]);
    if (typeof saved.tapeName !== "string" || saved.tapeName.length > 1024 || typeof saved.stop !== "string"
      || typeof saved.discName !== "string" || saved.discName.length > 1024 || !saved.board || !saved.keyboard
      || !!saved.discName !== !!saved.board.drive.image.length || !!saved.tapeName !== (saved.board.tape.mode !== "empty")) {
      throw new Error("Invalid BBC Micro checkpoint.");
    }
  }
  const bbc = new BbcMicro(roms, saved?.board, audio);
  const { machine, tape } = bbc;
  const dfs = createDfsTrace(bbc, saved?.dfs);
  let discTransfer: DfsTransfer | undefined;
  const keyboard = createKeyboardTransport<BbcKey>(140_000, {
    // Shift by itself is the power-on boot switch. A shifted character uses normal timing.
    holdClocks: keys => keys.length === 1 && keys[0] === "SHIFT" ? 2_000_000 : 140_000,
    maximumTimedHold: 2_000_000, gapClocks: 120_000, current: machine.board.snapshot().keys, rows: bbcKeyColumns,
    apply(keys) {
      bbcKeyColumns(keys).forEach((value, i) => machine.board.setColumn(i, value));
      connectKeyboard(machine);
    },
  }, saved?.keyboard);
  let name = saved?.tapeName ?? "";
  let discName = saved?.discName ?? "";
  let revision = -1, catalogue: ReturnType<typeof dfsCatalogue>;

  // Guided keys use absolute board clocks. The transport owns the current press,
  // so saving between two letters only needs the strokes still to start.
  function upcoming(strokes: readonly BbcStroke[]) {
    if (!Array.isArray(strokes) || strokes.length > 64) throw new RangeError("Invalid BBC key sequence.");
    let end = 0;
    for (const stroke of strokes) {
      checkMachineSnapshot(stroke, ["key", "down", "up"]);
      const { key, down, up } = stroke;
      bbcKeyColumns([key]);
      if (!Number.isSafeInteger(down) || !Number.isSafeInteger(up) || down < end || up <= down ||
          up - down > 2_000_000 || up <= bbc.ticks) throw new RangeError("Invalid BBC key interval.");
      end = up;
    }
    return strokes.map(stroke => ({ ...stroke }));
  }
  let sequence = upcoming(saved?.sequence ?? []);
  return {
    bbc, machine, keyboard, tape,
    get discTransfer() { return discTransfer; },
    sectorWrites: dfs.writes,
    discBuffer: dfs.buffer,
    get inputReady() { return !sequence.length && keyboard.settled; },
    play(strokes: readonly BbcStroke[]) {
      if (!this.inputReady) throw new Error("Wait for the keyboard to finish.");
      sequence = upcoming(strokes);
    },
    release() { sequence = []; keyboard.release(); },
    get catalogue() {
      if (revision !== bbc.drive.revision) {
        revision = bbc.drive.revision;
        catalogue = dfsCatalogue(bbc.drive.image(0, 512));
      }
      return catalogue;
    },
    get discName() { return discName; },
    insertDisc(filename: string, image: Uint8Array, writable = false) {
      if (!filename || filename.length > 1024) throw new Error("Invalid SSD filename.");
      bbc.drive.mount(image, writable);
      dfs.clear();
      discTransfer = undefined;
      discName = filename;
    },
    ejectDisc() { bbc.drive.eject(); dfs.clear(); discTransfer = undefined; discName = ""; },
    get tapeName() { return name; },
    mount(filename: string, image: Uint8Array) {
      tape.mount(image);
      name = filename;
    },
    eject() { tape.eject(); name = ""; },
    record() { tape.record(); name = "Recording.uef"; },
    step() {
      const stroke = sequence[0];
      if (stroke && bbc.ticks >= stroke.down && keyboard.settled) {
        sequence.shift();
        if (bbc.ticks < stroke.up) keyboard.holdFor([stroke.key], stroke.up - bbc.ticks);
      }
      if (!keyboard.settled) keyboard.beforeStep();
      const record = bbc.step();
      discTransfer = dfs.observe(record);
      if (!keyboard.settled) keyboard.afterStep(record.clocks);
      return record;
    },
    snapshot(stop = ""): BbcCheckpoint {
      const state = bbc.snapshot();
      // A detached host cannot release a physical key. Only timed input travels with the save.
      const board = keyboard.holds.keys.length
        ? { ...state, board: { ...state.board, keys: bbcKeyColumns(keyboard.held) } } : state;
      const trace = dfs.snapshot();
      return { board, keyboard: keyboard.snapshot(), tapeName: name, discName, stop,
        ...(trace && { dfs: trace }),
        ...(sequence.length && { sequence: sequence.map(stroke => ({ ...stroke })) }) };
    },
  };
}
