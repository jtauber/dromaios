import { checkUnsigned } from "../validation.ts";
import { IbmEgaRaster } from "./generated/ibm-ega-raster.ts";

const planeSize = 0x10000;
const raster = new IbmEgaRaster();
// Colour Plane Enable bits 5:4 select the output wires sampled by Input Status 1.
const diagnosticPins = [[0, 2], [1, 3], [4, 5], [6, 6]] as const;

/** Decode once on register writes. Every period uses the same integer units as the beam position. */
function rasterTiming(misc: number, clocking: number, crt: Uint8Array) {
  const tick = raster.tickAdvance(misc), dot = raster.dotPeriod(clocking);
  const scan = dot * raster.lineDots(crt[0]!, clocking);
  const count = scan * raster.scansPerCount(crt[0x17]!);
  const frame = count * raster.frameCounts(crt[6]!, crt[7]!);
  const start = raster.retraceStart(crt[0x10]!, crt[7]!);
  const width = raster.retraceWidth(crt[0x10]!, crt[0x11]!);
  return { tick, dot, scan, count, frame, start, width };
}

export interface EgaPaletteWrite {
  readonly port: number;
  readonly value: number;
  readonly paletteIndex: number;
  readonly before: number;
  readonly after: number;
}

/** One bus byte written through the CPU aperture to a byte in each enabled plane. */
export interface EgaMemoryWrite {
  readonly address: number; // Relative to the start of the aperture.
  readonly offset: number;  // The decoded byte address within each plane.
  readonly value: number;
  readonly writeMode: number;
  readonly enabledPlanes: number;
  readonly bitMask: number;
  readonly before: readonly number[];
  readonly after: readonly number[];
}

export interface EgaPlaneByte {
  readonly plane: number;
  readonly offset: number;
}

export interface IbmEgaSnapshot {
  readonly misc: number;
  readonly seqIndex: number;
  readonly gcIndex: number;
  readonly crtIndex: number;
  readonly attrIndex: number;
  readonly attrData: boolean;
  /** Whole XT ticks into the frame and the residual phase below one tick. */
  readonly phase: number;
  readonly subTick?: number;
  readonly field: number;
  readonly seq: readonly number[];
  readonly gc: readonly number[];
  readonly crt: readonly number[];
  readonly attr: readonly number[];
  readonly latch: readonly number[];
  readonly planes: readonly number[];
}

/** A 256 KiB EGA. Indexed registers and the CPU aperture are separate ISA address spaces. */
export class IbmEga {
  readonly size = 0x20000;
  readonly #seq = new Uint8Array(5);
  readonly #gc = new Uint8Array(9);
  readonly #crt = new Uint8Array(25);
  readonly #attr = new Uint8Array(20);
  readonly #paletteObservers = new Set<(write: EgaPaletteWrite) => void>();
  readonly #planeObservers = new Map<number, Set<(write: EgaMemoryWrite) => void>>();
  readonly #latch = new Uint8Array(4);
  readonly #planes = new Uint8Array(4 * planeSize);
  #misc = 0;
  #seqIndex = 0;
  #gcIndex = 0;
  #crtIndex = 0;
  #attrIndex = 0;
  #attrData = false;
  #phase = 0;
  #field = 0;
  #timing = rasterTiming(this.#misc, this.#seq[1]!, this.#crt);

