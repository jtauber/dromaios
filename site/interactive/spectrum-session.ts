import { createZ80Spectrum48k } from "../../src/machines/generated/z80/spectrum-48k.js";
import type { RomImage } from "../../src/machines/rom-image.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { SpectrumBorder } from "../../src/machines/z80/spectrum/border.js";
import { SpectrumCassette, spectrumTapeLimit } from "../../src/machines/z80/spectrum/cassette.js";
import type { SpectrumTiming } from "../../src/machines/z80/spectrum/contention.js";
import { setSpectrumKeys, spectrumKeyRows, type SpectrumKey } from "../../src/machines/z80/spectrum/keyboard.js";
import { SpectrumPicture } from "../../src/machines/z80/spectrum/picture.js";
import { stepSpectrum, type Spectrum } from "../../src/machines/z80/spectrum/runtime.js";
import { createKeyboardTransport, type KeyboardTransportState } from "./keyboard-transport.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";
import type { StateStorage } from "./named-state-storage.js";
import { createOneBitSpeaker } from "./speaker-samples.js";

export const spectrumSampleRate = 48_000;

export interface SpectrumCheckpoint {
  readonly machine: ReturnType<Spectrum["snapshot"]>;
  readonly keyboard: KeyboardTransportState<SpectrumKey>;
  readonly speakerHigh?: number;
  readonly picture?: readonly number[];
  readonly border?: readonly number[];
  readonly timing?: SpectrumTiming;
  /** Older checkpoints offered RAM contention alone. */
  readonly ramContention?: boolean;
  readonly cassette?: ReturnType<SpectrumCassette["snapshot"]>;
}

// JSON needs up to four characters per byte, including the unfinished block.
const maximumCheckpointBytes = 350_000 + 4 * (spectrumTapeLimit + 0xffff);

export function spectrumCheckpoints(storage: () => StateStorage) {
  return namedCheckpoints<SpectrumCheckpoint>(storage, "dromaios:spectrum:checkpoint:1",
    state => compressCheckpoint(JSON.stringify(state)), async text => {
      const json = await expandCheckpoint(text, maximumCheckpointBytes);
      if (json.length > maximumCheckpointBytes) throw new Error("Spectrum checkpoint is too large.");
      return JSON.parse(json);
    });
}

