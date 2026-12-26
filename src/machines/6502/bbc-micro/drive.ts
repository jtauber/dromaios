import type { Intel8271 } from "../../../components/devices/generated/intel-8271.ts";
import { checkUnsigned } from "../../../components/validation.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";

export const sectorSize = 256, sectorsPerTrack = 10, discCapacity = 80 * sectorsPerTrack * sectorSize;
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

/** A read-only SSD surface. The controller sees rotating records, never DFS files. */
export class BbcDrive {
  readonly #fdc: Intel8271;
  #image = new Uint8Array();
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
      || pins.present !== !!image.length || (pins.ready && (lastIndex === null || !image.length || tick - lastIndex >= readyTimeout))
      || pins.index !== (this.#motor && (!image.length || index(position)))) throw new RangeError("Invalid Drive 0 state.");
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
  get position() { return this.#position; }
  image(start?: number, end?: number) { return this.#image.slice(start, end); }

  mount(bytes: Uint8Array) {
    checkSize(bytes.length);
    this.#change(Uint8Array.from(bytes));
  }

  eject() { this.#change(new Uint8Array()); }

  #change(image: Uint8Array<ArrayBuffer>) {
    if (this.#fdc.status() & 0x80) throw new Error("Wait for the disc transfer to finish.");
    this.#image = image;
    this.#lastIndex = null;
    this.#ready = false;
    this.#pins();
  }

  #pins() {
    this.#fdc.pins(!!this.size, this.#motor && (!this.size || index(this.#position)), this.#ready);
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
      this.#record(position);
    }
    this.#position = (position + 1) % cells;
    if (index(this.#position) !== index(position)) this.#pins();
    const speed = this.#speedAt(tick);
    const interval = phase(position + 1) - phase(position);
    this.#next = this.#motor || speed > minimumSpeed ? tick + Math.round(interval / speed) : 0;
  }

  #record(position: number) {
    // Acorn *FORM shifts sector zero by three slots on each successive track.
    const slot = Math.floor(position / 310), offset = position % 310;
    if (slot >= sectorsPerTrack) return;
    const sector = (slot + 7 * this.#track) % sectorsPerTrack;
    if (offset === 22) this.#fdc.header(sector);
    if (offset >= 47 && offset < 47 + sectorSize) {
      const start = (sectorsPerTrack * this.#track + sector) * sectorSize;
      this.#fdc.receive(this.#image[start + offset - 47] ?? 0);
    }
    if (offset === 304) this.#fdc.endRecord();
  }
}
