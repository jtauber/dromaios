import { createZ80Spectrum48k } from "../../src/machines/generated/z80/spectrum-48k.js";
import type { RomImage } from "../../src/machines/rom-image.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { setSpectrumKeys, spectrumKeyRows, type SpectrumKey } from "../../src/machines/z80/spectrum/keyboard.js";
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
}

const maximumCheckpointBytes = 300_000;

export function spectrumCheckpoints(storage: () => StateStorage) {
  return namedCheckpoints<SpectrumCheckpoint>(storage, "dromaios:spectrum:checkpoint:1",
    state => compressCheckpoint(JSON.stringify(state)), async text => {
      const json = await expandCheckpoint(text, maximumCheckpointBytes);
      if (json.length > maximumCheckpointBytes) throw new Error("Spectrum checkpoint is too large.");
      return JSON.parse(json);
    });
}

/** Restore the board, unfinished keystroke and partial audio sample together. */
export function createSpectrumSession(firmware: RomImage | null, saved?: SpectrumCheckpoint) {
  if (saved !== undefined) {
    const fields = ["machine", "keyboard"];
    if (saved?.speakerHigh !== undefined) fields.push("speakerHigh");
    checkMachineSnapshot(saved, fields);
    if (!firmware) throw new Error("Load the Spectrum ROM before restoring a checkpoint.");
  }
  const machine = createZ80Spectrum48k({ firmware }, saved?.machine);
  if (!saved) machine.reset();
  const speaker = createOneBitSpeaker(machine.clock.hertz!, spectrumSampleRate, machine.clock.ticks,
    machine.ula.speaker(), saved?.speakerHigh);
  const keyboard = createKeyboardTransport<SpectrumKey>(3 * machine.ula.frameClocks(), {
    current: machine.ula.snapshot().keys, rows: spectrumKeyRows,
    apply: keys => setSpectrumKeys(machine, ...keys),
  }, saved?.keyboard);
  return {
    machine, keyboard,
    get ready() { return machine.firmware.loaded; },
    step(onSample?: (sample: number) => void) {
      if (!machine.firmware.loaded) throw new Error("Load the 16 KiB Spectrum ROM first.");
      keyboard.beforeStep();
      // An OUT takes effect at the end of its instruction in this model.
      const held = machine.ula.speaker();
      const record = stepSpectrum(machine);
      speaker.advance(record.clocks, held, onSample);
      keyboard.afterStep(record.clocks);
      return record;
    },
    reset() { keyboard.release(); machine.reset(); },
    snapshot(): SpectrumCheckpoint {
      return { machine: machine.snapshot(), keyboard: keyboard.snapshot(), speakerHigh: speaker.highTime };
    },
  };
}

/** Only the two storage components are visible here. Unpopulated ROM is distinct from a zero byte. */
export function readSpectrumStorage(machine: Spectrum, address: number): number | undefined {
  if (address >= 0x4000) return machine.ram.read(address - 0x4000);
  const byte = machine.firmware.read(address);
  return byte === "bus-error" ? undefined : byte;
}