/** Restore the board, partial raster, tape pulse, keystroke and audio sample together. */
export function createSpectrumSession(firmware: RomImage | null, saved?: SpectrumCheckpoint) {
  if (saved !== undefined) {
    const fields = ["machine", "keyboard"];
    if (saved?.speakerHigh !== undefined) fields.push("speakerHigh");
    if (saved?.picture !== undefined) fields.push("picture");
    if (saved?.border !== undefined) fields.push("border");
    if (saved?.cassette !== undefined) fields.push("cassette");
    if (saved?.timing !== undefined) {
      if (saved.timing !== "nominal" && saved.timing !== "ram" && saved.timing !== "ram+io") {
        throw new TypeError("Invalid Spectrum timing setting.");
      }
      fields.push("timing");
    } else if (saved?.ramContention !== undefined) {
      if (typeof saved.ramContention !== "boolean") throw new TypeError("Invalid Spectrum RAM contention setting.");
      fields.push("ramContention");
    }
    checkMachineSnapshot(saved, fields);
    if (!firmware) throw new Error("Load the Spectrum ROM before restoring a checkpoint.");
  }
  let state = saved?.machine;
  if (state) {
    // The original board had no joystick interface.
    if (!Object.hasOwn(state, "joystick")) state = { ...state, joystick: { connected: false, contacts: 0 } };
    // Older checkpoints packed both undocumented bits as zero in F and F′.
    const { cpu } = state;
    const banks = [cpu.flags, cpu.alternate.flags];
    if (banks.every(flags => !Object.hasOwn(flags, "x") && !Object.hasOwn(flags, "y"))) {
      state = { ...state, cpu: { ...cpu,
        flags: Object.assign({ x: false, y: false }, cpu.flags),
        alternate: { ...cpu.alternate, flags: Object.assign({ x: false, y: false }, cpu.alternate.flags) },
      } };
    }
  }
  if (state && !Object.hasOwn(state.cpu, "wz")) {
    // Older checkpoints cannot reconstruct the last internal address.
    state = { ...state, cpu: { ...state.cpu, wz: 0 } };
  }
  if (state && saved?.cassette === undefined) {
    // Older checkpoints predate the external EAR input.
    state = { ...state, ula: Object.assign({ playing: false, signal: false }, state.ula) };
  }
  const machine = createZ80Spectrum48k({ firmware }, state);
  if (!saved) machine.reset();
  const picture = new SpectrumPicture(machine, saved?.picture);
  const border = new SpectrumBorder(machine, saved?.border);
  const cassette = new SpectrumCassette(machine, saved?.cassette);
  const speaker = createOneBitSpeaker(machine.clock.hertz!, spectrumSampleRate, machine.clock.ticks,
    machine.ula.speaker(), saved?.speakerHigh);
  const frame = machine.ula.frameClocks();
  let timing = saved?.timing ?? (saved?.ramContention ? "ram" : "nominal");
  // Host key codes and pointer IDs are independent, even when two chords share a switch.
  const sources = new Map<string | number, readonly SpectrumKey[]>();
  let live: SpectrumKey[] = [];
  const keyboard = createKeyboardTransport<SpectrumKey>(3 * frame, {
    // Let the ROM forget the first quote before the second one in LOAD "".
    repeatGapClocks: 4 * frame,
    current: machine.ula.snapshot().keys, rows: spectrumKeyRows,
    apply: keys => setSpectrumKeys(machine, ...keys, ...live),
  }, saved?.keyboard);
  function updateHolds() {
    live = [...new Set([...sources.values()].flat())];
    setSpectrumKeys(machine, ...keyboard.held, ...live);
  }
  const holds = {
    get keys(): readonly SpectrumKey[] { return live; },
    down(source: string | number, keys: readonly SpectrumKey[]) {
      sources.set(source, keys);
      updateHolds();
    },
    up(source: string | number) {
      if (sources.delete(source)) updateHolds();
    },
    clear() {
      if (sources.size) { sources.clear(); updateHolds(); }
    },
  };
  return {
    machine, keyboard, holds, cassette, border, picture,
    get ready() { return machine.firmware.loaded; },
    get timing() { return timing; },
    set timing(value: SpectrumTiming) { timing = value; },
    step(onSample?: (sample: number) => void) {
      if (!machine.firmware.loaded) throw new Error("Load the 16 KiB Spectrum ROM first.");
      keyboard.beforeStep();
      // Audio and tape still sample the output at instruction boundaries.
      const held = machine.ula.speaker();
      const record = stepSpectrum(machine, timing, border, picture);
      cassette.advance(record.clocks);
      speaker.advance(record.clocks, held, onSample);
      keyboard.afterStep(record.clocks);
      return record;
    },
    reset() {
      holds.clear(); keyboard.release();
      machine.joystick.move(false, false, false, false, false);
      machine.reset();
    },
    snapshot(): SpectrumCheckpoint {
      // Only queued taps can finish on another host. Its keyboard has no matching key-up for a live hold.
      const state = machine.snapshot();
      const ula = live.length ? { ...state.ula, keys: spectrumKeyRows(keyboard.held) } : state.ula;
      const joystick = { ...state.joystick, contacts: 0 };
      return { machine: { ...state, ula, joystick }, keyboard: keyboard.snapshot(), speakerHigh: speaker.highTime,
        border: border.snapshot(), picture: picture.snapshot(), cassette: cassette.snapshot(), timing };
    },
  };
}

/** Only the two storage components are visible here. Unpopulated ROM is distinct from a zero byte. */
export function readSpectrumStorage(machine: Spectrum, address: number): number | undefined {
  if (address >= 0x4000) return machine.ram.read(address - 0x4000);
  const byte = machine.firmware.read(address);
  return byte === "bus-error" ? undefined : byte;
}
