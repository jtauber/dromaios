import { createSm83GameBoy } from "../../src/machines/generated/sm83/game-boy.js";
import { DmgSound } from "../../src/components/devices/generated/dmg-sound.js";
import type { GameBoyImage } from "../../src/machines/sm83/cartridge.js";
import { createGameBoyColor, type GameBoyColor, type GameBoyColorSnapshot } from "../../src/machines/sm83/color.js";
import {
  gameBoyButtons, gameBoySampleClocks, setGameBoyButtons, stepGameBoy, type GameBoy, type GameBoyAudio, type GameBoyButton,
} from "../../src/machines/sm83/runtime.js";
import { createGameBoyLink, type LinkShift } from "../../src/machines/sm83/link.js";
import { createSerialHistory, type SerialByte } from "./game-boy-serial.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";
import type { StateStorage } from "./named-state-storage.js";

interface Press { button: GameBoyButton; start: number; end: number }
export interface GameBoyStop {
  label: string; frame: number; pc: number; kind: "read" | "write"; address: number; value: number; note: string;
}
interface LinkInput { frame: number; first: GameBoyButton | null; second: GameBoyButton | null }
export interface GameBoyWalkthrough {
  digest: string;
  prepare: readonly Press[];
  move: Press;
  stops: readonly GameBoyStop[];
  link?: {
    inputs: readonly LinkInput[];
    pause: number;
    end: number;
  };
  trade?: {
    digest: string;
    party: { ram: number; save: number; size: number; species: number; level: number; trainer: number };
    inputs: readonly LinkInput[];
    stops: readonly { frame: number; label: string; note: string }[];
  };
}
export type GameBoyModel = "dmg" | "cgb";
type Sequence = "prepare" | "move" | "trade";
interface Checkpoint {
  version: 7;
  model: GameBoyModel;
  serial: readonly SerialByte[];
  peer: ReturnType<GameBoy["snapshot"]> | null;
  machine: ReturnType<GameBoy["snapshot"]> | GameBoyColorSnapshot;
  sequence: Sequence | null;
}

export function gameBoyCheckpoints(storage: () => StateStorage) {
  // Two DMGs and a bounded wire trace also cover one Color with two-byte pixels and banked RAM.
  const maximum = 2 * 720_000 + 100_000;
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
      if (saved?.version === 4) {
        checkMachineSnapshot(saved, ["version", "machine", "peer", "sequence"]);
        saved.serial = [];
        saved.version = 5;
      }
      if (saved?.version === 5) {
        // Both machines in a pre-Color link have the original serial clock.
        for (const board of [saved.machine, saved.peer]) {
          if (board?.chip) board.chip.color_serial = false;
        }
        saved.version = 6;
      }
      if (saved?.version === 6) {
        saved.model = "dmg";
        saved.version = 7;
      }
      return saved;
    });
}

type MachineState = Checkpoint["machine"];

function consoleFrom(cartridge: GameBoyImage | null, model: GameBoyModel, state?: MachineState): GameBoy | GameBoyColor {
  if (state && (!cartridge || cartridge.sha256 !== state.cartridge?.sha256)) {
    throw new Error("Load the same cartridge that was used to save this checkpoint.");
  }
  if (state && ("color" in state) !== (model === "cgb")) throw new Error("Checkpoint hardware does not match the model.");
  if (model === "cgb") {
    if (!cartridge) throw new Error("Load a cartridge before selecting Game Boy Color.");
    return createGameBoyColor(cartridge, state && "color" in state ? state : undefined);
  }
  const machine = createSm83GameBoy({ cartridge }, state);
  if (state?.chip.color_serial) throw new Error("A monochrome Game Boy cannot use the Color serial clock.");
  if (state && state.sound.samples !== machine.clock.ticks % gameBoySampleClocks / 4) {
    throw new Error("Game Boy sound and machine clocks disagree.");
  }
  if (state?.pixels.some(shade => shade > 3)) throw new Error("Invalid Game Boy LCD shade in checkpoint.");
  return machine;
}

// Only scheduled presses have a matching future release on a different host.
function capture(machine: GameBoy | GameBoyColor, live: boolean): MachineState {
  const state = machine.snapshot();
  return live ? { ...state, chip: { ...state.chip, keys: 0 } } : state;
}

