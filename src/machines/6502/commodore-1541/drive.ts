import { Cpu6502, type Cpu6502SampledRecord, type Cpu6502Sampler } from "../../../components/cpus/generated/6502-cpu.ts";
import { create6502Commodore1541 } from "../../generated/6502/commodore-1541.ts";
import { D64, type D64Sector, type D64Snapshot, recordingLimit } from "./disk.ts";
import { IndexedTransfers } from "../indexed-transfers.ts";
import type { RomImage } from "../../rom-image.ts";

type Hardware = ReturnType<typeof create6502Commodore1541>;
export type Drive1541Snapshot = ReturnType<Hardware["snapshot"]> & {
  readonly disk: D64Snapshot | null;
  readonly position: number;
  readonly recording?: readonly number[];
  readonly changing?: number;
};

function hardwareState({ position, disk, recording, changing, ...hardware }: Drive1541Snapshot) {
  return hardware;
}

const via = (address: number) => (address & 0x9800) === 0x1800;

export type ChannelSignal = { readonly clock: number } & (
  | { kind: "sync" | "ready"; track: number; position: number; value: number }
  | { kind: "input"; value: number }
  | ({ kind: "written" } & D64Sector)
);

/** The drive is a computer in its own right. Only the IEC pins cross the cable. */
export class Drive1541 {
  readonly machine: Hardware;
  readonly #observers = new Set<(record: Cpu6502SampledRecord) => void>();
  /** Passive observation of the resolved lines after either port changes. */
  cable?: (source: "c64" | "drive", attention: boolean, pins: number) => void;
  mediaChanged?: () => void;
  sectorWritten?: (sector: D64Sector, record: Cpu6502SampledRecord) => void;
  /** Report signals in clock order with the instruction that spanned them. */
  channel?: { mount(): void; observe(signal: ChannelSignal, pc: number): void };
  readonly #signals: ChannelSignal[] = [];
  #disk: D64 | null = null;
  #position = 0;
  #changing = 0;
  #recording: number[] = [];
  #period = 0;
  #interrupts = 0;
  readonly #indexed = new IndexedTransfers();
  readonly #receive?: (pins: number) => void;

