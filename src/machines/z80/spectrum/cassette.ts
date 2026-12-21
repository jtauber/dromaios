import { checkUnsigned } from "../../../components/validation.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";
import { playback, tapBlock, tapeBlocks, type TapeBlock } from "./tape.ts";
import type { Spectrum } from "./runtime.ts";

export const spectrumTapeLimit = 1024 * 1024;
type Ula = Spectrum["ula"];

interface Recording {
  phase: "pilot" | "sync" | "data";
  pilot: number;
  elapsed: number;
  first: boolean | null;
  bits: number;
  byte: number;
  block: number[];
}

function listen(): Recording {
  return { phase: "pilot", pilot: 0, elapsed: 0, first: null, bits: 0, byte: 0, block: [] };
}

interface TapeState {
  name: string | null;
  bytes: number[];
  offset: number;
  pulse: number;
  elapsed: number;
  playing: boolean;
  recording: Recording | null;
}

function empty(): TapeState {
  return { name: null, bytes: [], offset: 0, pulse: 0, elapsed: 0, playing: false, recording: null };
}

function copy(t: TapeState): TapeState {
  const { bytes, recording } = t;
  return { ...t, bytes: bytes.slice(), recording: recording && { ...recording, block: recording.block.slice() } };
}

function checkBytes(bytes: readonly number[], limit: number) {
  if (!Array.isArray(bytes) || bytes.length > limit) throw new RangeError("Invalid cassette length.");
  for (const byte of bytes) checkUnsigned("Tape byte", byte, 255);
}

// The ROM varies the loop length by a few clocks at byte boundaries.
const tolerance = 32;
const matches = (duration: number, expected: number) => Math.abs(duration - expected) <= tolerance;
// Require a sustained pilot, allowing Record to start partway through the tone.
const minimumPilot = 256;

/** Consume one MIC interval. Only a complete, paired group of eight bits adds a byte. */
function decode(ula: Ula, r: Recording, clocks: number): boolean {
  if (r.phase === "pilot") {
    if (matches(clocks, ula.pilotClocks())) {
      r.pilot = Math.min(r.pilot + 1, ula.pilotPulses(0));
      return true;
    }
    if (r.pilot < minimumPilot || !matches(clocks, ula.syncClocks(false))) return false;
    r.phase = "sync";
    return true;
  }
  if (r.phase === "sync") {
    if (!matches(clocks, ula.syncClocks(true))) return false;
    r.phase = "data";
    return true;
  }
  const one = matches(clocks, ula.bitClocks(true));
  if (!one && !matches(clocks, ula.bitClocks(false))) return false;
  if (r.first === null) {
    r.first = one;
    return true;
  }
  if (r.first !== one) return false;
  r.first = null;
  r.byte = (r.byte << 1) | Number(one);
  if (++r.bits === 8) {
    if (r.block.length === 0xffff) throw new RangeError("Recording exceeds the TAP block size.");
    r.block.push(r.byte);
    r.bits = r.byte = 0;
  }
  return true;
}

function checkRecording(r: Recording, ula: Ula) {
  checkMachineSnapshot(r, Object.keys(listen()));
  checkBytes(r.block, 0xffff);
  checkUnsigned("Pilot pulses", r.pilot, ula.pilotPulses(0));
  checkUnsigned("MIC pulse", r.elapsed, ula.pilotClocks() + tolerance + 1);
  checkUnsigned("Recorded bits", r.bits, 7);
  checkUnsigned("Partial byte", r.byte, (1 << r.bits) - 1);
  if (!["pilot", "sync", "data"].includes(r.phase) || r.first !== null && typeof r.first !== "boolean"
    || r.phase !== "pilot" && r.pilot < minimumPilot
    || r.phase !== "data" && (r.bits || r.block.length || r.first !== null)) throw new Error("Invalid MIC recording.");
}

/** An external, hand-operated recorder. No access to the CPU, RAM or host audio. */
export class SpectrumCassette {
  readonly #ula: Ula;
  readonly #hertz: number;
  #tape = empty();
  #blocks: TapeBlock[] = [];
  #format: "TAP" | "TZX" = "TAP";
  #current = 0;
  #mic: boolean;