/** Scheduled presses follow the first LCD, even if the second stops its own LCD. */
export function createGameBoySession(cartridge: GameBoyImage | null, guide: GameBoyWalkthrough,
  saved?: Checkpoint, second?: GameBoyImage, model: GameBoyModel = cartridge?.compatibility === "color-only" ? "cgb" : "dmg") {
  if (saved !== undefined) {
    checkMachineSnapshot(saved, ["version", "model", "machine", "peer", "sequence", "serial"]);
    if (saved.version !== 7) throw new Error("Unknown Game Boy checkpoint version.");
    model = saved.model;
  }
  if (model !== "dmg" && model !== "cgb") throw new Error("Invalid Game Boy model.");
  const machine = consoleFrom(cartridge, model, saved?.machine);
  if (saved && saved.peer !== null && (!saved.peer || typeof saved.peer !== "object")) {
    throw new Error("Invalid Game Boy partner in checkpoint.");
  }
  const partner = saved ? saved.peer && (second ?? cartridge) : second;
  if (partner && (model === "cgb" || partner.compatibility === "color-only")) {
    throw new Error("The link cable requires two original Game Boys. Unlink before loading a Color cartridge.");
  }
  if (saved?.peer && partner?.sha256 !== saved.peer.cartridge?.sha256) {
    throw new Error("Load the player two cartridge used by this checkpoint.");
  }
  const peer = partner ? consoleFrom(partner, "dmg", saved?.peer ?? undefined) : undefined;
  const serial = createSerialHistory(saved ? saved.serial : [], peer ? Math.max(machine.clock.ticks, peer.clock.ticks) : 0);
  let lastShift: LinkShift | undefined;
  const cable = peer && createGameBoyLink(machine, peer, shift => {
    lastShift = shift;
    serial.capture(shift, (shift.driver === 1 ? machine : peer).chip.serialBits());
  });
  const sameGame = peer && cartridge?.sha256 === partner?.sha256;
  const trade = sameGame && cartridge?.sha256 === guide.trade?.digest ? guide.trade : undefined;
  const route = sameGame && cartridge?.sha256 === guide.digest ? guide.link : undefined;
  const inputs = (trade ?? route)?.inputs.slice().reverse();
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
  const nextTradeStop = () => trade?.stops.find(stop => stop.frame > frame);
  const preparing = sequence === "prepare" && frame < start;
  const moving = sequence === "move" && frame >= start && frame < end;
  const trading = sequence === "trade" && nextTradeStop();
  if (sequence !== null && !trading && !(supported && (preparing || moving))) {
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
    model, machine, peer, supported, trade, serial: serial.bytes,
    get nextTradeStop() { return nextTradeStop(); },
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
      if (action === "trade") {
        if (!nextTradeStop() || (machine.clock.ticks !== 0 && !trade?.stops.some(stop => stop.frame === frame))) {
          throw new Error("Start from cartridge entry or a trade stop.");
        }
      } else if (!supported || (action === "prepare" ? machine.clock.ticks !== 0 : frame !== start)) {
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
          const pause = sequence === "trade" ? trade?.stops.some(stop => stop.frame === frame)
            : frame === (sequence === "prepare" ? start : end);
          if (pause) sequence = null;
          apply();
        }
      }
      return record;
    },
    snapshot(): Checkpoint {
      const held = live.size > 0;
      return {
        version: 7, model, serial: serial.bytes.map(row => ({ ...row })), sequence,
        machine: capture(machine, held), peer: peer ? capture(peer, held) : null,
      };
    },
  };
}

export type GameBoySession = ReturnType<typeof createGameBoySession>;

/** Inspect physical storage without imposing CPU lockouts or inventing bytes for empty sockets. */
export function readGameBoyStorage(machine: GameBoy | GameBoyColor, address: number, videoBank?: number): number | undefined {
  if (address < 0x8000 || (address >= 0xa000 && address < 0xc000)) return machine.cartridge.inspect(address);
  const color = "color" in machine ? machine.color : undefined;
  if (address < 0xa000) {
    const bank = color ? videoBank ?? +color.highVideo() : 0;
    return machine.video.read(bank * 0x2000 + address - 0x8000);
  }
  if (address < 0xfe00) {
    const bank = address & 0x1000 ? color?.workBank() ?? 1 : 0;
    return machine.work.read(bank * 0x1000 + (address & 0xfff));
  }
  if (address < 0xfea0) return machine.objects.read(address - 0xfe00);
  if (address < 0xff00) return undefined;
  if (address >= 0xff10 && address < 0xff30) return machine.sound.read(address - 0xff10);
  if (address >= 0xff30 && address < 0xff40) return machine.sound.waveByte(address - 0xff30);
  if (address >= 0xff80 && address !== 0xffff) return machine.high.read(address - 0xff80);
  const device = color && address >= 0xff4d && address <= 0xff70 ? color : machine.chip;
  const byte = device.read(address & 0xff);
  return byte === "bus-error" ? undefined : byte;
}
