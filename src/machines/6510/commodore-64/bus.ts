import type { BusCycle, ClockedByteConnection } from "../../../components/cpus/clocked-bus.ts";
import { Cpu6510 } from "../../../components/cpus/generated/6510-cpu.ts";
import { create6510Commodore64 } from "../../generated/6510/commodore-64.ts";
import type { RomImage } from "../../rom-image.ts";
import { checkMachineSnapshot, restoreRam } from "../../snapshot.ts";
import { Drive1541, type Drive1541Snapshot } from "../../6502/commodore-1541/drive.ts";
import { checkInterrupted, driveBoundary, resume6510, type Interrupted6510 } from "./interrupted.ts";
import { C64Sound, type C64FilterState } from "./sound.ts";
import { connectKeyboard, setContact, type C64Key } from "./keyboard.ts";

type Hardware = ReturnType<typeof create6510Commodore64>;
export type C64Firmware = Record<"basic" | "kernal" | "characters", RomImage> & { readonly drive?: RomImage };

export interface C64Snapshot {
  readonly hardware: ReturnType<Hardware["snapshot"]>;
  readonly drive?: Drive1541Snapshot;
  readonly pixels: readonly number[];
  readonly filter: C64FilterState;
  readonly nmi: boolean;
  readonly edge: number | null;
  readonly interrupted?: Interrupted6510;
}

export const screenWidth = 384, screenHeight = 272;

/** The CPU and VIC-II share DRAM but see different address decoders.
 * Only the clocked connection advances time, including on held reads.
 */
export class C64Bus implements ClockedByteConnection {
  readonly size = 0x10000;
  readonly drive?: Drive1541;
  readonly audio: C64Sound;
  readonly pixels = new Uint8Array(screenWidth * screenHeight);
  readonly #machine: Hardware;
  readonly #videoData: () => number;
  readonly #irq: boolean[] = [];
  readonly #shifter = new Uint8Array(16);
  readonly #owners = new Uint8Array(8);
  #nmi = false;
  #edge: number | null = null;
  #origin = false;
  #direction = 0;
  #sampling = false;
  #interrupted?: Interrupted6510;
  #consumedNmi: number | null = null;
  #paused = false;
  #stopDrive?: () => boolean;
  readonly #cycles: BusCycle[] = [];

  constructor(rom: C64Firmware, initial?: C64Snapshot, videoData: () => number = () => 0) {
    if (initial !== undefined) {
      const fields = ["hardware", "pixels", "filter", "nmi", "edge"];
      if (rom.drive) fields.push("drive");
      if (rom.drive && initial.interrupted !== undefined) fields.push("interrupted");
      checkMachineSnapshot(initial, fields);
    }
    this.audio = new C64Sound(initial?.filter);
    const machine = this.#machine = create6510Commodore64(rom, initial?.hardware);
    if (!machine.basic.loaded || !machine.kernal.loaded || !machine.characters.loaded) {
      throw new Error("The C64 requires BASIC, KERNAL and character ROMs.");
    }
    this.#videoData = videoData;
    machine.cpu = new Cpu6510(this, machine.cpu.snapshot());
    if (rom.drive) {
      this.drive = new Drive1541(rom.drive, initial?.drive, pins => this.cia2.inputs(pins, 0xff));
      if (initial) {
        const ahead = this.drive.clock - this.#driveTarget(this.drive);
        const host = this.cia2.portA() & this.cia2.inspect(2) & 0x38;
        if (ahead < 0 || ahead > 6 || host !== this.drive.machine.board.outputs() ||
            initial.hardware.cia2.pins[0] !== this.drive.computerPins) {
          throw new RangeError("C64 and 1541 clocks or IEC pins disagree.");
        }
      }
    }
    if (initial) {
      const { pixels, nmi, edge, hardware } = initial;
      if (this.clock % (312 * 63) !== this.video.raster() * 63 + this.video.cycle()) {
        throw new RangeError("C64 clock and VIC-II raster disagree.");
      }
      if (hardware.video.offset.some(value => value > 63 || value % 3 !== 0)) {
        throw new RangeError("Invalid VIC-II sprite row offset.");
      }
      if (hardware.board.pins !== machine.board.portLevels()) throw new RangeError("C64 port and PLA disagree.");
      if (!Array.isArray(pixels) || pixels.length !== this.pixels.length ||
          pixels.some(dot => !Number.isInteger(dot) || dot < 0 || dot > 15) ||
          hardware.colour.some(byte => byte > 15) || typeof nmi !== "boolean" ||
          (edge !== null && (!Number.isSafeInteger(edge) || edge < 0 || edge > this.clock))) {
        throw new RangeError("Invalid C64 checkpoint.");
      }
      this.pixels.set(pixels);
      this.#nmi = nmi;
      this.#edge = edge;
      if (initial.interrupted !== undefined) {
        checkInterrupted(initial.interrupted, this.clock, machine.cpu.snapshot());
        this.#interrupted = initial.interrupted;
      }
    }
  }

