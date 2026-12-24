import { createSm83GameBoy } from "../../src/machines/generated/sm83/game-boy.js";
import { DmgSound } from "../../src/components/devices/generated/dmg-sound.js";
import type { GameBoyImage } from "../../src/machines/sm83/cartridge.js";
import {
  gameBoyButtons, gameBoySampleClocks, setGameBoyButtons, stepGameBoy, type GameBoy, type GameBoyAudio, type GameBoyButton,
} from "../../src/machines/sm83/runtime.js";
import { createGameBoyLink, type LinkShift } from "../../src/machines/sm83/link.js";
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
  link?: {
    inputs: readonly { frame: number; first: GameBoyButton | null; second: GameBoyButton | null }[];
    pause: number;
    end: number;
  };
}
type Sequence = "prepare" | "move";
interface Checkpoint {
  version: 4;
  peer: ReturnType<GameBoy["snapshot"]> | null;
  machine: ReturnType<GameBoy["snapshot"]>;
  sequence: Sequence | null;
}

export function gameBoyCheckpoints(storage: () => StateStorage) {
  // Up to 167 KiB including 128 KiB cartridge RAM and screen shades, at most four JSON characters per byte.
  const maximum = 2 * 720_000; // One or two machines.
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
      if (saved?.version === 3 && saved.machine?.chip) {
        checkMachineSnapshot(saved, ["version", "machine", "sequence"]);
        // Before the link, these fields were absent. Restoring a new
        // checkpoint with missing register state must still fail.
        saved.machine.chip = {
          sb: 0, sc: 0, shifted: 0, half_bit: false, div_reset: false, serial_fall: false, ...saved.machine.chip,
        };
        saved.peer = null;
        saved.version = 4;
      }
      return saved;
    });
}

type MachineState = Checkpoint["machine"];

function consoleFrom(cartridge: GameBoyImage | null, state?: MachineState) {
  if (state && (!cartridge || cartridge.sha256 !== state.cartridge?.sha256)) {
    throw new Error("Load the same cartridge that was used to save this checkpoint.");
  }
  const machine = createSm83GameBoy({ cartridge }, state);
  if (state && state.sound.samples !== machine.clock.ticks % gameBoySampleClocks / 4) {
    throw new Error("Game Boy sound and machine clocks disagree.");
  }
  if (state?.pixels.some(shade => shade > 3)) throw new Error("Invalid Game Boy LCD shade in checkpoint.");
  return machine;
}

// Only scheduled presses have a matching future release on a different host.
function capture(machine: GameBoy, live: boolean): MachineState {
  const state = machine.snapshot();
  return live ? { ...state, chip: { ...state.chip, keys: 0 } } : state;
}

/** Scheduled presses follow the first LCD, even if the second stops its own LCD. */
export function createGameBoySession(cartridge: GameBoyImage | null, guide: GameBoyWalkthrough,
  saved?: Checkpoint, linked = false) {
  if (saved !== undefined) {
    checkMachineSnapshot(saved, ["version", "machine", "peer", "sequence"]);
    if (saved.version !== 4) throw new Error("Unknown Game Boy checkpoint version.");
  }
  const machine = consoleFrom(cartridge, saved?.machine);
  const paired = saved ? saved.peer !== null : linked;
  const peer = paired ? consoleFrom(cartridge, saved?.peer ?? undefined) : undefined;
  let lastShift: LinkShift | undefined;
  const cable = peer && createGameBoyLink(machine, peer, shift => { lastShift = shift; });
  const route = peer ? guide.link : undefined;
  const inputs = route?.inputs.slice().reverse();
  const supported = cartridge?.sha256 === guide.digest && (!peer || !!route);
  const start = route?.pause ?? guide.move.start, end = route?.end ?? guide.move.end;
  let frame = machine.chip.frame(), sequence = saved?.sequence ?? null;
  const live = new Map<string | number, { button: GameBoyButton; player: 1 | 2 }>();

  function scheduled(player: 1 | 2) {
    if (!sequence) return;
    if (inputs) {
      const row = inputs.find(input => input.frame <= frame);
      return player === 1 ? row?.first : row?.second;
    }
    if (sequence === "move") return guide.move.button;
    return guide.prepare.find(p => frame >= p.start && frame < p.end)?.button;
  }
  const preparing = sequence === "prepare" && frame < start;
  const moving = sequence === "move" && frame >= start && frame < end;
  if (sequence !== null && (!supported || !(preparing || moving))) {
    throw new Error("Invalid Game Boy input sequence.");
  }
  function checkKeys(state: MachineState, player: 1 | 2) {
    const key = scheduled(player);
    if (state.chip.keys !== (key ? 1 << gameBoyButtons.indexOf(key) : 0)) {
      throw new Error("Checkpoint buttons do not match the scheduled input.");
    }
  }
  if (saved) {
    checkKeys(saved.machine, 1);
    if (saved.peer) checkKeys(saved.peer, 2);
  }

  function apply() {
    function buttons(player: 1 | 2) {
      const key = scheduled(player);
      return key ? [key] : Array.from(live.values()).filter(item => item.player === player).map(item => item.button);
    }
    setGameBoyButtons(machine, buttons(1));
    if (peer) setGameBoyButtons(peer, buttons(2));
  }
  function release() {
    if (live.size) { live.clear(); apply(); }
  }

  return {
    machine, peer, supported,
    get lastShift() { return lastShift; },
    get frame() { return frame; },
    get sequence() { return sequence; },
    hold(source: string | number, button: GameBoyButton, player: 1 | 2 = 1) {
      if (!sequence && (player === 1 || peer)) { live.set(source, { button, player }); apply(); }
    },
    lift(source: string | number) {
      if (live.delete(source)) apply();
    },
    release,
    schedule(action: Sequence) {
      if (!supported || (action === "prepare" ? machine.clock.ticks !== 0 : frame !== start)) {
        throw new Error("Start from cartridge entry or restore the prepared checkpoint.");
      }
      release();
      sequence = action;
      apply();
    },
    step(onSample?: GameBoyAudio) {
      if (!cartridge) throw new Error("Load a Game Boy cartridge first.");
      const record = cable ? cable.step(onSample) : stepGameBoy(machine, undefined, onSample);
      const next = machine.chip.frame();
      if (next !== frame) {
        frame = next;
        if (sequence) {
          if (frame === (sequence === "prepare" ? start : end)) sequence = null;
          apply();
        }
      }
      return record;
    },
    snapshot(): Checkpoint {
      const held = live.size > 0;
      return { version: 4, machine: capture(machine, held), peer: peer ? capture(peer, held) : null, sequence };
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
