import { Cpu6502 } from "../../../components/cpus/generated/6502-cpu.ts";
import type { Cpu6502Sampler } from "../../../components/cpus/generated/6502-cpu.ts";
import { create6502BbcMicro } from "../../generated/6502/bbc-micro.ts";
import { connectKeyboard, scanKeyboard, setKey } from "./keyboard.ts";
import type { BbcKey } from "./keyboard.ts";
import { clockSound, type BbcAudio } from "./sound.ts";
import { BbcBitmap, type BitmapSnapshot } from "./bitmap.ts";
import { BbcDrive, type DriveSnapshot } from "./drive.ts";
import { BbcCassette, type BbcTapeSnapshot } from "./cassette.ts";

export type BbcHardware = ReturnType<typeof create6502BbcMicro>;
export type BbcSnapshot = ReturnType<BbcHardware["snapshot"]> & {
  readonly tape: BbcTapeSnapshot;
  readonly drive: DriveSnapshot;
  readonly bitmap: BitmapSnapshot;
};
export type BbcRoms = Parameters<typeof create6502BbcMicro>[0];

export interface BbcTransfer {
  readonly kind: "read" | "write";
  readonly address: number;
  readonly value: number;
  readonly tick: number;
  readonly waits: number;
}

const peripheral = (address: number) => address >= 0xfc00 && address < 0xff00;

function hardwareState({ tape, drive, bitmap, ...hardware }: BbcSnapshot) {
  if (bitmap === undefined) throw new TypeError("Missing video scan state.");
  if (drive === undefined) throw new TypeError("Missing drive state.");
  if (tape === undefined) throw new TypeError("Missing cassette state.");
  return hardware;
}

/** Advance the board to each peripheral transfer and retain IRQ levels and NMI edges for CPU polls. */
class BbcBus {
  readonly size = 0x10000;
  readonly machine: BbcHardware;
  readonly #audio: BbcAudio;
  readonly tape: BbcCassette;
  readonly drive: BbcDrive;
  readonly bitmap: BbcBitmap;
  transfers: BbcTransfer[] = [];
  waits = 0;
  #nominal = 0;
  #interrupts = 0;
  #edges = 0;
  #access = 0;
  #opcode = 0;
  #basePage = 0;
  #indexCycle = 0;

  constructor(machine: BbcHardware, audio: BbcAudio, tape: BbcCassette, drive: BbcDrive, bitmap: BbcBitmap) {
    this.machine = machine;
    this.#audio = audio;
    this.tape = tape;
    this.drive = drive;
    this.bitmap = bitmap;
  }

  begin(): void {
    this.transfers = [];
    this.waits = this.#nominal = this.#interrupts = this.#edges = this.#access = this.#indexCycle = 0;
    this.#opcode = this.#basePage = 0;
  }

