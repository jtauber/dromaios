import { Cpu6502, type Cpu6502SampledRecord, type Cpu6502Sampler } from "../../../components/cpus/generated/6502-cpu.ts";
import { create6502Commodore1541 } from "../../generated/6502/commodore-1541.ts";
import { IndexedTransfers } from "../indexed-transfers.ts";
import type { RomImage } from "../../rom-image.ts";

type Hardware = ReturnType<typeof create6502Commodore1541>;
export type Drive1541Snapshot = ReturnType<Hardware["snapshot"]>;

const via = (address: number) => (address & 0x9800) === 0x1800;

/** The drive is a computer in its own right. Only the IEC pins cross the cable. */
export class Drive1541 {
  readonly machine: Hardware;
  trace?: (record: Cpu6502SampledRecord) => void;
  #period = 0;
  #interrupts = 0;
  readonly #indexed = new IndexedTransfers();
  readonly #receive?: (pins: number) => void;

  constructor(dos: RomImage, saved?: Drive1541Snapshot, receive?: (pins: number) => void) {
    this.#receive = receive;
    const machine = this.machine = create6502Commodore1541({ dos }, saved);
    const { serial, controller } = machine;
    if (!machine.dos.loaded) throw new Error("Missing Commodore 1541 DOS ROM.");
    machine.cpu = new Cpu6502({
      size: 0x10000,
      read: address => {
        this.#transfer(address, false);
        const byte = machine.memory.read(address);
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
      controller.inputs(0x11, 0xff);
      machine.reset();
      machine.clock.advance(6);
      serial.startCounters();
      controller.startCounters();
    } else {
      const { board } = machine;
      if (saved.serial.input_b !== board.drivePins(serial.driveB()) || saved.serial.ca1 !== board.attention() ||
          saved.serial.input_a !== 0xff || saved.controller.input_a !== 0x11 || saved.controller.input_b !== 0xff ||
          this.clock < 6) throw new RangeError("Invalid 1541 clock or VIA wiring.");
    }
  }

  get clock() { return this.machine.clock.ticks; }
  get computerPins() { return this.machine.board.computerPins(this.machine.serial.driveB()); }

  #connect() {
    const { serial, board } = this.machine;
    serial.inputs(0xff, board.drivePins(serial.driveB()));
    serial.ca1Input(board.attention());
    this.#receive?.(this.computerPins);
  }

  /** CIA2 can assert ATN independently of the drive instruction stream. */
  computer(port: number, direction: number) {
    this.machine.board.computer(port, direction);
    this.#connect();
  }

  write(address: number, value: number) {
    const { memory, board, controller, cpu } = this.machine;
    // Either ORB or DDRB can change a driver. Ignore mirrors and the other registers.
    const port = address & 0x9c0d;
    const spinning = port === 0x1c00 && board.motor(controller.driveB());
    memory.write(address, value);
    if (port === 0x1800) this.#connect();
    if (spinning && !board.motor(controller.driveB()) && board.byteReady()) {
      board.consume();
      cpu.signal("SO");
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
    while (this.#period < target) {
      this.#period++;
      if (serial.irq() || controller.irq()) this.#interrupts |= 1 << this.#period;
      serial.cycle();
      controller.cycle();
    }
  }

  readonly #sample: Cpu6502Sampler = clock => {
    this.#advance(clock);
    return { irq: !!(this.#interrupts & 1 << clock), nmi: false };
  };

  step() {
    this.#indexed.begin();
    this.#period = this.#interrupts = 0;
    const record = this.machine.cpu.stepSampled(this.#sample);
    this.#advance(record.clocks);
    this.machine.clock.advance(record.clocks);
    this.trace?.(record);
    return record;
  }

  snapshot(): Drive1541Snapshot { return this.machine.snapshot(); }
}
