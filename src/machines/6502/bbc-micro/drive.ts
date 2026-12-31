import type { Intel8271 } from "../../../components/devices/generated/intel-8271.ts";
import { checkUnsigned } from "../../../components/validation.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";

export const sectorSize = 256, sectorsPerTrack = 10, discCapacity = 80 * sectorsPerTrack * sectorSize;
const slotSize = 310, payloadStart = 47;
const cells = 3125, clocksPerTurn = 400_000, readyTimeout = 524_288;
const index = (position: number) => position < cells * 4 / 200;
const phase = (position: number) => Math.floor(position / cells * clocksPerTurn);
const minimumSpeed = 0.02;

export interface DriveSnapshot {
  readonly image: readonly number[];
  readonly position: number;
  readonly next: number;
  readonly changed: number;
  readonly speed: number;
  readonly lastIndex: number | null;
}

function checkSize(length: number) {
  if (length === 0 || length > discCapacity || length % sectorSize) {
    throw new RangeError("Choose a single-sided DFS image with whole 256-byte sectors, up to 200 KiB.");
  }
}

function surface(bytes: Uint8Array, writable: boolean) {
  const copy = new Uint8Array(writable ? discCapacity : bytes.length);
  copy.set(bytes);
  return copy;
}

function trackSector(track: number, position: number) {
  // Acorn *FORM shifts sector zero by three slots on each successive track.
  return (Math.floor(position / slotSize) + 7 * track) % sectorsPerTrack;
}

/** An SSD surface with an optional writable copy. The controller sees rotating records, never DFS files. */
export class BbcDrive {
  /** A byte reaching the surface, even when it replaces an identical byte. */
  byteWritten?: (imageOffset: number, value: number, previous: number) => void;
  /** The trailing byte has passed the head, even if the command continues on another sector. */
  sectorWritten?: (sector: number, tick: number) => void;
  readonly #fdc: Intel8271;
  #image = new Uint8Array();
  #revision = 0;
  #position = 0;
  #next = 0;
  #changed = 0;
  #speed = minimumSpeed;
  #lastIndex: number | null = null;
  #ready = false;
  #motor = false;
  #track = 0;