  constructor({ ula, clock }: Pick<Spectrum, "ula" | "clock">, saved?: TapeState) {
    this.#ula = ula;
    this.#mic = ula.mic();
    this.#hertz = clock.hertz!;
    if (saved !== undefined) {
      checkMachineSnapshot(saved, Object.keys(empty()));
      const { name, bytes, playing, recording, offset, pulse, elapsed } = saved;
      if (name !== null) checkName(name);
      checkUnsigned("Cassette offset", offset, spectrumTapeLimit);
      checkBytes(bytes, spectrumTapeLimit);
      const { format, blocks } = tapeBlocks(ula, bytes, this.#hertz);
      const current = offset === bytes.length ? blocks.length : blocks.findIndex(b => b.offset === offset);
      if (current < 0) throw new RangeError("Expected a tape block boundary.");
      checkUnsigned("Pulse index", pulse, 0xffffffff);
      if (typeof playing !== "boolean" || name === null && (blocks.length || recording !== null)
        || recording !== null && (offset !== bytes.length || format === "TZX") || offset === bytes.length && (playing || pulse)) {
        throw new Error("Invalid cassette position.");
      }
      if (recording !== null) checkRecording(recording, ula);
      const duration = offset === bytes.length ? 1 : playback(blocks[current]!, saved, this.#hertz / 1000).clocks;
      checkUnsigned("Elapsed pulse clocks", elapsed, duration - 1);
      this.#format = format;
      this.#blocks = blocks;
      this.#current = current;
      this.#tape = copy(saved);
    }
    const pins = ula.snapshot();
    if (pins.playing !== this.#tape.playing || pins.signal !== this.#signal) throw new Error("Cassette and EAR disagree.");
  }

  get #interval() { return playback(this.#blocks[this.#current]!, this.#tape, this.#hertz / 1000); }
  get #signal() { return this.#tape.playing && this.#interval.high; }
  snapshot() { return copy(this.#tape); }

  inspect() {
    const { name, bytes, playing, recording, pulse, elapsed, offset } = this.#tape;
    const phase = recording?.phase ?? (offset < bytes.length ? this.#interval.phase : "end");
    const first = this.#blocks[0];
    const program = first && first.bits === 19 * 8 && bytes[first.data] === 0 && bytes[first.data + 1] === 0
      ? String.fromCharCode(...bytes.slice(first.data + 2, first.data + 12)).trimEnd() : undefined;
    return { name, program, length: bytes.length, format: this.#format, blocks: this.#blocks.length, current: this.#current, phase,
      mode: recording ? "record" : playing ? "play" : "stop", pulse: recording?.pilot ?? pulse,
      elapsed: recording?.elapsed ?? elapsed, pending: recording?.block.length ?? 0 };
  }

  insert(name: string, image: Uint8Array) {
    checkName(name);
    if (!image.length || image.length > spectrumTapeLimit) throw new RangeError("Choose a nonempty TAP or TZX of at most 1 MiB.");
    const bytes = Array.from(image);
    const { format, blocks } = tapeBlocks(this.#ula, bytes, this.#hertz);
    if (format === "TAP" && /\.tzx$/i.test(name)) throw new RangeError("Invalid TZX signature.");
    this.eject();
    this.#tape = { ...empty(), name, bytes };
    this.#format = format;
    this.#blocks = blocks;
    this.#position(0);
  }

  blank() { this.eject(); this.#tape.name = "Untitled.tap"; }
  eject() {
    this.stop();
    this.#tape = empty();
    this.#format = "TAP";
    this.#blocks = [];
    this.#current = 0;
  }

  #position(index: number) {
    this.#current = index;
    const block = this.#blocks[index];
    this.#tape.offset = block?.offset ?? this.#tape.bytes.length;
    this.#tape.pulse = block && !block.gap ? 1 : 0;
  }

  rewind() {
    this.stop();
    this.#position(0);
    this.#tape.elapsed = 0;
  }
  play() {
    const t = this.#tape;
    if (t.recording || t.offset === t.bytes.length) throw new Error("Rewind a recorded tape before playing.");
    t.playing = true;
    this.#ula.setTape(true, this.#signal);
  }
  record() {
    const t = this.#tape;
    if (!t.name || t.bytes.length || t.recording) throw new Error("Choose a new blank tape before recording.");
    this.#mic = this.#ula.mic();
    t.recording = listen();
  }
  stop() {
    this.#tape.playing = false;
    this.#tape.recording = null;
    this.#ula.setTape(false, false);
  }
  exportTap() {
    if (this.#format === "TZX") throw new Error("A TAP cannot preserve TZX timing.");
    return this.exportImage();
  }
  exportImage() {
    if (this.#tape.recording || !this.#blocks.length) throw new Error("Stop after recording a complete block.");
    return Uint8Array.from(this.#tape.bytes);
  }

  /** Advance at an instruction boundary, carrying excess clocks into the next pulse. */
  advance(clocks: number) {
    checkUnsigned("Cassette clocks", clocks, 0xffffffff);
    if (!clocks) return;
    const t = this.#tape;
    if (t.recording) this.#record(t.recording, clocks);
    else if (t.playing) {
      t.elapsed += clocks;
      while (t.playing) {
        const { clocks: duration, last } = this.#interval;
        if (t.elapsed < duration) break;
        t.elapsed -= duration;
        if (last) {
          this.#position(this.#current + 1);
          if (this.#current === this.#blocks.length) {
            t.elapsed = 0;
            this.stop();
            return;
          }
        } else t.pulse++;
        this.#ula.setTape(true, this.#signal);
      }
    }
  }

  #record(r: Recording, clocks: number) {
    const mic = this.#ula.mic();
    const silence = this.#ula.pilotClocks() + tolerance + 1;
    const duration = Math.min(r.elapsed + clocks, silence);
    if (mic === this.#mic) {
      r.elapsed = duration;
      if (duration < silence || !r.pilot) return;
    } else {
      this.#mic = mic;
      r.elapsed = 0;
      if (decode(this.#ula, r, duration)) return;
    }
    // A gap or the ROM's final short tail ends a block. Discard incomplete pairs and bytes.
    const { block } = r;
    if (block.length >= 2 && !r.bits && r.first === null) {
      const t = this.#tape;
      if (t.bytes.length + block.length + 2 > spectrumTapeLimit) throw new RangeError("Tape exceeds 1 MiB.");
      // An earlier block now leads into the next TAP gap instead of ending the tape.
      const previous = this.#blocks.at(-1);
      if (previous) previous.pause = 0;
      t.bytes.push(block.length & 255, block.length >>> 8);
      for (const byte of block) t.bytes.push(byte);
      this.#blocks.push(tapBlock(this.#ula, t.bytes, t.offset, this.#hertz));
      this.#position(this.#blocks.length);
    }
    this.#tape.recording = listen();
  }
}

function checkName(name: string) {
  if (typeof name !== "string" || !name.trim() || name.length > 255 || /[\x00-\x1f]/.test(name)) {
    throw new TypeError("Invalid tape name.");
  }
}
