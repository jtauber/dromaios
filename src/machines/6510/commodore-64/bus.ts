import type { BusCycle, ClockedByteConnection } from "../../../components/cpus/clocked-bus.ts";
import { Mos6569, type Mos6569Snapshot } from "../../../components/devices/generated/mos-6569.ts";

export interface C64Firmware {
  readonly basic: Uint8Array;
  readonly kernal: Uint8Array;
  readonly characters: Uint8Array;
}

export interface C64Registers {
  read(offset: number): number;
  peek(offset: number): number;
  write(offset: number, value: number): void;
}

export interface C64Connections {
  readonly sid?: C64Registers;
  readonly cia1?: C64Registers;
  readonly cia2?: C64Registers;
  /** Byte left on the data bus by the VIC-II during the preceding half period. */
  readonly videoData?: () => number;
  /** Timers and interrupt lines advance on held periods too. */
  readonly tick?: (cycle: BusCycle) => void;
}

export interface C64BusSnapshot {
  readonly ram: Uint8Array;
  readonly colour: Uint8Array;
  readonly video: Mos6569Snapshot;
  readonly clock: number;
  readonly portA: number;
  readonly directionA: number;
}

function copy(bytes: Uint8Array, size: number, name: string) {
  if (bytes.length !== size) throw new RangeError(`Expected ${size} bytes of ${name}.`);
  return new Uint8Array(bytes);
}

/** PLA selection on a board with GAME and EXROM high. Only reads can select a ROM. */
export function cpuBank(address: number, pins: number) {
  const loram = pins & 1, hiram = pins & 2, charen = pins & 4;
  if (address >= 0xe000 && hiram) return "kernal";
  if (address >= 0xd000 && address < 0xe000 && (loram || hiram)) return charen ? "io" : "characters";
  if (address >= 0xa000 && address < 0xc000 && loram && hiram) return "basic";
  return "ram";
}

/** CPU, underlying RAM and VIC-II views share the same 64 KiB of DRAM.
 * The CPU owns the port latches and re-drives them on checkpoint attachment.
 */
export class C64Bus implements ClockedByteConnection {
  readonly size = 0x10000;
  readonly ram: Uint8Array;
  readonly colour: Uint8Array;
  readonly video: Mos6569;
  readonly #firmware: C64Firmware;
  readonly #connections: C64Connections;
  #clock: number;
  #direction = 0;
  #pins = 0x17;
  #portA: number;
  #directionA: number;

  constructor(rom: C64Firmware, connections: C64Connections = {}, initial?: C64BusSnapshot) {
    this.#firmware = {
      basic: copy(rom.basic, 8192, "BASIC"), kernal: copy(rom.kernal, 8192, "KERNAL"),
      characters: copy(rom.characters, 4096, "character ROM"),
    };
    this.#connections = connections;
    this.ram = initial ? copy(initial.ram, this.size, "RAM") : new Uint8Array(this.size);
    this.colour = initial ? copy(initial.colour, 1024, "colour RAM") : new Uint8Array(1024);
    this.#clock = initial?.clock ?? 0;
    this.#portA = initial?.portA ?? 0;
    this.#directionA = initial?.directionA ?? 0;
    this.video = new Mos6569(initial?.video);
    if (initial && this.#clock % (312 * 63) !== initial.video.line * 63 + initial.video.cycle) {
      throw new RangeError("C64 clock and VIC-II raster disagree.");
    }
    if (!Number.isSafeInteger(this.#clock) || this.#clock < 0 || this.colour.some(byte => byte > 15) ||
        [this.#portA, this.#directionA].some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
      throw new RangeError("Invalid C64 bus state.");
    }
  }

  get clock() { return this.#clock; }
  snapshot(): C64BusSnapshot {
    return { ram: this.ram.slice(), colour: this.colour.slice(), video: this.video.snapshot(),
      clock: this.#clock, portA: this.#portA, directionA: this.#directionA };
  }

  ready() { return this.video.available(); }
  tick(cycle: BusCycle) {
    if (cycle.kind !== "wait" && !this.video.addressEnabled()) throw new Error("Processor transfer with AEC low.");
    this.video.tick();
    this.#clock++;
    this.#connections.tick?.(cycle);
  }

  portInput() { return 0x17; } // Bank selects pulled high, cassette sense released.
  portChanged(direction: number, data: number) {
    this.#direction = direction;
    this.#pins = (data & direction) | (this.portInput() & ~direction);
  }
  portWrite(address: number) { this.ram[address] = this.#videoData(); }
  #videoData() { return this.#connections.videoData?.() ?? 0; }

  get videoBank() { return (~this.#portA & this.#directionA & 3) << 14; }
  videoRead(offset: number) {
    const address = this.videoBank | (offset & 0x3fff);
    return (address & 0x7000) === 0x1000 ? this.#firmware.characters[address & 0xfff]! : this.ram[address]!;
  }

  /** Inspection includes the internal CPU port and never acknowledges a device. */
  peek(address: number) {
    if (address === 0) return this.#direction;
    if (address === 1) return this.#pins;
    return this.#read(address, "peek");
  }
  read(address: number) { return this.#read(address, "read"); }
  #read(address: number, method: "read" | "peek") {
    switch (cpuBank(address, this.#pins)) {
      case "basic": return this.#firmware.basic[address & 0x1fff]!;
      case "kernal": return this.#firmware.kernal[address & 0x1fff]!;
      case "characters": return this.#firmware.characters[address & 0xfff]!;
      case "ram": return this.ram[address]!;
      case "io": {
        if (address < 0xd400) return this.video.read(address & 63);
        if (address < 0xd800) return this.#connections.sid?.[method](address & 31) ?? this.#videoData();
        if (address < 0xdc00) return (this.#videoData() & 0xf0) | this.colour[address & 1023]!;
        if (address < 0xdd00) return this.#connections.cia1?.[method](address & 15) ?? this.#videoData();
        if (address < 0xde00) return this.#connections.cia2?.[method](address & 15) ?? this.#videoData();
        return this.#videoData(); // Unoccupied expansion windows.
      }
    }
  }

  write(address: number, value: number) {
    if (cpuBank(address, this.#pins) !== "io") this.ram[address] = value;
    else if (address < 0xd400) this.video.write(address & 63, value);
    else if (address < 0xd800) this.#connections.sid?.write(address & 31, value);
    else if (address < 0xdc00) this.colour[address & 1023] = value & 15;
    else if (address < 0xdd00) this.#connections.cia1?.write(address & 15, value);
    else if (address < 0xde00) {
      const offset = address & 15;
      this.#connections.cia2?.write(offset, value);
      if (offset === 0) this.#portA = value;
      if (offset === 2) this.#directionA = value;
    }
  }
}