  constructor(fdc: Intel8271, tick: number, saved?: DriveSnapshot) {
    this.#fdc = fdc;
    this.#track = fdc.head();
    this.#motor = fdc.motor();
    if (saved === undefined) return;
    checkMachineSnapshot(saved, ["image", "position", "next", "changed", "speed", "lastIndex"]);
    const { image, position, next, changed, speed, lastIndex } = saved;
    if (!Array.isArray(image)) throw new TypeError("Invalid Drive 0 image.");
    if (image.length) checkSize(image.length);
    for (const byte of image) checkUnsigned("Disc byte", byte, 255);
    checkUnsigned("Rotational position", position, cells - 1);
    checkUnsigned("Motor change", changed, tick);
    checkUnsigned("Next disc byte", next, tick + 6500);
    if (lastIndex !== null) checkUnsigned("Index pulse", lastIndex, tick);
    const pins = fdc.snapshot();
    if (!Number.isFinite(speed) || speed < minimumSpeed || speed > 1 || (next ? next <= tick : this.#motor)
      || (pins.writable && image.length !== discCapacity)
      || pins.present !== !!image.length || (pins.ready && (lastIndex === null || !image.length || tick - lastIndex >= readyTimeout))
      || pins.index !== (this.#motor && (!image.length || index(position)))) throw new RangeError("Invalid Drive 0 state.");
    if (fdc.writing()) {
      // At the next position the shifter holds the byte about to pass under the head.
      const offset = position % slotSize;
      const latched = Math.min(sectorSize, Math.max(0, offset - (payloadStart - 1)));
      if (offset <= 22 || offset > 305 || pins.sector !== trackSector(this.#track, position)
          || pins.count !== sectorSize - latched) throw new RangeError("Invalid Drive 0 write position.");
    }
    this.#image = Uint8Array.from(image);
    this.#position = position;
    this.#next = next;
    this.#changed = changed;
    this.#speed = speed;
    this.#lastIndex = lastIndex;
    this.#ready = pins.ready;
  }

  snapshot(): DriveSnapshot {
    return { image: Array.from(this.#image), position: this.#position, next: this.#next,
      changed: this.#changed, speed: this.#speed, lastIndex: this.#lastIndex };
  }

  get size() { return this.#image.length; }
  get writable() { return this.#fdc.writable(); }
  get revision() { return this.#revision; }
  get position() { return this.#position; }
  get recorded() {
    return this.#fdc.writing() ? Math.max(0, Math.min(sectorSize, this.#position % slotSize - payloadStart)) : 0;
  }
  image(start?: number, end?: number) { return this.#image.slice(start, end); }

  /** Sample before the data port acknowledges a request. COUNT falls on
   * receipt of a read byte, but only on the next shift for a write. */
  requestOffset(write: boolean) {
    if (!(this.#fdc.status() & 4) || write !== this.#fdc.writing()) return;
    const { matched, sector, count } = this.#fdc.snapshot();
    const offset = sectorSize - count - (write ? 0 : 1);
    if (matched && offset >= 0 && offset < sectorSize) {
      return (sectorsPerTrack * this.#track + sector) * sectorSize + offset;
    }
  }

  #requireIdle() {
    if (this.#fdc.status() & 0x80) throw new Error("Wait for the disc transfer to finish.");
  }

  mount(bytes: Uint8Array, writable = false) {
    checkSize(bytes.length);
    this.#requireIdle();
    this.#image = surface(bytes, writable);
    this.#change(writable);
  }

  /** Lift protection without restarting the spindle. Short images omit trailing zero sectors. */
  makeWritable() {
    this.#requireIdle();
    if (!this.size) throw new Error("Insert a disc first.");
    if (this.writable) return;
    this.#image = surface(this.#image, true);
    this.#pins(true);
  }

  exportSsd() {
    this.#requireIdle();
    if (!this.size) throw new Error("Insert a disc first.");
    return this.image();
  }

  eject() {
    this.#requireIdle();
    this.#image = new Uint8Array();
    this.#change(false);
  }

  #change(writable: boolean) {
    this.#revision++;
    this.#lastIndex = null;
    this.#ready = false;
    this.#pins(writable);
  }

  #pins(writable = this.writable) {
    this.#fdc.pins(!!this.size, this.#motor && (!this.size || index(this.#position)), this.#ready, writable);
  }

  // Match the reference spindle's exponential run-up and coast, including a restart while turning.
  #speedAt(tick: number) {
    const elapsed = tick - this.#changed;
    const speed = this.#motor ? 1 - (1 - this.#speed) * Math.exp(-elapsed / 300_000)
      : this.#speed * Math.exp(-elapsed / 1_000_000);
    return speed > 0.9999 ? 1 : Math.max(minimumSpeed, speed);
  }

  /** A seek keeps the angular fraction, quantised back to a whole FM byte on the new track. */
  sync(tick: number) {
    const motor = this.#fdc.motor(), track = this.#fdc.head();
    if (track !== this.#track) {
      this.#position = Math.floor(this.#position / cells * cells);
      this.#track = track;
    }
    if (this.#motor !== motor) {
      this.#speed = this.#speedAt(tick);
      this.#changed = tick;
      this.#motor = motor;
      if (motor && !this.#next) this.#next = tick + 1;
    }
    if (this.#fdc.reselected() || !motor) {
      this.#lastIndex = null;
      this.#ready = false;
    }
    this.#pins();
  }

  tick(tick: number) {
    if (this.#fdc.timing()) {
      this.#fdc.tick();
      if (this.#track !== this.#fdc.head()) this.sync(tick);
    }
    if (this.#lastIndex !== null && tick - this.#lastIndex === readyTimeout) {
      this.#lastIndex = null;
      this.#ready = false;
      this.#pins();
    }
    if (tick !== this.#next) return;
    const position = this.#position;
    if (this.#motor && this.size) {
      // The disc is already over the index hole when first selected at rest.
      if (position === 0 && tick !== this.#changed + 1) {
        this.#ready = this.#lastIndex !== null;
        this.#lastIndex = tick;
        this.#pins();
        this.#fdc.revolution();
        if (!this.#fdc.motor()) this.sync(tick);
      }
      this.#record(position, tick);
    }
    this.#position = (position + 1) % cells;
    if (index(this.#position) !== index(position)) this.#pins();
    const speed = this.#speedAt(tick);
    const interval = phase(position + 1) - phase(position);
    this.#next = this.#motor || speed > minimumSpeed ? tick + Math.round(interval / speed) : 0;
  }

  #record(position: number, tick: number) {
    if (position >= slotSize * sectorsPerTrack) return;
    const offset = position % slotSize, sector = trackSector(this.#track, position);
    if (offset === 22) this.#fdc.header(sector);
    const writing = this.#fdc.writing();
    if (offset >= payloadStart && offset < payloadStart + sectorSize) {
      const address = (sectorsPerTrack * this.#track + sector) * sectorSize + offset - payloadStart;
      if (writing) {
        const previous = this.#image[address]!;
        this.#image[address] = this.#fdc.outputByte();
        this.#revision++;
        this.byteWritten?.(address, this.#image[address]!, previous);
      } else this.#fdc.receive(this.#image[address] ?? 0);
    }
    if (writing) {
      this.#fdc.writeCell(offset);
      if (offset === 305) this.sectorWritten?.(sectorsPerTrack * this.#track + sector, tick);
    } else if (offset === 304) this.#fdc.endRecord();
  }
}