  readonly sample: Cpu6502Sampler = clock => {
    this.advance(clock);
    const nmi = !!(this.#edges & (1 << clock));
    if (nmi) this.machine.fdc.acknowledge();
    return { irq: !!(this.#interrupts & (1 << clock)), nmi };
  };

  advance(target: number, wait = 0): void {
    const { board, system, user, video, sound, serial, clock } = this.machine;
    let tick = clock.ticks + this.#nominal + this.waits;
    while (this.#nominal < target) {
      this.#nominal++;
      const stretch = this.#nominal === target ? wait : 0;
      this.waits += stretch;
      for (let elapsed = 0; elapsed <= stretch; elapsed++) {
        tick++;
        clockSound(sound, tick, this.#audio);
        this.tape.tick();
        this.drive.tick(tick);
        serial.tick();
        system.tick();
        user.tick();
        board.tick();
        system.conversion(board.busy());
        this.bitmap.tick(!!(tick & 1));
        video.tick(!!(tick & 1));
        system.verticalSync(video.verticalSync());
        if (!(tick & 1)) scanKeyboard(this.machine, tick);
      }
      if (this.machine.fdc.pending()) this.#edges |= 1 << this.#nominal;
      if (system.irq() || user.irq() || serial.irq()) this.#interrupts |= 1 << this.#nominal;
    }
  }

  #transfer(address: number, cycle: number, byte?: number): number {
    const { board, clock, memory, serial } = this.machine;
    const odd = !!((clock.ticks + cycle + this.waits) & 1);
    const waits = board.waitClocks(address, odd);
    this.advance(cycle, waits);
    const value = byte ?? memory.read(address);
    if (byte !== undefined && address >= 0xfe08 && address < 0xfe18) {
      const motor = serial.motor();
      memory.write(address, byte);
      this.tape.write(address - 0xfe08, byte, motor);
    } else if (byte !== undefined && address >= 0xfe20 && address < 0xfe30) {
      const first = this.machine.video.writeEdge();
      memory.write(address, byte);
      this.bitmap.emit(first);
    } else if (byte !== undefined) memory.write(address, byte);
    if (byte !== undefined && address >= 0xfe80 && address < 0xfea0) this.drive.sync(clock.ticks + cycle + this.waits);
    this.transfers.push({ kind: byte === undefined ? "read" : "write", address, value, waits,
      tick: clock.ticks + cycle + this.waits });
    return value;
  }

  // The CPU record omits the provisional read while the high address byte is corrected.
  // It can still select a slow peripheral, even if the final transfer is on the next page.
  #index(address: number, store: boolean): void {
    const opcode = this.#opcode;
    const indirectY = (opcode & 0x1f) === 0x11;
    const indirectX = (opcode & 0x1f) === 0x01;
    const absolute = (opcode & 0x1f) === 0x19 || (opcode & 0x1c) === 0x1c;
    if (indirectX) this.#indexCycle = 1;
    if ((absolute && this.#access === 4) || (indirectY && this.#access === 5)) {
      const provisional = (this.#basePage << 8) | (address & 255);
      const modify = (opcode & 0x1f) === 0x1e;
      if (store || modify || provisional !== address) {
        this.#indexCycle = 1;
        if (peripheral(provisional)) this.#transfer(provisional, this.#access);
      }
    }
  }

  read(address: number): number {
    this.#access++;
    if (this.#access >= 4) this.#index(address, false);
    if (address >= 0x8000 && address < 0xc000) {
      const { board, ram, video } = this.machine;
      if (!board.basicSelected() && !board.dfsSelected()) {
        this.advance(this.#access + this.#indexCycle);
        board.videoByte(ram.read(video.fetchAddress(board.screenSize())));
      }
    }
    const byte = peripheral(address) ? this.#transfer(address, this.#access + this.#indexCycle)
      : this.machine.memory.read(address);
    if (this.#access === 1) this.#opcode = byte;
    if (this.#access === 3 || (this.#access === 4 && (this.#opcode & 0x1f) === 0x11)) this.#basePage = byte;
    return byte;
  }

  write(address: number, value: number): void {
    this.#access++;
    if (this.#access >= 4) this.#index(address, true);
    const { memory, board, system } = this.machine;
    if (peripheral(address)) this.#transfer(address, this.#access + this.#indexCycle, value);
    else {
      // The display fetch on the first half of a bus cycle precedes a CPU store.
      if (address < 0x8000) this.advance(this.#access + this.#indexCycle);
      memory.write(address, value);
    }
    if (address >= 0xfe40 && address < 0xfe60) {
      const register = address & 15;
      if (register === 0 || register === 2) {
        const previous = board.autoscan();
        board.latchOutput(system.portB());
        if (previous !== board.autoscan()) system.disconnect();
      }
      if (register <= 3 || register === 15) {
        connectKeyboard(this.machine);
        this.machine.sound.drive(system.inspect(15), board.soundEnabled());
      }
    }
    if ((address & 0xffe3) === 0xfec0) system.conversion(board.busy());
  }
}

/** A reset starts the comparison clock at the first opcode, after the vector reads. */
export class BbcMicro {
  readonly machine: BbcHardware;
  readonly tape: BbcCassette;
  readonly drive: BbcDrive;
  readonly bitmap: BbcBitmap;
  readonly #bus: BbcBus;

  constructor(roms: BbcRoms, state?: BbcSnapshot, audio: BbcAudio = {}) {
    const machine = this.machine = create6502BbcMicro(roms, state && hardwareState(state));
    this.tape = new BbcCassette(machine.serial, state?.tape);
    this.drive = new BbcDrive(machine.fdc, machine.clock.ticks, state?.drive);
    this.bitmap = new BbcBitmap(machine, state?.bitmap);
    this.#bus = new BbcBus(machine, audio, this.tape, this.drive, this.bitmap);
    machine.cpu = new Cpu6502(this.#bus, machine.cpu.snapshot());
    if (!state) {
      for (let i = 0x100; i < machine.ram.size; i++) machine.ram.write(i, 0xff);
      connectKeyboard(machine);
      machine.reset();
    }
  }

  get ticks(): number { return this.machine.clock.ticks; }
  snapshot(): BbcSnapshot {
    return { ...this.machine.snapshot(), tape: this.tape.snapshot(), drive: this.drive.snapshot(), bitmap: this.bitmap.snapshot() };
  }
  setKey(key: BbcKey, pressed: boolean): void { setKey(this.machine, key, pressed); }

  step() {
    this.#bus.begin();
    const record = this.machine.cpu.stepSampled(this.#bus.sample);
    this.#bus.advance(record.clocks);
    const waits = this.#bus.waits;
    const clocks = record.clocks + waits;
    this.machine.clock.advance(clocks);
    return { ...record, clocks, waits, transfers: this.#bus.transfers };
  }

  /** Absolute deadlines carry any instruction overshoot into the next interval. */
  runUntil(tick: number): void {
    if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError("Expected a non-negative clock deadline.");
    while (this.ticks < tick) {
      if (this.step().after.pendingInterrupt) this.step();
    }
  }
}