  constructor(state?: IbmEgaSnapshot) {
    if (state === undefined) return;
    for (const [name, array] of [["seq", this.#seq], ["gc", this.#gc], ["crt", this.#crt],
      ["attr", this.#attr], ["latch", this.#latch], ["planes", this.#planes]] as const) {
      const bytes = state[name];
      if (!Array.isArray(bytes) || bytes.length !== array.length) throw new RangeError(`Invalid EGA ${name} length.`);
      for (const byte of bytes) checkUnsigned("EGA byte", byte, 255);
      array.set(bytes);
    }
    checkUnsigned("EGA miscellaneous output", state.misc, 255);
    checkUnsigned("EGA sequencer index", state.seqIndex, 7);
    checkUnsigned("EGA graphics index", state.gcIndex, 15);
    checkUnsigned("EGA CRTC index", state.crtIndex, 31);
    checkUnsigned("EGA attribute index", state.attrIndex, 63);
    if (typeof state.attrData !== "boolean") throw new TypeError("Invalid EGA attribute flip-flop.");
    this.#misc = state.misc; this.#seqIndex = state.seqIndex; this.#gcIndex = state.gcIndex;
    this.#crtIndex = state.crtIndex; this.#attrIndex = state.attrIndex; this.#attrData = state.attrData;
    this.#setTiming();
    const { tick, scan, count, frame } = this.#timing;
    if (state.subTick === undefined) {
      // Older checkpoints rounded each scan and advanced the vertical counter on every scan.
      const rounded = Math.round(scan / tick);
      checkUnsigned("EGA raster phase", state.phase, rounded * (frame / count) - 1);
      const line = Math.floor(state.phase / rounded);
      this.#phase = line * count + Math.floor((state.phase % rounded) * scan / rounded);
    } else {
      checkUnsigned("EGA raster phase", state.phase, Math.floor((frame - 1) / tick));
      checkUnsigned("EGA sub-tick phase", state.subTick, tick - 1);
      this.#phase = state.phase * tick + state.subTick;
      checkUnsigned("EGA raster phase", this.#phase, frame - 1);
    }
    checkUnsigned("EGA field", state.field, 63);
    this.#field = state.field;
  }

  reset(): void {
    this.#misc = this.#seqIndex = this.#gcIndex = this.#crtIndex = this.#attrIndex = this.#phase = 0;
    this.#attrData = false; this.#field = 0;
    for (const registers of [this.#seq, this.#gc, this.#crt, this.#attr, this.#latch]) registers.fill(0);
    this.#setTiming();
  }

  snapshot(): IbmEgaSnapshot {
    return { misc: this.#misc, seqIndex: this.#seqIndex, gcIndex: this.#gcIndex, crtIndex: this.#crtIndex,
      attrIndex: this.#attrIndex, attrData: this.#attrData, field: this.#field, seq: Array.from(this.#seq),
      phase: Math.floor(this.#phase / this.#timing.tick), subTick: this.#phase % this.#timing.tick,
      gc: Array.from(this.#gc), crt: Array.from(this.#crt), attr: Array.from(this.#attr),
      latch: Array.from(this.#latch), planes: Array.from(this.#planes) };
  }

  #setTiming(): void {
    this.#timing = rasterTiming(this.#misc, this.#seq[1]!, this.#crt);
    this.#phase %= this.#timing.frame;
  }

  advanceOscillatorTicks(ticks: number): void {
    checkUnsigned("EGA oscillator ticks", ticks, 0xffff_ffff);
    const { tick, frame } = this.#timing;
    this.#phase += ticks * tick;
    if (this.#phase >= frame) {
      this.#field = (this.#field + Math.floor(this.#phase / frame)) & 63;
      this.#phase %= frame;
    }
  }

  /** Observe the raster without resetting the attribute controller's flip-flop. */
  beam() {
    const { dot, scan, count, start, width } = this.#timing;
    const x = Math.floor((this.#phase % scan) / dot), y = Math.floor(this.#phase / count);
    return { x, y, retrace: raster.inRetrace(y, start, width), active: x < this.displayWidth && y < this.displayLines };
  }

  get #crtPort(): number { return this.#misc & 1 ? 0x3d4 : 0x3b4; }
  readPort(port: number): number {
    if (port === 0x3c2) {
      // On the switch block OFF is open (one). Clock Select multiplexes SW1 through SW4.
      const sense = (0b1001 >> ((this.#misc >> 2) & 3)) & 1;
      return (sense << 4) | raster.statusZero(this.beam().retrace);
    }
    if (port === this.#crtPort + 6) {
      this.#attrData = false;
      const { x, y, active, retrace } = this.beam();
      const colour = active ? this.pixel(x, y) : 0;
      const [low, high] = diagnosticPins[(this.#attr[0x12]! >> 4) & 3]!;
      return raster.statusOne(retrace, active)
        | (((colour >> low) & 1) << 4) | (((colour >> high) & 1) << 5);
    }
    if (port === this.#crtPort + 1 && [0x0c, 0x0d, 0x0e, 0x0f].includes(this.#crtIndex)) return this.#crt[this.#crtIndex]!;
    return 0xff;
  }

  writePort(port: number, value: number): void {
    checkUnsigned("EGA port byte", value, 255);
    if (port === this.#crtPort) this.#crtIndex = value & 31;
    else if (port === this.#crtPort + 1) { this.#crt[this.#crtIndex] = value; this.#setTiming(); }
    else switch (port) {
      // The IBM ROM also writes index/data as a pair at 3C0/3C1. Both strobe the flip-flop.
      case 0x3c0: case 0x3c1:
        if (this.#attrData) {
          const index = this.#attrIndex & 31, before = this.#attr[index];
          this.#attr[index] = value;
          if (index < 16 && this.#paletteObservers.size) {
            const write = { port, value, paletteIndex: index, before: before! & 63, after: value & 63 };
            for (const observe of this.#paletteObservers) observe(write);
          }
        } else this.#attrIndex = value & 63;
        this.#attrData = !this.#attrData;
        break;
      case 0x3c2: this.#misc = value; this.#setTiming(); break;
      case 0x3c4: this.#seqIndex = value & 7; break;
      case 0x3c5: this.#seq[this.#seqIndex] = value; this.#setTiming(); break;
      case 0x3ce: this.#gcIndex = value & 15; break;
      case 0x3cf: this.#gc[this.#gcIndex] = value; break;
    }
  }

  /** Decode A0000–BFFFF against the graphics controller's memory-map select. */
  #offset(address: number): number {
    checkUnsigned("EGA aperture address", address, this.size - 1);
    if (!(this.#misc & 2)) return -1;
    switch ((this.#gc[6]! >> 2) & 3) {
      case 0: return address;
      case 1: return address < 0x10000 ? address : -1;
      case 2: return address >= 0x10000 && address < 0x18000 ? address - 0x10000 : -1;
      default: return address >= 0x18000 ? address - 0x18000 : -1;
    }
  }

  #readIndex(address: number): number {
    const offset = this.#offset(address);
    if (offset < 0) return -1;
    const paired = Boolean(this.#gc[5]! & 0x10);
    const cell = (paired ? offset >>> 1 : offset) & 0xffff;
    const plane = paired ? (this.#gc[4]! & 2) | (offset & 1) : this.#gc[4]! & 3;
    return plane * planeSize + cell;
  }

  /** Identify the single plane supplying a mode-0 CPU read, without loading the latches. */
  readPlaneAddress(address: number): EgaPlaneByte | undefined {
    const index = this.#readIndex(address);
    if (index >= 0 && !(this.#gc[5]! & 8)) return { plane: index >>> 16, offset: index & 0xffff };
  }

  #read(address: number, loadLatch: boolean): number {
    const index = this.#readIndex(address);
    if (index < 0) return 0xff;
    const cell = index & 0xffff;
    let match = 0xff;
    for (let p = 0; p < 4; p++) {
      const byte = this.#planes[p * planeSize + cell]!;
      if (loadLatch) this.#latch[p] = byte;
      if (this.#gc[7]! & (1 << p)) match &= this.#gc[2]! & (1 << p) ? byte : ~byte;
    }
    return this.#gc[5]! & 8 ? match : this.#planes[index]!;
  }

  read(address: number): number { return this.#read(address, true); }
  peek(address: number): number { return this.#read(address, false); }

  /** Read one physical display-memory plane independently of the CPU aperture and its read latches. */
  planeByte(plane: number, offset: number): number {
    checkUnsigned("EGA plane", plane, 3);
    checkUnsigned("EGA plane offset", offset, planeSize - 1);
    return this.#planes[plane * planeSize + offset]!;
  }

  #planeBytes(offset: number): number[] {
    return [0, 1, 2, 3].map(p => this.#planes[p * planeSize + offset]!);
  }

  /** Observe stores to one decoded plane offset without loading the CPU read latches. */
  observePlaneWrites(offset: number, observe: (write: EgaMemoryWrite) => void): () => void {
    checkUnsigned("EGA plane offset", offset, planeSize - 1);
    const observers = this.#planeObservers.get(offset) ?? new Set<typeof observe>();
    this.#planeObservers.set(offset, observers);
    observers.add(observe);
    return () => {
      if (observers.delete(observe) && !observers.size) this.#planeObservers.delete(offset);
    };
  }

  write(address: number, value: number): void {
    checkUnsigned("EGA memory byte", value, 255);
    const offset = this.#offset(address);
    if (offset < 0) return;
    const paired = !(this.#seq[4]! & 4);
    const cell = (paired ? offset >>> 1 : offset) & 0xffff;
    const planes = this.#seq[2]! & (paired ? (offset & 1 ? 0xa : 0x5) : 0xf);
    const mode = this.#gc[5]! & 3, rotate = this.#gc[3]! & 7, mask = this.#gc[8]!;
    const observers = this.#planeObservers.get(cell);
    const before = observers && this.#planeBytes(cell);
    for (let p = 0; p < 4; p++) {
      const bit = 1 << p;
      if (!(planes & bit) || mode === 3) continue;
      const latch = this.#latch[p]!;
      let data = latch;
      if (mode !== 1) {
        if (mode === 2) data = value & bit ? 0xff : 0;
        else if (this.#gc[1]! & bit) data = this.#gc[0]! & bit ? 0xff : 0;
        else data = (value >>> rotate) | (value << (8 - rotate));
        switch ((this.#gc[3]! >> 3) & 3) {
          case 1: data &= latch; break;
          case 2: data |= latch; break;
          case 3: data ^= latch; break;
        }
        data = (data & mask) | (latch & ~mask);
      }
      this.#planes[p * planeSize + cell] = data;
    }
    if (observers && before) {
      const write = { address, offset: cell, value, writeMode: mode, enabledPlanes: planes,
        bitMask: mask, before, after: this.#planeBytes(cell) };
      for (const observe of observers) observe(write);
    }
  }

  get videoEnabled(): boolean { return Boolean(this.#attrIndex & 32) && !(this.#seq[1]! & 0x20); }
  get textEnabled(): boolean { return this.videoEnabled && !(this.#attr[0x10]! & 1); }
  get rgbiOutput(): boolean { return !(this.#misc & 0x80); } // Positive vertical sync selects 5154 mode 1.
  get interleavedShift(): boolean { return Boolean(this.#gc[5]! & 0x20); }
  get graphicsSupported(): boolean {
    const height = this.displayLines;
    if (!(this.columns === 40 && height === 200 || this.columns === 80 && height === 350)) return false;
    const lineCompare = this.#crt[0x18]! | ((this.#crt[7]! & 0x10) << 4);
    if (!(this.#attr[0x10]! & 1) || !(this.#gc[6]! & 1) || this.#crt[8] !== 0
      || lineCompare < height - 1 || this.cellWidth !== 8) return false;
    const mode = this.#crt[0x17]! & 0x4f;
    if (this.interleavedShift) return mode === 0x02 && height === 200 && this.cellHeight === 2;
    return mode === 0x43 && this.cellHeight === 1;
  }
  get columns(): number { return this.#crt[1]! + 1; }
  get cellHeight(): number { return (this.#crt[9]! & 31) + 1; }
  get cellWidth(): number { return raster.characterDots(this.#seq[1]!); }
  get displayWidth(): number { return this.columns * this.cellWidth; }
  get displayLines(): number { return raster.displayCounts(this.#crt[0x12]!, this.#crt[7]!); }
  get rows(): number { return Math.floor(this.displayLines / this.cellHeight); }

  #cell(row: number, column: number): number {
    const start = (this.#crt[0x0c]! << 8) | this.#crt[0x0d]!;
    return (start + row * this.#crt[0x13]! * 2 + column) & 0xffff;
  }

  character(row: number, column: number): number { return this.#planes[this.#cell(row, column)]!; }
  attribute(row: number, column: number): number { return this.#planes[planeSize + this.#cell(row, column)]!; }

  glyph(character: number, attribute: number, line: number): number {
    const font = (this.#seq[3]! >> (attribute & 8 ? 2 : 0)) & 3;
    return this.#planes[2 * planeSize + font * 0x4000 + character * 32 + line]!;
  }
  get repeatNinthDot(): boolean { return Boolean(this.#attr[0x10]! & 4); }
  colour(index: number): number { return this.#attr[index & 15]! & 63; }
  /** The Attribute Controller's plane enable gates the four shift-register bits before palette lookup. */
  graphicsPaletteIndex(index: number): number { return index & this.#attr[0x12]! & 15; }
  /** Observe the data strobe for a palette register without touching the address/data flip-flop. */
  observePaletteWrites(observe: (write: EgaPaletteWrite) => void): () => void {
    this.#paletteObservers.add(observe);
    return () => { this.#paletteObservers.delete(observe); };
  }
  get blinkEnabled(): boolean { return Boolean(this.#attr[0x10]! & 8); }

  // Each plane address supplies eight dots. In CGA compatibility mode the
  // CRTC repeats a row twice and substitutes the scan-line parity for A12.
  #graphicsDot(x: number, y: number): number {
    const column = x + (this.#attr[0x13]! & 7);
    if (!this.interleavedShift) return (8 * this.#cell(y, 0) + column) & 0x7ffff;
    const offset = (this.#cell(y >> 1, column >> 3) & ~0x1000) | ((y & 1) << 12);
    return 8 * offset + (column & 7);
  }

  /** Shift one bit from each plane, or two bits apiece from P0/P2 then P1/P3. */
  shiftIndex(bit: number, bytes: ArrayLike<number>, offset = 0, stride = 1): number {
    if (this.interleavedShift) {
      const first = bit >= 4 ? offset : offset + stride;
      const shift = (bit & 3) * 2;
      return ((bytes[first]! >> shift) & 3) | (((bytes[first + 2 * stride]! >> shift) & 3) << 2);
    }
    let index = 0;
    for (let p = 0; p < 4; p++) index |= ((bytes[offset + p * stride]! >> bit) & 1) << p;
    return index;
  }

  graphicsIndex(x: number, y: number): number {
    const dot = this.#graphicsDot(x, y);
    return this.shiftIndex(7 - (dot & 7), this.#planes, dot >>> 3, planeSize);
  }

  /** Inspect the displayed dot without reading the CPU aperture or disturbing its latches. */
  inspectGraphicsPixel(x: number, y: number) {
    if (!this.graphicsSupported || !this.videoEnabled) return undefined;
    checkUnsigned("EGA pixel X", x, this.displayWidth - 1);
    checkUnsigned("EGA pixel Y", y, this.displayLines - 1);
    const dot = this.#graphicsDot(x, y), offset = dot >>> 3, bit = 7 - (dot & 7);
    const planeBytes = this.#planeBytes(offset);
    const index = this.graphicsIndex(x, y), paletteIndex = this.graphicsPaletteIndex(index);
    const packed = this.interleavedShift ? { plane: bit >= 4 ? 0 : 1, lowBit: (bit & 3) * 2 } : undefined;
    return { offset, bit, planeBytes, index, paletteIndex, pins: this.colour(paletteIndex), ...(packed && { packed }) };
  }

  /** Six colour pins at an active raster position, also sampled by the POST diagnostic multiplexer. */
  pixel(x: number, y: number): number {
    if (this.#attr[0x10]! & 1) return this.colour(this.graphicsPaletteIndex(this.graphicsIndex(x, y)));
    const cell = this.#cell(Math.floor(y / this.cellHeight), Math.floor(x / this.cellWidth));
    const ch = this.#planes[cell]!, attr = this.#planes[planeSize + cell]!;
    const line = y % this.cellHeight, dot = x % this.cellWidth;
    const glyph = this.glyph(ch, attr, line);
    const ink = dot < 8 ? glyph & (0x80 >> dot) : this.repeatNinthDot && ch >= 0xc0 && ch <= 0xdf && (glyph & 1);
    const blink = this.blinkEnabled && (attr & 0x80) && (this.#field & 16);
    const cursor = cell === ((this.#crt[14]! << 8) | this.#crt[15]!) && !(this.#crt[10]! & 32)
      && line >= (this.#crt[10]! & 31) && line <= (this.#crt[11]! & 31) && !(this.#field & 16);
    const index = cursor || (ink && !blink) ? attr & 15 : (attr >> 4) & (this.blinkEnabled ? 7 : 15);
    return this.colour(index & this.#attr[0x12]!);
  }
}