  constructor(dos: RomImage, saved?: Drive1541Snapshot, receive?: (pins: number) => void) {
    this.#receive = receive;
    const machine = this.machine = create6502Commodore1541({ dos }, saved && hardwareState(saved));
    const { serial, controller } = machine;
    if (!machine.dos.loaded) throw new Error("Missing Commodore 1541 DOS ROM.");
    machine.cpu = new Cpu6502({
      size: 0x10000,
      read: address => {
        this.#transfer(address, false);
        const byte = machine.memory.read(address);
        const port = address & 0x9c0f;
        if (this.channel && (port === 0x1c01 || port === 0x1c0f) && machine.board.reading(controller.inspect(12))) {
          this.#signals.push({ kind: "input", clock: this.clock + this.#period + 1, value: byte });
        }
        this.#indexed.read(byte);
        return byte;
      },
      write: (address, value) => {
        this.#transfer(address, true);
        this.write(address, value);
      },
    }, machine.cpu.snapshot());
    if (saved === undefined) {
      this.#connect();
      controller.inputs(machine.board.data(), machine.board.sensors(false, 0));
      machine.reset();
      machine.clock.advance(6);
      serial.startCounters();
      controller.startCounters();
    } else {
      const { board } = machine;
      this.#disk = saved.disk === null ? null : D64.restore(saved.disk);
      if (!Number.isInteger(saved.position) || saved.position < 0 || saved.position >= board.revolution() ||
          !this.#disk && (saved.position !== 0 || saved.board.shift || saved.board.bits || saved.board.data !== 0x11)) {
        throw new RangeError("Invalid 1541 spindle position or read channel.");
      }
      this.#position = saved.position;
      if (saved.changing !== undefined) {
        const limit = board.changePhase() * (this.#disk ? 3 : 1);
        if (!Number.isInteger(saved.changing) || saved.changing < 1 || saved.changing > limit ||
            saved.position || saved.recording || saved.board.shift || saved.board.bits || saved.board.data !== 0x11) {
          throw new RangeError("Invalid 1541 disk change.");
        }
        this.#changing = saved.changing;
      }
      if (saved.recording !== undefined) {
        const bits = saved.recording;
        if (!this.#disk?.writable || !this.motor || board.reading(controller.inspect(12)) ||
            !Number.isInteger(this.track) || this.track > 35 || board.zone(this.track) !== board.density(controller.driveB()) ||
            !Array.isArray(bits) || bits.length === 0 || bits.length > recordingLimit || bits.some(bit => bit !== 0 && bit !== 1)) {
          throw new RangeError("Invalid 1541 write channel.");
        }
        this.#recording = bits.slice();
      }
      if (saved.serial.input_b !== board.drivePins(serial.driveB()) || saved.serial.ca1 !== board.attention() ||
          saved.serial.input_a !== 0xff || saved.controller.input_a !== board.parallel(controller.inspect(12)) ||
          saved.controller.input_b !== board.sensors(this.writeProtected, this.#changing) ||
          this.clock < 6) throw new RangeError("Invalid 1541 clock or VIA wiring.");
    }
  }

  get clock() { return this.machine.clock.ticks; }
  get disk() { return this.#disk; }
  get writeProtected() { return this.#disk?.writable === false; }
  get changing() { return this.#changing > 0; }
  get writtenBits() { return this.#recording.length; }
  get position() { return this.#position; }
  get track() { return this.machine.board.head() / 2; }
  get sector() { return this.#disk?.sector(this.track, this.#position); }
  get #outputs() {
    const { controller } = this.machine;
    return controller.driveB() & controller.inspect(2);
  }
  get motor() { return this.machine.board.motor(this.#outputs); }
  get lamp() { return this.machine.board.lamp(this.#outputs); }

  makeWritable() {
    if (!this.#disk) throw new Error("Mount a disk first.");
    this.#disk = this.#disk.writableCopy();
    this.#inputs();
  }

  mount(disk: D64 | null) {
    // A replacement passes through all three sensor phases. A single
    // insertion or ejection crosses the beam just once.
    const phases = disk && (this.#disk || this.changing) ? 3 : 1;
    this.#changing = this.clock === 6 ? 0 : phases * this.machine.board.changePhase();
    this.#disk = disk;
    this.#position = 0;
    this.mediaChanged?.();
    this.channel?.mount();
    this.#loseSync();
  }

  #loseSync() {
    this.#recording.length = 0;
    this.machine.board.loseSync();
    this.#inputs();
  }

  #inputs() {
    const { board, controller } = this.machine;
    controller.inputs(board.parallel(controller.inspect(12)), board.sensors(this.writeProtected, this.#changing));
  }

  #rotate(disk: D64) {
    const { board, controller, cpu } = this.machine;
    const position = this.#position;
    this.#position = (position + 1) % board.revolution();
    const control = controller.inspect(12);
    const reading = board.reading(control);
    const level = disk.sample(this.track, position, board.density(controller.driveB()), reading ? "read" : "write");
    if (level === undefined) return false;
    if (reading) {
      const sync = this.channel && board.sync();
      board.receive(level, board.enabled(control));
      if (this.channel && ((!sync && board.sync()) || board.byteReady())) {
        this.#signals.push({ kind: board.byteReady() ? "ready" : "sync", track: this.track,
          position, value: board.data(), clock: this.clock + this.#period });
      }
    } else {
      if (disk.writable && this.#recording.length < recordingLimit) this.#recording.push(+board.outgoing());
      board.transmit(controller.portA(), board.enabled(control));
    }
    this.#inputs();
    if (!board.byteReady()) return false;
    board.consume();
    cpu.signal("SO");
    return true;
  }

  get computerPins() { return this.machine.board.computerPins(this.machine.serial.driveB()); }

  #connect(source: "c64" | "drive" = "drive") {
    const { serial, board } = this.machine;
    serial.inputs(0xff, board.drivePins(serial.driveB()));
    serial.ca1Input(board.attention());
    const pins = this.computerPins;
    this.#receive?.(pins);
    this.cable?.(source, board.attention(), pins);
  }

  /** CIA2 can assert ATN independently of the drive instruction stream. */
  computer(port: number, direction: number) {
    this.machine.board.computer(port, direction);
    this.#connect("c64");
  }

  write(address: number, value: number) {
    const { memory, board, controller, cpu } = this.machine;
    // Either ORB or DDRB can change a driver. Ignore mirrors and the other registers.
    const port = address & 0x9c0d;
    const before = port === 0x1c00 ? controller.driveB() : 0;
    memory.write(address, value);
    if (port === 0x1800) this.#connect();
    if ((address & 0x9c0f) === 0x1c0c) {
      if (board.reading(value) && this.#recording.length) {
        if (this.#disk!.record(this.track, this.#position, this.#recording) && this.channel) {
          this.#signals.push({ kind: "written", ...this.#disk!.lastWrite!, clock: this.clock + this.#period + 1 });
        }
        this.#recording.length = 0;
      }
      this.#inputs();
    }
    if (port === 0x1c00) {
      const pins = controller.driveB();
      const head = board.head();
      if (this.motor) board.seek(pins);
      if (head !== board.head() || board.density(before) !== board.density(pins)) this.#loseSync();
      if (!this.motor) this.#recording.length = 0;
      if (board.motor(before) && !board.motor(pins) && board.byteReady()) {
        board.consume();
        cpu.signal("SO");
      }
    }
  }

  peek(address: number) {
    if (!via(address)) return this.machine.memory.read(address);
    const chip = address & 0x400 ? this.machine.controller : this.machine.serial;
    return chip.inspect(address & 15);
  }

  #transfer(address: number, store: boolean) {
    const provisional = this.#indexed.next(address, store);
    if (provisional !== undefined && via(provisional)) {
      this.#advance(this.#indexed.cycle - 2);
      this.machine.memory.read(provisional);
    }
    if (via(address)) this.#advance(this.#indexed.cycle - 1);
  }

  // Capture the shared IRQ level before the timer edge. The 6502 may
  // request an earlier poll after the instruction's final transfer.
  #advance(target: number) {
    const { serial, controller } = this.machine;
    let signalled = false;
    while (this.#period < target) {
      this.#period++;
      if (serial.irq() || controller.irq()) this.#interrupts |= 1 << this.#period;
      serial.cycle();
      controller.cycle();
      if (this.#changing) {
        if (--this.#changing % this.machine.board.changePhase() === 0) this.#inputs();
      } else if (this.#disk && this.motor && this.#rotate(this.#disk)) signalled = true;
    }
    return signalled;
  }

  readonly #sample: Cpu6502Sampler = clock => {
    this.#advance(clock);
    return { irq: !!(this.#interrupts & 1 << clock), nmi: false };
  };

  /** The drive debugger and the host can follow the same completed step. */
  observeSteps(observer: (record: Cpu6502SampledRecord) => void) {
    this.#observers.add(observer);
    return () => { this.#observers.delete(observer); };
  }

  step() {
    const previous = this.sectorWritten && this.#disk?.lastWrite;
    this.#indexed.begin();
    this.#period = this.#interrupts = 0;
    const step = this.machine.cpu.stepSampled(this.#sample);
    // SO may arrive after the processor's interrupt poll, on the last clock.
    const record = this.#advance(step.clocks) ? { ...step, after: this.machine.cpu.snapshot() } : step;
    this.machine.clock.advance(record.clocks);
    if (this.#signals.length) {
      for (const signal of this.#signals) this.channel?.observe(signal, record.before.pc);
      this.#signals.length = 0;
    }
    if (this.sectorWritten && this.#disk?.lastWrite && this.#disk.lastWrite !== previous) {
      this.sectorWritten(this.#disk.lastWrite, record);
    }
    for (const observe of this.#observers) observe(record);
    return record;
  }

  snapshot(): Drive1541Snapshot {
    return { ...this.machine.snapshot(), position: this.#position, disk: this.#disk?.snapshot() ?? null,
      ...(this.#changing && { changing: this.#changing }),
      ...(this.#recording.length > 0 && { recording: this.#recording.slice() }) };
  }
}
