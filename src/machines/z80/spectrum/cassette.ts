import { checkUnsigned } from "../../../components/validation.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";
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

function blockLength(bytes: readonly number[], offset: number): number {
  return bytes[offset]! | bytes[offset + 1]! << 8;
}

/** Check the container only. Bad checksums must reach the ROM's loader unchanged. */
function checkTape(bytes: readonly number[], offset: number) {
  checkBytes(bytes, spectrumTapeLimit);
  let count = 0, current: number | undefined;
  for (let at = 0; at < bytes.length;) {
    if (at === offset) current = count;
    if (at + 2 > bytes.length) throw new RangeError("Truncated TAP block length.");
    const length = blockLength(bytes, at);
    if (at + 2 + length > bytes.length) throw new RangeError("Truncated TAP block.");
    if (length < 2) throw new RangeError("Each TAP block needs a flag and checksum.");
    at += 2 + length;
    count++;
  }
  if (offset === bytes.length) current = count;
  if (current === undefined) throw new RangeError("Expected a TAP block boundary.");
  return { count, current };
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

/** Pulse zero is the gap before the block. The first rising edge begins pulse one. */
function playback(ula: Ula, tape: TapeState, hertz: number) {
  const { offset, bytes, pulse } = tape;
  const pilot = ula.pilotPulses(bytes[offset + 2]!);
  if (pulse === 0) return { phase: "gap", clocks: offset ? hertz : hertz / 10 };
  if (pulse <= pilot) return { phase: "pilot", clocks: ula.pilotClocks() };
  if (pulse <= pilot + 2) return { phase: "sync", clocks: ula.syncClocks(pulse === pilot + 2) };
  const data = pulse - (pilot + 3); // Zero-based pulse within the encoded bytes.
  const length = blockLength(bytes, offset);
  // Hold the final edge long enough for the loader to sample it before disconnecting EAR.
  if (data === 16 * length) {
    const last = offset + 2 + length === bytes.length;
    return { phase: "end", clocks: last ? hertz / 1000 : 0 };
  }
  if (data > 16 * length) throw new RangeError("Invalid cassette pulse.");
  const bit = Math.floor(data / 2);
  const byte = bytes[offset + 2 + Math.floor(bit / 8)]!;
  const one = (byte & (0x80 >>> (bit % 8))) !== 0;
  return { phase: "data", clocks: ula.bitClocks(one) };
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
  #blocks = 0;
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
      const { count, current } = checkTape(bytes, offset);
      checkUnsigned("Pulse index", pulse, 0xffffffff);
      if (typeof playing !== "boolean" || name === null && (count || recording !== null)
        || recording !== null && offset !== bytes.length || offset === bytes.length && (playing || pulse)) {
        throw new Error("Invalid cassette position.");
      }
      if (recording !== null) checkRecording(recording, ula);
      const duration = offset === bytes.length ? 1 : playback(ula, saved, this.#hertz).clocks;
      checkUnsigned("Elapsed pulse clocks", elapsed, duration - 1);
      this.#blocks = count;
      this.#current = current;
      this.#tape = copy(saved);
    }
    const pins = ula.snapshot();
    if (pins.playing !== this.#tape.playing || pins.signal !== this.#signal) throw new Error("Cassette and EAR disagree.");
  }

  get #signal() { return this.#tape.playing && !!(this.#tape.pulse & 1); }
  snapshot() { return copy(this.#tape); }

  inspect() {
    const { name, bytes, playing, recording, pulse, elapsed, offset } = this.#tape;
    const phase = recording?.phase ?? (offset < bytes.length ? playback(this.#ula, this.#tape, this.#hertz).phase : "end");
    return { name, length: bytes.length, blocks: this.#blocks, current: this.#current, phase,
      mode: recording ? "record" : playing ? "play" : "stop", pulse: recording?.pilot ?? pulse,
      elapsed: recording?.elapsed ?? elapsed, pending: recording?.block.length ?? 0 };
  }

  insert(name: string, image: Uint8Array) {
    checkName(name);
    if (!image.length || image.length > spectrumTapeLimit) throw new RangeError("Choose a nonempty TAP of at most 1 MiB.");
    const bytes = Array.from(image);
    const { count } = checkTape(bytes, 0);
    this.eject();
    this.#tape = { ...empty(), name, bytes };
    this.#blocks = count;
  }

  blank() { this.eject(); this.#tape.name = "Untitled.tap"; }
  eject() {
    this.stop();
    this.#tape = empty();
    this.#blocks = this.#current = 0;
  }
  rewind() {
    this.stop();
    this.#current = this.#tape.offset = this.#tape.pulse = this.#tape.elapsed = 0;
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
    if (this.#tape.recording || !this.#blocks) throw new Error("Stop after recording a complete block.");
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
        const { phase, clocks: duration } = playback(this.#ula, t, this.#hertz);
        if (t.elapsed < duration) break;
        t.elapsed -= duration;
        if (phase === "end") {
          t.offset += 2 + blockLength(t.bytes, t.offset);
          t.pulse = 0;
          if (++this.#current === this.#blocks) {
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
      t.bytes.push(block.length & 255, block.length >>> 8);
      for (const byte of block) t.bytes.push(byte);
      t.offset = t.bytes.length;
      this.#current = ++this.#blocks;
    }
    this.#tape.recording = listen();
  }
}

function checkName(name: string) {
  if (typeof name !== "string" || !name.trim() || name.length > 255 || /[\x00-\x1f]/.test(name)) {
    throw new TypeError("Invalid tape name.");
  }
}
