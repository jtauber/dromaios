import type { BbcHardware } from "./runtime.ts";
import { checkUnsigned } from "../../../components/validation.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";

export interface BitmapFrame {
  /** Active picture at 16 MHz, one row per scanline. Red is bit 0. */
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

type SavedField = Omit<BitmapFrame, "pixels"> & { readonly pixels: readonly number[] };
export interface BitmapSnapshot {
  readonly displayed: SavedField | null;
  readonly scanning: SavedField | null;
  readonly pending: number;
  readonly data: number;
}

function save(frame?: BitmapFrame): SavedField | null {
  return frame ? { ...frame, pixels: Array.from(frame.pixels) } : null;
}

function restore(frame: SavedField | null) {
  if (frame === null) return undefined;
  checkMachineSnapshot(frame, ["width", "height", "pixels"]);
  const { width, height, pixels } = frame;
  checkUnsigned("Bitmap width", width, 1024);
  checkUnsigned("Bitmap height", height, 312);
  if (!width || width % 8 || !height || !Array.isArray(pixels) || pixels.length !== width * height) {
    throw new RangeError("Invalid BBC Micro bitmap dimensions.");
  }
  for (const colour of pixels) checkUnsigned("Bitmap colour", colour, 7);
  return { width, height, pixels: Uint8Array.from(pixels) };
}

/** A CPU clock emits eight dots. A 1 MHz character holds the same RAM byte for two clocks. */
export class BbcBitmap {
  readonly #machine: Pick<BbcHardware, "video" | "ram" | "board">;
  #displayed?: BitmapFrame;
  #scanning?: BitmapFrame;
  #spare?: BitmapFrame;
  #pending = 0;
  #data = 0;
  #offset = -1;
  #phase = 0;

  constructor(machine: Pick<BbcHardware, "video" | "ram" | "board">, saved?: BitmapSnapshot) {
    this.#machine = machine;
    if (saved === undefined) return;
    checkMachineSnapshot(saved, ["displayed", "scanning", "pending", "data"]);
    this.#displayed = restore(saved.displayed);
    this.#scanning = restore(saved.scanning);
    checkUnsigned("Fetched byte", saved.data, 255);
    const length = this.#scanning?.pixels.length ?? 0;
    checkUnsigned("Second half offset", saved.pending, length);
    if (saved.pending ? saved.pending % 16 !== 8 || saved.pending + 8 > length : saved.data !== 0) {
      throw new RangeError("Invalid pending bitmap fetch.");
    }
    this.#pending = saved.pending;
    this.#data = saved.data;
  }

  snapshot(): BitmapSnapshot {
    return { displayed: save(this.#displayed), scanning: save(this.#scanning),
      pending: this.#pending, data: this.#pending ? this.#data : 0 };
  }

  frame(): BitmapFrame | undefined {
    const frame = this.#displayed;
    return frame && { ...frame, pixels: frame.pixels.slice() };
  }

  #begin(dots: number) {
    const { crtc } = this.#machine.video.snapshot();
    const width = crtc[1]! * dots, height = crtc[6]! * (crtc[9]! + 1);
    this.#scanning = undefined;
    if (!width || !height || width > 1024 || height > 312) return;
    if (this.#spare?.width === width && this.#spare.height === height) {
      this.#scanning = this.#spare;
      this.#scanning.pixels.fill(0);
      this.#spare = undefined;
    } else this.#scanning = { width, height, pixels: new Uint8Array(width * height) };
  }

  /** Sample the video bus before the CRTC advances to its next character. */
  tick(odd: boolean) {
    const { video, ram, board } = this.#machine;
    this.#offset = -1;
    if (this.#scanning && video.verticalSync()) {
      this.#spare = this.#displayed;
      this.#displayed = this.#scanning;
      this.#scanning = undefined;
    }
    if (this.#pending) {
      this.#offset = this.#pending;
      this.#pending = 0;
      this.#phase = 8;
    } else {
      const dots = video.bitmapFetch(odd);
      if (!dots) return;
      const column = video.bitmapColumn(), y = video.bitmapLine();
      if (!column && !y) this.#begin(dots);
      const frame = this.#scanning;
      if (!frame || y >= frame.height || (column + 1) * dots > frame.width || video.bitmapBlank()) return;
      this.#offset = y * frame.width + column * dots;
      this.#data = ram.read(video.fetchAddress(board.screenSize()));
      this.#phase = 0;
      if (dots === 16) this.#pending = this.#offset + 8;
    }
    this.emit(0);
  }

  /** A ULA write can change the suffix of this clock, using the byte already fetched. */
  emit(first: number) {
    if (this.#offset < 0 || !this.#scanning) return;
    const { video } = this.#machine, { pixels } = this.#scanning;
    const period = video.dotPeriod();
    let data = this.#data;
    for (let dot = 0; dot < this.#phase; dot += period) data = video.shiftPixel(data);
    for (let dot = 0; dot < 8; dot += period) {
      const colour = video.bitmapColour(data);
      for (let i = Math.max(dot, first); i < dot + period; i++) pixels[this.#offset + i] = colour;
      data = video.shiftPixel(data);
    }
  }
}
