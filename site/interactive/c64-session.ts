import { Mos6569 } from "../../src/components/devices/generated/mos-6569.js";
import { Mos6581 } from "../../src/components/devices/generated/mos-6581.js";
import { D64, type D64Snapshot } from "../../src/machines/6502/commodore-1541/disk.js";
import { C64Sound } from "../../src/machines/6510/commodore-64/sound.js";
import { C64Bus, type C64Firmware, type C64Snapshot } from "../../src/machines/6510/commodore-64/bus.js";
import { c64Keys, c64Switches, type C64Key } from "../../src/machines/6510/commodore-64/keyboard.js";
import { romImages as driveImages } from "../../src/machines/generated/6502/commodore-1541.js";
import { romImages } from "../../src/machines/generated/6510/commodore-64.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";
import { observeIec, type IecSnapshot } from "./c64-iec.js";
import { observeC64Load, type C64LoadState, type C64LoadStore } from "./c64-load.js";
import { observeTrack, type TrackSnapshot } from "./c64-track.js";
import { firmwareSockets } from "./firmware-sockets.js";
import { createKeyboardTransport, type KeyboardTransportState } from "./keyboard-transport.js";
import type { StateStorage } from "./named-state-storage.js";

export function c64Firmware(storage: Parameters<typeof firmwareSockets>[0]) {
  const files = firmwareSockets(storage, "c64", "PAL Commodore 64", { ...romImages, drive: driveImages.dos }, ["drive"]);
  return Object.assign(files, {
    async roms(): Promise<C64Firmware> {
      const basic = await files.rom("basic"), kernal = await files.rom("kernal"), characters = await files.rom("characters");
      if (!basic || !kernal || !characters) throw new Error("Load all three ROMs first.");
      const drive = await files.rom("drive");
      return { basic, kernal, characters, ...(drive && { drive }) };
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

const diskCommands = {
  // A self-starting program may never return to BASIC after LOAD.
  bootDisk: ['LOAD"*",8,1', null],
  directory: ['LOAD"$",8', "list"],
  list: ["LIST", "finish"],
  answer: ['LOAD"ANSWER",8', "run"],
  run: ["RUN", "finish"],
  program: ["10 PRINT 6*7", "save"],
  save: ['SAVE"ANSWER",8', "finish"],
} as const;
type DiskStep = keyof typeof diskCommands | "finish";

function diskStep(scan: unknown): scan is DiskStep {
  return typeof scan === "string" && (scan === "finish" || Object.hasOwn(diskCommands, scan));
}

export interface C64Checkpoint {
  readonly board: C64Snapshot;
  readonly aside?: D64Snapshot;
  readonly iec?: IecSnapshot;
  readonly load?: C64LoadState;
  readonly track?: TrackSnapshot;
  readonly relocatedLoad?: true;
  readonly keyboard: KeyboardTransportState<C64Key>;
  readonly scan: number | "boot" | "typing" | DiskStep | null;
  readonly stop: string;
}

export function c64Checkpoints(storage: () => StateStorage) {
  return namedCheckpoints<C64Checkpoint>(storage, "dromaios:c64:checkpoint:1",
    state => compressCheckpoint(JSON.stringify(state)), async text => {
      // Each D64 (mounted or set aside) can add 700 KiB of decimal bytes.
      const limit = 2_500_000;
      const json = await expandCheckpoint(text, limit);
      if (json.length > limit) throw new RangeError("Commodore 64 checkpoint is too large.");
      const state: C64Checkpoint = JSON.parse(json);
      const board = state?.board;
      const video = board?.hardware?.video;
      // Earlier checkpoints only stored the matrix and raster. Their first
      // sprite fetch will start at the next Y match.
      if (video && !Object.hasOwn(video, "dma")) {
        const { dma, display, repeat, slots, offset, pointers, rows, collisions } = new Mos6569().snapshot();
        Object.assign(video, { dma, display, repeat, slots, offset, pointers, rows, collisions });
      }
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

function restoreBus(roms: C64Firmware, board: C64Snapshot) {
  // A standalone checkpoint still describes an empty cable, even if DOS was loaded later.
  const firmware = board.drive ? roms : { ...roms, drive: undefined };
  const video = board.hardware.video;
  if (Object.hasOwn(video, "vcbase") || Object.hasOwn(video, "patterns")) return new C64Bus(firmware, board);

  // The old fixed window stored no border or row history. Replay its
  // stable settings up to the saved beam position, without clocking the CPU.
  const vic = new Mos6569();
  vic.write(0x11, video.enabled ? video.registers[0x11]! : 0);
  vic.write(0x16, video.registers[0x16]!);
  const elapsed = video.line * 63 + video.cycle;
  if (!Number.isInteger(elapsed) || elapsed < 0 || elapsed >= 312 * 63) throw new RangeError("Invalid VIC-II raster.");
  for (let i = 0; i < elapsed; i++) vic.tick();
  const { vcbase, rc, graphics, patterns, csel, vertical_open, main_open } = vic.snapshot();
  const side = [video.rows[0], video.rows[1]] as const;
  const hardware = { ...board.hardware, video: { ...video, vcbase, rc, graphics, patterns, csel, vertical_open, main_open, side } };
  const bus = new C64Bus(firmware, { ...board, hardware });
  // Only legacy saves need to approximate in-flight fetches from current RAM.
  const column = video.cycle - 15;
  for (let i = Math.max(0, column - 3); i < Math.min(column, 40); i++) {
    bus.video.fetchPattern(i, bus.videoRead(bus.video.rowByte(i)));
  }
  return bus;
}

const command = c64Text("PRINT 6*7\n");
const returnScan = 4 * (command.length - 1);
export type C64Session = ReturnType<typeof createC64Session>;

/** A power cycle resets both processors but leaves the physical disks in place. */
export function restartC64(roms: C64Firmware, previous?: C64Session) {
  const next = createC64Session(roms);
  const mounted = previous?.bus.drive?.disk;
  if (mounted) next.bus.drive!.mount(mounted);
  next.disks.aside = previous?.disks.aside;
  return next;
}

export function createC64Session(roms: C64Firmware, saved?: C64Checkpoint) {
  if (saved !== undefined) {
    checkMachineSnapshot(saved, ["board", "keyboard", "scan", "stop", ...(saved.aside === undefined ? [] : ["aside"]),
      ...(saved.iec === undefined ? [] : ["iec"]),
      ...(saved.load === undefined ? [] : ["load"]),
      ...(saved.track === undefined ? [] : ["track"]), ...(saved.relocatedLoad === true ? ["relocatedLoad"] : [])]);
    if (!saved.board || !saved.keyboard || typeof saved.stop !== "string" ||
        saved.scan !== null && saved.scan !== "boot" && saved.scan !== "typing" && !diskStep(saved.scan) &&
        (!Number.isInteger(saved.scan) || saved.scan < -1 || saved.scan > returnScan)) {
      throw new Error("Invalid Commodore 64 checkpoint.");
    }
  }
  if (saved?.board.drive && !roms.drive) throw new Error("Load the 1541 DOS ROM to restore this checkpoint.");
  const bus = saved ? restoreBus(roms, saved.board) : C64Bus.powerOn(roms);
  if (saved?.aside !== undefined && !bus.drive) throw new Error("Cannot set a disk aside without Drive 8.");
  // The spare belongs to the laboratory. Only the disk in the drive sees
  // the head and the write-protect sensor.
  const disks = {
    aside: saved?.aside === undefined ? undefined : D64.restore(saved.aside),
    exchange() {
      const drive = bus.drive;
      if (!drive || (!drive.disk && !disks.aside)) throw new Error("Mount a disk in Drive 8 first.");
      if (drive.writtenBits) throw new Error("Finish the sector write before exchanging disks.");
      const current = drive.disk;
      drive.mount(disks.aside ?? null);
      disks.aside = current ?? undefined;
    },
  };
  if (diskStep(saved?.scan) && !bus.drive?.disk) throw new Error("Missing disk in the saved Drive 8 walkthrough.");
  const iec = observeIec(bus, saved?.iec);
  const load = observeC64Load(bus, iec, saved?.load);
  let store: C64LoadStore | undefined;
  const track = observeTrack(bus.drive, saved?.track);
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
  let relocatedLoad: boolean = saved?.relocatedLoad ?? false;
  let scan = saved?.scan ?? null;
  let stop = saved?.stop ?? "";
  function guide(pc: number) {
    if (diskStep(scan)) {
      if (!keyboard.settled || pc !== 0xe5cd || bus.readSpace(pc) !== "KERNAL") return;
      // LOAD monopolises the keyboard. Wait for the editor to return before the next line.
      if (scan === "finish") scan = null;
      else {
        const [text, next] = diskCommands[scan];
        keyboard.send(c64Text(text + "\n"));
        scan = next;
      }
      return;
    }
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
  function advance(stopDrive?: () => boolean) {
    const typing = scan !== "boot" && !keyboard.settled;
    if (typing && !bus.interrupted) keyboard.beforeStep();
    const record = bus.stepUntilDrive(stopDrive);
    store = record && load?.observe(record);
    if (record) {
      // KERNAL LOAD copies the secondary address to X before replacing
      // $B9 with $60. Only X = 0 relocates the PRG to MEMUSS.
      const { pc, x } = record.before;
      if ((pc === 0xf4c6 || pc === 0xf528 || pc === 0xffba) && record.instruction && bus.readSpace(pc) === "KERNAL") {
        relocatedLoad = pc === 0xf4c6 && x === 0 && bus.ram.read(0xba) === 8;
      }
      if (typing) keyboard.afterStep(record.clocks);
      if (scan !== null && !record.after.pendingInterrupt) guide(record.after.pc);
    }
    return record;
  }
  return {
    bus, keyboard, iec, track, disks, load,
    get loadStore() { return store; },
    get relocatedLoad() { return relocatedLoad; },
    get stop() { return stop; },
    set stop(value: string) { stop = value; },
    get guiding() { return scan !== null; },
    get typingTone() { return scan === "boot" || scan === "typing"; },
    get diskStep() { return diskStep(scan) ? scan : undefined; },
    traceDisk(action: "bootDisk" | "directory" | "answer" | "program") {
      if (!bus.drive?.disk || bus.clock !== 6) throw new Error("Start the trace with a mounted disk at power-on.");
      if (action === "program" && !bus.drive.disk.writable) throw new Error("Make a writable copy before saving.");
      scan = action;
    },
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
    step: () => advance()!,
    stepUntilDrive: advance,
    snapshot(): C64Checkpoint {
      const loaded = load?.snapshot();
      return { board: bus.snapshot(), keyboard: keyboard.snapshot(), scan, stop,
        ...(loaded && { load: loaded }),
        ...(disks.aside && { aside: disks.aside.snapshot() }),
        ...(relocatedLoad && { relocatedLoad: true }), ...(iec && { iec: iec.snapshot() }),
        ...(track && bus.drive?.disk && { track: track.snapshot() }) };
    },
  };
}
