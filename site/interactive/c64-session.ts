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
  readonly scan: number | null;
  readonly stop: string;
}

export function c64Checkpoints(storage: () => StateStorage) {
  return namedCheckpoints<C64Checkpoint>(storage, "dromaios:c64:checkpoint:1",
    state => compressCheckpoint(JSON.stringify(state)), async text => {
      const json = await expandCheckpoint(text, 1_000_000);
      if (json.length > 1_000_000) throw new RangeError("Commodore 64 checkpoint is too large.");
      return JSON.parse(json);
    });
}

const command = c64Text("PRINT 6*7\n");
const returnScan = 4 * (command.length - 1);
export type C64Session = ReturnType<typeof createC64Session>;

export function createC64Session(roms: C64Firmware, saved?: C64Checkpoint) {
  if (saved !== undefined) {
    checkMachineSnapshot(saved, ["board", "keyboard", "scan", "stop"]);
    if (!saved.board || !saved.keyboard || typeof saved.stop !== "string" ||
        saved.scan !== null && (!Number.isInteger(saved.scan) || saved.scan < -1 || saved.scan > returnScan)) {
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
    if (scan === null || bus.readSpace(pc) !== "KERNAL") return;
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
    trace() {
      if (bus.clock !== 6 || !keyboard.settled) throw new Error("Start the trace at power-on.");
      scan = -1;
    },
    cancel() { scan = null; keyboard.release(); },
    step() {
      if (!keyboard.settled) keyboard.beforeStep();
      const record = bus.step();
      if (!keyboard.settled) keyboard.afterStep(record.clocks);
      if (scan !== null && !record.after.pendingInterrupt) guide(record.after.pc);
      return record;
    },
    snapshot(): C64Checkpoint {
      return { board: bus.snapshot(), keyboard: keyboard.snapshot(), scan, stop };
    },
  };
}
