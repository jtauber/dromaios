import { Mos6581 } from "../../src/components/devices/generated/mos-6581.js";
import { C64Sound } from "../../src/machines/6510/commodore-64/sound.js";
import { C64Bus, type C64Firmware, type C64Snapshot } from "../../src/machines/6510/commodore-64/bus.js";
import { c64Keys, c64Switches, type C64Key } from "../../src/machines/6510/commodore-64/keyboard.js";
import { romImages } from "../../src/machines/generated/6510/commodore-64.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";
import { firmwareSockets } from "./firmware-sockets.js";
import { createKeyboardTransport, type KeyboardTransportState } from "./keyboard-transport.js";
import type { StateStorage } from "./named-state-storage.js";

export function c64Firmware(storage: Parameters<typeof firmwareSockets>[0]) {
  const files = firmwareSockets(storage, "c64", "PAL Commodore 64", romImages);
  return Object.assign(files, {
    async roms(): Promise<C64Firmware> {
      const basic = await files.rom("basic"), kernal = await files.rom("kernal"), characters = await files.rom("characters");
      if (!basic || !kernal || !characters) throw new Error("Load all three ROMs first.");
      return { basic, kernal, characters };
    },
  });
}

const host: Record<string, C64Key> = {
  " ": "Space", "\n": "Return", Enter: "Return", Escape: "RunStop", Backspace: "Delete", Delete: "Delete",
  ArrowRight: "Right", ArrowDown: "Down", Home: "Home", Tab: "Commodore", Control: "Control",
  PageUp: "Restore", "^": "↑", "_": "←",
};
const shifted: Record<string, C64Key> = {
  "!": "1", '"': "2", "#": "3", "$": "4", "%": "5", "&": "6", "'": "7", "(": "8", ")": "9",
  "<": ",", ">": ".", "?": "/", "[": ":", "]": ";", ArrowLeft: "Right", ArrowUp: "Down",
  Insert: "Delete", F2: "F1", F4: "F3", F6: "F5", F8: "F7",
};
const keys = new Set<string>(c64Keys.flat());
export function c64Chord(key: string): C64Key[] {
  if (Object.hasOwn(host, key)) return [host[key]!];
  if (Object.hasOwn(shifted, key)) return ["LeftShift", shifted[key]!];
  const name = key.length === 1 ? key.toUpperCase() : key;
  if (keys.has(name)) return [name as C64Key];
  throw new Error("The C64 keyboard cannot type " + key + ".");
}

export const c64Text = (text: string) => Array.from(text.replace(/\r\n?/g, "\n"), c64Chord);

export interface C64Checkpoint {
  readonly board: C64Snapshot;
  readonly keyboard: KeyboardTransportState<C64Key>;
  readonly scan: number | "boot" | "typing" | null;
  readonly stop: string;
}

export function c64Checkpoints(storage: () => StateStorage) {
  return namedCheckpoints<C64Checkpoint>(storage, "dromaios:c64:checkpoint:1",
    state => compressCheckpoint(JSON.stringify(state)), async text => {
      const json = await expandCheckpoint(text, 1_000_000);
      if (json.length > 1_000_000) throw new RangeError("Commodore 64 checkpoint is too large.");
      const state: C64Checkpoint = JSON.parse(json);
      const board = state?.board;
      // Original laboratory saves had neither a SID nor a filter. Restore a
      // silent chip with the free-running rate counters aligned to phi2.
      if (board?.hardware && !Object.hasOwn(board.hardware, "sound") && !Object.hasOwn(board, "filter")) {
        const sound = new Mos6581();
        for (let n = board.hardware.clock?.ticks % 9; n > 0; n--) sound.tick();
        return { ...state, board: { ...board, filter: new C64Sound().snapshot(),
          hardware: { ...board.hardware, sound: sound.snapshot() } } };
      }
      return state;
    });
}

const command = c64Text("PRINT 6*7\n");
const returnScan = 4 * (command.length - 1);
export type C64Session = ReturnType<typeof createC64Session>;

export function createC64Session(roms: C64Firmware, saved?: C64Checkpoint) {
  if (saved !== undefined) {
    checkMachineSnapshot(saved, ["board", "keyboard", "scan", "stop"]);
    if (!saved.board || !saved.keyboard || typeof saved.stop !== "string" ||
        saved.scan !== null && saved.scan !== "boot" && saved.scan !== "typing" &&
        (!Number.isInteger(saved.scan) || saved.scan < -1 || saved.scan > returnScan)) {
      throw new Error("Invalid Commodore 64 checkpoint.");
    }
  }
  const bus = saved ? new C64Bus(roms, saved.board) : C64Bus.powerOn(roms);
  const contacts = saved?.board.hardware.board;
  const keyboard = createKeyboardTransport<C64Key>(40_000, {
    current: contacts ? [...contacts.keys, +contacts.restore] : c64Switches([]),
    rows: c64Switches,
    apply(keys) {
      bus.releaseKeys();
      for (const key of keys) bus.setKey(key, true);
    },
  }, saved?.keyboard);

  // The guided run uses VICE's scan-relative switch timings. A press begins at
  // the first keyboard wait, stays down for two IRQ entries and rests for two.
  // The scan number and the actual switch closures both survive a checkpoint.
  let scan = saved?.scan ?? null;
  let stop = saved?.stop ?? "";
  function guide(pc: number) {
    if (scan === "typing") {
      if (keyboard.settled) scan = null;
      return;
    }
    if (scan === null || bus.readSpace(pc) !== "KERNAL") return;
    if (scan === "boot") {
      if (pc === 0xe5cd) scan = "typing";
      return;
    }
    if (scan === -1) {
      if (pc !== 0xe5cd) return;
      scan = 0;
    } else if (scan === returnScan) {
      if (pc === 0xea20 && bus.ram.read(0x519) === 0x34) {
        keyboard.release();
        scan = null;
      }
      return;
    } else {
      if (pc !== 0xea31) return;
      scan++;
    }
    if (scan % 4 === 0) keyboard.send([command[scan / 4]!]);
    if (scan % 4 === 2) keyboard.release();
  }
  return {
    bus, keyboard,
    get stop() { return stop; },
    set stop(value: string) { stop = value; },
    get guiding() { return scan !== null; },
    get typingTone() { return typeof scan === "string"; },
    trace(text?: string) {
      if (bus.clock !== 6 || !keyboard.settled) throw new Error("Start the trace at power-on.");
      if (text) {
        // Queue the chapter's BASIC lines now but hold them until the editor
        // is ready. Restoring even during boot needs no outside script.
        keyboard.send(c64Text(text + "\n"));
        scan = "boot";
      } else scan = -1;
    },
    cancel() { scan = null; keyboard.release(); },
    step() {
      const typing = scan !== "boot" && !keyboard.settled;
      if (typing) keyboard.beforeStep();
      const record = bus.step();
      if (typing) keyboard.afterStep(record.clocks);
      if (scan !== null && !record.after.pendingInterrupt) guide(record.after.pc);
      return record;
    },
    snapshot(): C64Checkpoint {
      return { board: bus.snapshot(), keyboard: keyboard.snapshot(), scan, stop };
    },
  };
}
