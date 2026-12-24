import { createSm83GameBoy } from "../../src/machines/generated/sm83/game-boy.js";
import { DmgSound } from "../../src/components/devices/generated/dmg-sound.js";
import type { GameBoyImage } from "../../src/machines/sm83/cartridge.js";
import {
  gameBoyButtons, gameBoySampleClocks, setGameBoyButtons, stepGameBoy, type GameBoy, type GameBoyAudio, type GameBoyButton,
} from "../../src/machines/sm83/runtime.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";
import type { StateStorage } from "./named-state-storage.js";

interface Press { button: GameBoyButton; start: number; end: number }
export interface GameBoyStop {
  label: string; frame: number; pc: number; kind: "read" | "write"; address: number; value: number; note: string;
}
export interface GameBoyWalkthrough {
  digest: string;
  prepare: readonly Press[];
  move: Press;
  stops: readonly GameBoyStop[];
}
type Sequence = "prepare" | "move";
interface Checkpoint {
  version: 3;
  machine: ReturnType<GameBoy["snapshot"]>;
  sequence: Sequence | null;
}

export function gameBoyCheckpoints(storage: () => StateStorage) {
  // Up to 167 KiB including 128 KiB cartridge RAM and screen shades, at most four JSON characters per byte.
  const maximum = 720_000;
  return namedCheckpoints<Checkpoint>(storage, "dromaios:game-boy:checkpoint:1",
    state => compressCheckpoint(JSON.stringify(state)), async text => {
      const json = await expandCheckpoint(text, maximum);
      if (json.length > maximum) throw new Error("Game Boy checkpoint is too large.");
      const saved = JSON.parse(json);
      // The first laboratory stored no sound device. Only these unversioned
      // saves start with fresh audio, synchronized to the saved divider.
      if (saved?.version === undefined && saved?.machine && !Object.hasOwn(saved.machine, "sound")) {
        checkMachineSnapshot(saved, ["machine", "sequence"]);
        const { clock, chip } = saved.machine;
        saved.machine.sound = {
          ...new DmgSound().snapshot(), div_high: Boolean(chip.divider & 0x1000),
          samples: clock.ticks % gameBoySampleClocks / 4,
        };
        saved.version = 2;
      }
      if (saved?.version === 2 && saved.machine && typeof saved.machine.cartridge === "string") {
        // Only ROM-only images fitted the old socket.
        saved.machine.cartridge = { sha256: saved.machine.cartridge, controller: null, ram: [] };
        saved.version = 3;
      }
      return saved;
    });
}

/** Scheduled presses follow VBlank, including across pauses, host speed changes and restores. */
export function createGameBoySession(cartridge: GameBoyImage | null, guide: GameBoyWalkthrough, saved?: Checkpoint) {
  if (saved !== undefined) {
    checkMachineSnapshot(saved, ["version", "machine", "sequence"]);
    if (saved.version !== 3) throw new Error("Unknown Game Boy checkpoint version.");
    if (!cartridge || cartridge.sha256 !== saved.machine?.cartridge?.sha256) {
      throw new Error("Load the same cartridge that was used to save this checkpoint.");
    }
  }
  const machine = createSm83GameBoy({ cartridge }, saved?.machine);
  if (saved && saved.machine.sound.samples !== machine.clock.ticks % gameBoySampleClocks / 4) {
    throw new Error("Game Boy sound and machine clocks disagree.");
  }
  if (saved?.machine.pixels.some(shade => shade > 3)) {
    throw new Error("Invalid Game Boy LCD shade in checkpoint.");
  }
  const supported = cartridge?.sha256 === guide.digest;
  const { chip } = machine;
  let frame = chip.frame(), sequence = saved?.sequence ?? null;
  const live = new Map<string | number, GameBoyButton>();

  function scheduled(): GameBoyButton | undefined {
    if (sequence === "move") return guide.move.button;
    if (sequence === "prepare") return guide.prepare.find(p => frame >= p.start && frame < p.end)?.button;
  }
  const preparing = sequence === "prepare" && frame < guide.move.start;
  const moving = sequence === "move" && frame >= guide.move.start && frame < guide.move.end;
  if (sequence !== null && (!supported || !(preparing || moving))) {
    throw new Error("Invalid Game Boy input sequence.");
  }
  const key = scheduled();
  if (saved && saved.machine.chip.keys !== (key ? 1 << gameBoyButtons.indexOf(key) : 0)) {
    throw new Error("Checkpoint buttons do not match the scheduled input.");
  }

  function apply() {
    const key = scheduled();
    setGameBoyButtons(machine, key ? [key] : live.values());
  }
  function release() {
    if (live.size) { live.clear(); apply(); }
  }

  return {
    machine, supported,
    get frame() { return frame; },
    get sequence() { return sequence; },
    hold(source: string | number, button: GameBoyButton) {
      if (!sequence) { live.set(source, button); apply(); }
    },
    lift(source: string | number) {
      if (live.delete(source)) apply();
    },
    release,
    schedule(action: Sequence) {
      if (!supported || (action === "prepare" ? machine.clock.ticks !== 0 : frame !== guide.move.start)) {
        throw new Error("Start from cartridge entry or restore the first piece.");
      }
      release();
      sequence = action;
      apply();
    },
    step(onSample?: GameBoyAudio) {
      if (!cartridge) throw new Error("Load a Game Boy cartridge first.");
      const record = stepGameBoy(machine, undefined, onSample);
      const next = chip.frame();
      if (next !== frame) {
        frame = next;
        if (sequence) {
          if (frame === (sequence === "prepare" ? guide.move.start : guide.move.end)) sequence = null;
          apply();
        }
      }
      return record;
    },
    snapshot(): Checkpoint {
      // Only a scheduled press has a future release on a different host.
      const state = machine.snapshot();
      return { version: 3, machine: live.size ? { ...state, chip: { ...state.chip, keys: 0 } } : state, sequence };
    },
  };
}

export type GameBoySession = ReturnType<typeof createGameBoySession>;

/** Inspect physical storage without imposing CPU lockouts or inventing bytes for empty sockets. */
export function readGameBoyStorage(machine: GameBoy, address: number): number | undefined {
  if (address < 0x8000 || (address >= 0xa000 && address < 0xc000)) return machine.cartridge.inspect(address);
  if (address < 0xa000) return machine.video.read(address - 0x8000);
  if (address < 0xfe00) return machine.work.read(address & 0x1fff);
  if (address < 0xfea0) return machine.objects.read(address - 0xfe00);
  if (address < 0xff00) return undefined;
  if (address >= 0xff10 && address < 0xff30) return machine.sound.read(address - 0xff10);
  if (address >= 0xff30 && address < 0xff40) return machine.sound.waveByte(address - 0xff30);
  if (address >= 0xff80 && address !== 0xffff) return machine.high.read(address - 0xff80);
  const byte = machine.chip.read(address & 0xff);
  return byte === "bus-error" ? undefined : byte;
}