  /** For differential testing the two machines can start with the same DRAM contents. */
  static powerOn(rom: C64Firmware, ram?: Uint8Array) {
    const bus = new C64Bus(rom);
    if (ram) restoreRam(bus.ram, Array.from(ram));
    bus.#origin = true;
    bus.cpu.reset();
    return bus;
  }

  get cpu() { return this.#machine.cpu; }
  get ram() { return this.#machine.ram; }
  get colour() { return this.#machine.colour; }
  get sid() { return this.#machine.sound; }
  get video() { return this.#machine.video; }
  get cia1() { return this.#machine.cia1; }
  get cia2() { return this.#machine.cia2; }
  get clock() { return this.#machine.clock.ticks; }
  get timing() { return this.#machine.clock; }

  /** Which socket will answer a CPU read? ROM selection never redirects a store. */
  readSpace(address: number) {
    const { board } = this.#machine;
    if (address < 2) return "PORT";
    if (address >= 0xe000) return board.kernalVisible() ? "KERNAL" : "RAM";
    if (address >= 0xd000) return board.ioVisible() ? "IO" : board.charactersVisible() ? "CHAR" : "RAM";
    if (address >= 0xa000 && address < 0xc000 && board.basicVisible()) return "BASIC";
    return "RAM";
  }

  snapshot(): C64Snapshot {
    return {
      hardware: this.#machine.snapshot(), filter: this.audio.snapshot(),
      pixels: Array.from(this.pixels), nmi: this.#nmi, edge: this.#edge,
      ...(this.drive && { drive: this.drive.snapshot() }),
      ...(this.#interrupted && { interrupted: this.#interrupted }),
    };
  }

  #connectKeyboard() {
    connectKeyboard(this.#machine.board, this.cia1);
    this.video.penInput((this.cia1.inspect(1) & 0x10) === 0);
  }

  setKey(key: C64Key, down: boolean) {
    setContact(this.#machine.board, key, down);
    this.#connectKeyboard();
    this.#senseNmi();
  }

  /** Bits 0 to 4 close up, down, left, right and fire respectively. */
  setJoysticks(one: number, two: number) {
    this.#machine.board.joysticks(one, two);
    this.#connectKeyboard();
  }

  releaseKeys() {
    for (let row = 0; row < 8; row++) this.#machine.board.close(row, 0);
    this.setKey("Restore", false);
  }

  #senseNmi() {
    const active = this.cia2.irq() || this.#machine.board.nmi();
    if (active && !this.#nmi && this.#edge === null) this.#edge = this.clock;
    this.#nmi = active;
  }

  get interrupted() { return this.#interrupted; }

  step() { return this.stepUntilDrive()!; }

  /** Stop after the chosen drive instruction, before another host transfer.
   * If this was the host's last period, let it retire normally. */
  stepUntilDrive(stop?: () => boolean) {
    const saved = this.#interrupted;
    const start = this.clock - (saved?.cycles.length ?? 0);
    const initial = saved?.before ?? (stop ? this.cpu.snapshot() : undefined);
    this.#cycles.length = this.#irq.length = 0;
    this.#consumedNmi = saved?.consumedNmi ?? null;
    if (saved) {
      this.#cycles.push(...saved.cycles);
      this.#irq.push(...saved.irq);
      this.#machine.cpu = resume6510(saved, this);
    }
    this.#stopDrive = stop;
    this.#sampling = true;
    try {
      const record = this.cpu.stepSampled(period => {
        // A redirected IRQ or BRK may already have consumed the edge.
        if (this.#consumedNmi === period) return { irq: this.#irq[period - 1]!, nmi: true };
        const nmi = this.#edge !== null && this.#edge < start + period;
        if (nmi) { this.#edge = null; this.#consumedNmi = period; }
        return { irq: this.#irq[period - 1]!, nmi };
      });
      this.#interrupted = undefined;
      return record;
    } catch (error) {
      if (error !== driveBoundary || !initial) throw error;
      this.#interrupted = { before: initial, cycles: this.#cycles.slice(), irq: this.#irq.slice(), consumedNmi: this.#consumedNmi };
      return undefined;
    } finally {
      this.#sampling = this.#paused = false;
      this.#stopDrive = undefined;
      if (saved) this.#machine.cpu = new Cpu6510(this, this.cpu.snapshot());
    }
  }

  // Convert absolute time, so rounding and finishing an instruction never accumulate drift.
  #driveTarget(drive: Drive1541, ticks = this.clock) {
    const hz = this.timing.hertz!, rate = drive.machine.clock.hertz!;
    return Math.floor(ticks / hz) * rate + Math.floor((ticks % hz) * rate / hz);
  }

  #runDrive(drive: Drive1541, ticks: number) {
    const target = this.#driveTarget(drive, ticks);
    while (drive.clock < target) {
      drive.step();
      if (this.#stopDrive?.()) this.#paused = true;
    }
  }

  ready() {
    if (this.#paused) throw driveBoundary;
    return this.video.available();
  }
  tick(cycle: BusCycle) {
    if (this.#stopDrive) this.#cycles.push(cycle);
    if (this.#origin) { // The first discarded reset read defines clock zero.
      this.#origin = false;
      return;
    }
    if (cycle.kind !== "wait" && !this.video.addressEnabled()) throw new Error("Processor transfer with AEC low.");
    // Sample the lines before the clock edge advances the timer pipelines.
    if (this.#sampling) this.#irq.push(this.cia1.irq() || this.video.irq());
    this.#scan();
    this.video.tick();
    // A timer taking over PB6 or PB7 can change a whole group of key contacts.
    const before = this.cia1.portB();
    this.cia1.tick();
    if (this.cia1.portB() !== before) this.#connectKeyboard();
    this.cia2.tick();
    const clock = this.#machine.clock;
    clock.advance(1);
    const hz = clock.hertz!;
    if (this.drive) this.#runDrive(this.drive, clock.ticks);
    this.audio.tick(this.sid, clock.ticks, hz);
    if ((clock.ticks % hz) * 50 % hz < 50) {
      this.cia1.mains();
      this.cia2.mains();
    }
    this.#senseNmi();
  }

  portInput() { return this.#machine.board.pullUps(); }
  portChanged(direction: number, data: number) {
    this.#direction = direction;
    this.#machine.board.drive(direction, data);
  }
  portWrite(address: number) {
    if (this.#paused) throw driveBoundary;
    this.ram.write(address, this.#videoData());
  }

  get videoBank() { return this.#machine.board.videoBank(this.cia2.portA()); }
  videoRead(offset: number) {
    const address = this.videoBank | (offset & 0x3fff);
    if ((address & 0x7000) !== 0x1000) return this.ram.read(address);
    const byte = this.#machine.characters.read(address & 0xfff);
    if (byte === "bus-error") throw new Error("Missing C64 character ROM.");
    return byte;
  }

  #fetchSprite(slot: number) {
    const video = this.video, sprite = slot >> 1;
    if ((slot & 1) === 0) {
      const pointer = this.videoRead(video.spritePointer(sprite));
      const address = video.spriteAddress(sprite, pointer);
      video.beginSprite(sprite, pointer, this.videoRead(address));
    } else {
      const address = video.spriteTail(sprite);
      video.finishSprite(sprite, this.videoRead(address), this.videoRead(address + 1));
    }
  }

  #scan() {
    const video = this.video, line = video.raster(), cycle = video.cycle();
    const slot = video.spriteSlot();
    if (slot !== 0xff) this.#fetchSprite(slot);
    if (cycle >= 14 && cycle < 54 && video.badLine()) {
      const column = cycle - 14, cell = video.cell(column);
      video.fetch(column, this.videoRead(video.screenBase() + cell), this.colour.read(cell));
    }
    if (cycle >= 15 && cycle < 55) {
      const column = cycle - 15;
      video.fetchPattern(column, this.videoRead(video.rowByte(column)));
    }

    // The first pattern reaches X = 24 two clocks after its fetch.
    if (line < 16 || line >= 288 || cycle < 13 || cycle >= 61) return;
    const start = (line - 16) * screenWidth + (cycle - 13) * 8;
    const mask = video.visibleDots();
    const sprites = video.displayedSprites();
    if (!mask && !sprites) {
      this.pixels.fill(video.border(), start, start + 8);
      return;
    }
    const column = cycle - 17;
    const foreground = this.#graphics(start, column);
    if (sprites) this.#overlay(start, 24 + column * 8, foreground, sprites);
    if (mask !== 0xff) {
      for (let bit = 0; bit < 8; bit++) {
        if (!(mask & (0x80 >> bit))) this.pixels[start + bit] = video.border();
      }
    }
  }

  // Return the foreground mask for sprite priority and collision detection.
  #shape(target: Uint8Array, start: number, column: number) {
    const video = this.video;
    if (column < 0 || column >= 40) {
      target.fill(video.background(), start, start + 8);
      return 0;
    }
    const dots = video.dots(column), active = video.graphics();
    this.drawRow(target, start, dots, active ? video.matrix(column) : 0, active ? video.colour(column) : 0);
    if (!video.multicolourBitmap()) return dots;
    const high = dots & 0xaa;
    return high | (high >> 1);
  }

  #graphics(start: number, column: number) {
    if (!this.video.verticalOpening()) {
      this.pixels.fill(this.video.background(), start, start + 8);
      return 0;
    }
    const delay = this.video.scroll();
    if (!delay) return this.#shape(this.pixels, start, column);
    const previous = this.#shape(this.#shifter, 0, column - 1);
    const current = this.#shape(this.#shifter, 8, column);
    for (let i = 0; i < 8; i++) this.pixels[start + i] = this.#shifter[8 - delay + i]!;
    return (((previous << 8) | current) >> delay) & 0xff;
  }

  // Lower sprite numbers win even if the foreground hides the winner.
  // Keep the other participants for collision detection, independent of colour.
  #overlay(start: number, x: number, dots: number, sprites: number) {
    const video = this.video, owners = this.#owners;
    owners.fill(0);
    let collisions = 0, covered = 0;
    for (let sprite = 0; sprite < 8; sprite++) {
      const mask = 1 << sprite;
      if (!(sprites & mask)) continue;
      const origin = video.spriteX(sprite);
      // The widest sprite spans 48 of the PAL line's 504 dots.
      if (origin >= 504) continue;
      const left = (origin >= 504 - 48 ? origin - 504 : origin) - x;
      if (left >= 8 || left + 48 + 7 <= 0) continue;
      const scale = video.inspect(0x1d) & mask ? 2 : 1;
      const multi = video.inspect(0x1c) & mask, behind = video.inspect(0x1b) & mask;
      const row = video.spriteOutput(sprite);
      const hold = video.spriteHold(sprite) - x;
      if (left > hold) continue;
      const right = left + 24 * scale;
      const end = Math.min(8, right <= hold ? right : hold + 8);
      for (let dot = Math.max(left, 0); dot < end; dot++) {
        const bit = 23 - Math.floor((Math.min(dot, hold) - left) / scale);
        const pair = multi ? (row >>> (bit & ~1)) & 3 : ((row >>> bit) & 1) << 1;
        if (!pair) continue;
        const foreground = dots & (0x80 >> dot);
        if (foreground) covered |= mask;
        const earlier = owners[dot]!;
        if (earlier) collisions |= earlier | mask;
        else if (!foreground || !behind) this.pixels[start + dot] = video.spriteColour(sprite, pair);
        owners[dot] = earlier | mask;
      }
    }
    if (collisions || covered) video.collide(collisions, covered);
  }

  /** Decode one fetched row for the beam or the inspector, before border clipping. */
  drawRow(pixels: Uint8Array, start: number, dots: number, code: number, colour: number) {
    const video = this.video;
    if (video.multicolourBitmap()) {
      for (let bit = 0; bit < 8; bit += 2) {
        const pair = (dots >> (6 - bit)) & 3;
        const index = video.pairColour(pair, code, colour);
        pixels[start + bit] = pixels[start + bit + 1] = index;
      }
      return;
    }
    const ink = video.ink(code, colour), paper = video.paper(code);
    for (let bit = 0; bit < 8; bit++) pixels[start + bit] = dots & (0x80 >> bit) ? ink : paper;
  }

  /** Inspection includes the internal CPU port and never acknowledges a device. */
  peek(address: number) {
    if (address === 0) return this.#direction;
    if (address === 1) return this.#machine.board.portLevels();
    if (address >= 0xd000 && address < 0xd400 && this.#machine.board.ioVisible()) return this.video.inspect(address & 63);
    if (address >= 0xd400 && address < 0xd800 && this.#machine.board.ioVisible()) return this.sid.inspect(address & 31);
    if (address >= 0xdc00 && address < 0xde00 && this.#machine.board.ioVisible()) {
      return (address < 0xdd00 ? this.cia1 : this.cia2).inspect(address & 15);
    }
    return this.read(address);
  }

  read(address: number) {
    const { memory, board } = this.#machine;
    if (address >= 0xd800 && address < 0xe000 && board.ioVisible()) {
      if (address >= 0xde00) return this.#videoData();
      if (address < 0xdc00) return (this.#videoData() & 0xf0) | memory.read(address);
    }
    return memory.read(address);
  }

  write(address: number, value: number) {
    if (this.#paused) throw driveBoundary;
    const { memory, board } = this.#machine;
    const io = address >= 0xd800 && address < 0xde00 && board.ioVisible();
    memory.write(address, io && address < 0xdc00 ? value & 15 : value);
    if (!io || address < 0xdc00) return;
    const register = address & 15;
    if (address < 0xdd00) {
      if (register < 4 || register >= 14) this.#connectKeyboard();
    } else if (register === 0 || register === 2) {
      const port = this.cia2.portA(), direction = this.cia2.inspect(2);
      if (this.drive) {
        // A CPU write reaches the cable at the end of this period. Let the
        // drive finish sampling the previous levels before publishing it.
        if (this.#sampling) this.#runDrive(this.drive, this.clock + 1);
        this.drive.computer(port, direction);
      } else this.cia2.inputs(board.serialInputs(port, direction), 0xff);
    }
  }
}
