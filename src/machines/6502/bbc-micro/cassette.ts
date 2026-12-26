import type { BbcSerial } from "../../../components/devices/generated/bbc-serial.ts";
import { checkUnsigned } from "../../../components/validation.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";
import { cellClocks, recordedUef, tapeLimit, uefChunks, type RecordedFrame } from "./uef.ts";

interface Recording {
  mode: "record";
  elapsed: number;
  start: number | null;
  frames: RecordedFrame[];
}

interface Playback {
  mode: "play";
  bytes: number[];
  chunk: number;
  cell: number;
  remaining: number;
}

export type BbcTapeSnapshot = Recording | Playback | { mode: "empty" };

function copy(state: BbcTapeSnapshot): BbcTapeSnapshot {
  if (state.mode === "record") return { ...state, frames: state.frames.map(frame => ({ ...frame })) };
  if (state.mode === "play") return { ...state, bytes: state.bytes.slice() };
  return { mode: "empty" };
}

/** A local recorder connected only to the relay, carrier detector and serial characters. */
export class BbcCassette {
  readonly #serial: BbcSerial;
  #state: BbcTapeSnapshot;
  #chunks: ReturnType<typeof uefChunks> = [];

  constructor(serial: BbcSerial, state: BbcTapeSnapshot = { mode: "empty" }) {
    this.#serial = serial;
    if (state.mode === "record") {
      checkMachineSnapshot(state, ["mode", "elapsed", "start", "frames"]);
      checkUnsigned("Tape time", state.elapsed, Number.MAX_SAFE_INTEGER);
      if (!Array.isArray(state.frames) || state.frames.length > tapeLimit) throw new RangeError("Invalid recording.");
      let previous = 0;
      for (const frame of state.frames) {
        checkMachineSnapshot(frame, ["byte", "start", "end"]);
        checkUnsigned("Cassette byte", frame.byte, 255);
        checkUnsigned("Start clock", frame.start, state.elapsed);
        checkUnsigned("End clock", frame.end, state.elapsed);
        if (frame.start < previous || frame.end <= frame.start) throw new RangeError("Invalid frame times.");
        previous = frame.end;
      }
      if (state.start !== null) {
        checkUnsigned("Transmit clock", state.start, state.elapsed);
        if (state.start < previous || !serial.motor() || !serial.cassette()) throw new RangeError("Invalid pending frame.");
      }
    } else if (state.mode === "play") {
      checkMachineSnapshot(state, ["mode", "bytes", "chunk", "cell", "remaining"]);
      if (!Array.isArray(state.bytes) || state.bytes.length > tapeLimit) throw new RangeError("Invalid cassette.");
      for (const byte of state.bytes) checkUnsigned("Cassette byte", byte, 255);
      this.#chunks = uefChunks(state.bytes);
      checkUnsigned("Tape chunk", state.chunk, this.#chunks.length);
      const chunk = this.#chunks[state.chunk];
      checkUnsigned("Cell", state.cell, chunk ? chunk.cells - 1 : 0);
      checkUnsigned("Clocks to next cell", state.remaining, serial.motor() ? cellClocks : 0);
    } else {
      checkMachineSnapshot(state, ["mode"]);
      if (state.mode !== "empty") throw new RangeError("Invalid cassette mode.");
    }
    this.#state = copy(state);
  }

  snapshot(): BbcTapeSnapshot { return copy(this.#state); }

  /** Read the transport without copying a whole tape on each display refresh. */
  inspect() {
    const tape = this.#state;
    if (tape.mode === "empty") return { mode: tape.mode };
    if (tape.mode === "record") return { mode: tape.mode, frames: tape.frames.length, elapsed: tape.elapsed };
    const chunk = this.#chunks[tape.chunk];
    return { mode: tape.mode, bytes: tape.bytes.length, chunk: tape.chunk, chunks: this.#chunks.length,
      section: chunk?.kind, cell: tape.cell, cells: chunk?.cells };
  }

  eject(): void {
    this.#serial.carrier(false);
    this.#chunks = [];
    this.#state = { mode: "empty" };
  }

  record(): void {
    if (this.#state.mode !== "empty") throw new Error("Eject the current tape before recording.");
    this.#state = { mode: "record", elapsed: 0, start: null, frames: [] };
  }

  exportUef(): Uint8Array {
    const tape = this.#state;
    if (tape.mode === "play") return Uint8Array.from(tape.bytes);
    if (tape.mode === "empty") throw new Error("No cassette.");
    if (this.#serial.motor()) throw new Error("Wait for the cassette motor to stop.");
    return recordedUef(tape.frames, tape.elapsed);
  }

  mount(image: Uint8Array): void {
    if (!(image instanceof Uint8Array) || image.length > tapeLimit) throw new RangeError("Invalid UEF image.");
    const bytes = Array.from(image);
    const chunks = uefChunks(bytes);
    this.eject();
    this.#state = { mode: "play", bytes, chunk: 0, cell: 0, remaining: 0 };
    this.#chunks = chunks;
    if (this.#serial.motor()) this.#nextCell(this.#state);
  }

  /** Called after a write to the serial interface. Only the relay can move the tape. */
  write(port: number, byte: number, wasOn: boolean): void {
    const tape = this.#state;
    if (tape.mode === "record") {
      const reset = port < 8 && !(port & 1) && (byte & 3) === 3;
      if (!this.#serial.motor() || !this.#serial.cassette() || reset) {
        tape.start = null;
      } else if (port < 8 && (port & 1)) tape.start = tape.elapsed;
    }
    if (tape.mode === "play" && wasOn !== this.#serial.motor()) {
      if (wasOn) tape.remaining = 0;
      else this.#nextCell(tape);
    }
  }

  /** Tick before the ACIA retires a transmit frame. */
  tick(): void {
    const tape = this.#state;
    if (tape.mode === "empty" || !this.#serial.motor()) return;
    if (tape.mode === "play") {
      if (tape.remaining && --tape.remaining === 0) this.#nextCell(tape);
    } else {
      tape.elapsed++;
      if (tape.start !== null && this.#serial.completing()) {
        if (tape.frames.length >= tapeLimit) throw new RangeError("Cassette is full.");
        tape.frames.push({ byte: this.#serial.transmitted(), start: tape.start, end: tape.elapsed });
        tape.start = null;
      }
    }
  }

  #nextCell(tape: Playback): void {
    const chunk = this.#chunks[tape.chunk];
    if (!chunk) return;
    tape.remaining = cellClocks;
    if (this.#serial.cassette()) {
      this.#serial.carrier(chunk.kind === "carrier");
      if (chunk.kind === "data" && tape.cell > 0 && tape.cell % 10 === 0) {
        this.#serial.receive(tape.bytes[chunk.offset + tape.cell / 10 - 1]!);
      }
    }
    if (++tape.cell === chunk.cells) {
      tape.chunk++;
      tape.cell = 0;
    }
  }
}
