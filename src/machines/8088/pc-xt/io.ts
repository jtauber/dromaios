import { I8259a } from "../../../components/devices/generated/i8259a.ts";
import type { I8259aSnapshot } from "../../../components/devices/generated/i8259a.ts";
import { I8255a } from "../../../components/devices/generated/i8255a.ts";
import type { I8255aSnapshot } from "../../../components/devices/generated/i8255a.ts";
import { IbmXtKeyboard } from "../../../components/devices/generated/ibm-xt-keyboard.ts";
import type { IbmXtKeyboardSnapshot } from "../../../components/devices/generated/ibm-xt-keyboard.ts";
import { I8253 } from "../../../components/devices/i8253.ts";
import type { I8253Snapshot } from "../../../components/devices/i8253.ts";
import { I8237a } from "../../../components/devices/generated/i8237a.ts";
import type { I8237aSnapshot } from "../../../components/devices/generated/i8237a.ts";
import { IbmXtSystemControl } from "../../../components/devices/generated/ibm-xt-system-control.ts";
import type { IbmXtSystemControlSnapshot } from "../../../components/devices/generated/ibm-xt-system-control.ts";
import { IbmXtDiskette } from "../../../components/devices/generated/ibm-xt-diskette.ts";
import type { IbmXtDisketteSnapshot } from "../../../components/devices/generated/ibm-xt-diskette.ts";
import { XtDisketteImage } from "./diskette-image.ts";
import { XtFixedDisk } from "./fixed-disk.ts";
import { XtSerial, type XtSerialSnapshot } from "./serial.ts";
import type { XtFixedDiskSnapshot } from "./fixed-disk.ts";
import { XtClock } from "./clock.ts";
import type { XtClockSnapshot } from "./clock.ts";
import type { ByteMemoryConnection, MemoryConnection } from "../../../components/memory/connection.ts";
import { checkUnsigned } from "../../../components/validation.ts";

export { xtDisketteSize } from "./diskette-image.ts";

export interface XtDisketteTransfer {
  readonly channel: 2;
  readonly address: number;
  readonly value: number;
  readonly direction: "disk-to-memory" | "memory-to-disk";
  /** Offset into the image, or into the CHRN table for Format Track. */
  readonly offset: number;
  readonly formatId?: true;
  readonly terminal: boolean;
  readonly oscillatorTicks: number;
}
export type XtFixedDiskTransfer = Omit<XtDisketteTransfer, "channel" | "formatId"> & {
  readonly channel: 3;
  readonly bufferOnly: boolean;
};
type XtDmaTransfer = XtDisketteTransfer | XtFixedDiskTransfer | {
  readonly channel: 0; readonly address: number; readonly value?: undefined; readonly oscillatorTicks: number;
};

export interface XtDisketteAccess {
  readonly kind: "read" | "write" | "control";
  readonly value: number;
  readonly before: IbmXtDisketteSnapshot;
  readonly after: IbmXtDisketteSnapshot;
}

export interface XtIoSnapshot {
  readonly pic: I8259aSnapshot;
  readonly intrRaisedDuringCpu: boolean;
  readonly ppi: I8255aSnapshot;
  readonly keyboard: IbmXtKeyboardSnapshot;
  readonly serial?: XtSerialSnapshot; // Absent in checkpoints from before COM1.
  readonly equipmentSwitches: number;
  readonly pit: I8253Snapshot;
  readonly clock: XtClockSnapshot;
  readonly dma: I8237aSnapshot;
  readonly refreshPending: boolean;
  readonly system: IbmXtSystemControlSnapshot;
  readonly diskette: IbmXtDisketteSnapshot;
  readonly diskettePage: number;
  readonly disketteImage: readonly number[] | null;
}

/** Empty-drive checkpoints used a two-byte result queue and had no DMA page or media. */
function restoreDiskette(state: XtIoSnapshot): IbmXtDiskette {
  const controller = state.diskette;
  if (!Object.hasOwn(state, "disketteImage") && !Object.hasOwn(state, "diskettePage")
    && "result" in controller && "result_pcn" in controller && !Object.hasOwn(controller, "results")) {
    return new IbmXtDiskette({ ...controller, media: false, writable: false, byte_offset: 0, byte_us: 0, result_index: 0,
      results: [controller.result as number, controller.result_pcn as number, 0, 0, 0, 0, 0, 0] });
  }
  checkUnsigned("XT diskette DMA page", state.diskettePage, 15);
  if (controller.media !== (state.disketteImage !== null) || state.disketteImage === undefined) {
    throw new RangeError("XT diskette image does not match the drive.");
  }
  // Earlier mounted-disk checkpoints predate writable media.
  return new IbmXtDiskette(Object.hasOwn(controller, "writable") ? controller : { ...controller, writable: false });
}

type XtReadPort = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 13 | 0x20 | 0x21 | 0x40 | 0x41 | 0x42 | 0x60 | 0x61 | 0x62 | 0xf4 | 0xf5
  | 0xf8 | 0xf9 | 0xfa | 0xfb | 0xfc | 0xfd | 0xfe | 0xff;

/** XT device wiring, driven by explicit oscillator intervals and bus grants. */
abstract class XtBoardIo implements MemoryConnection {
  readonly #pic: I8259a;
  #intrRaisedDuringCpu: boolean;
  readonly #ppi: I8255a;
  readonly #keyboard: IbmXtKeyboard;
  readonly #serial: XtSerial;
  #equipmentSwitches: number;
  readonly #pit: I8253;
  readonly #clock: XtClock;
  readonly #dma: I8237a;
  #refreshPending: boolean;
  #refreshOutput: boolean;
  readonly #system: IbmXtSystemControl;
  readonly #diskette: IbmXtDiskette;
  #diskettePage: number;
  #disketteImage: XtDisketteImage | null;
  readonly #disketteObservers = new Set<(access: XtDisketteAccess) => void>();
  readonly #speakerObservers = new Set<(ticks: number, level: boolean) => void>();
  #observedSpeakerLevel = false;

  readonly #fixed?: XtFixedDisk;

  protected constructor(state?: XtIoSnapshot, fixed?: XtFixedDisk) {
    this.#fixed = fixed;
    if (state !== undefined && (!state.pic || !state.ppi || !state.keyboard || !state.pit || !state.clock || !state.dma || !state.system || !state.diskette
      || typeof state.refreshPending !== "boolean" || typeof state.intrRaisedDuringCpu !== "boolean")) {
      throw new TypeError("XT I/O state requires the board devices, clock, refresh latch, and INTR sample.");
    }
    this.#pic = new I8259a(state?.pic);
    this.#intrRaisedDuringCpu = state?.intrRaisedDuringCpu ?? false;
    this.#ppi = new I8255a(state?.ppi);
    this.#keyboard = new IbmXtKeyboard(state?.keyboard);
    this.#serial = new XtSerial(state?.serial);
    // 256 KiB planar RAM, no 8087, 80-column colour, one drive, no POST loop.
    this.#equipmentSwitches = state === undefined ? 0x2d : state.equipmentSwitches;
    this.#pit = new I8253(state?.pit);
    this.#clock = new XtClock(state?.clock);
    this.#dma = new I8237a(state?.dma);
    this.#refreshPending = state?.refreshPending ?? false;
    this.#refreshOutput = this.#pit.output(1);
    this.#system = new IbmXtSystemControl(state?.system);
    this.#diskette = state ? restoreDiskette(state) : new IbmXtDiskette();
    this.#diskettePage = state?.diskettePage ?? 0;
    this.#disketteImage = state?.disketteImage == null ? null : new XtDisketteImage(state.disketteImage);
    checkUnsigned("XT equipment switches", this.#equipmentSwitches, 0xff);
    if (state !== undefined) {
      const pins = this.#ppi.driveB();
      if (state.keyboard.clock_high !== Boolean(pins & 0x40) || state.keyboard.clear !== Boolean(pins & 0x80)
        || state.ppi.input_a !== this.#keyboard.data() || state.ppi.input_b !== 0xff
        || state.ppi.input_c !== this.#portCInputs() || Boolean(state.pic.levels & 2) !== this.#keyboard.irq()
        || Boolean(state.pic.levels & 1) !== this.#pit.output(0)
        || Boolean(state.pic.levels & 0x10) !== this.#serial.irq
        || Boolean(state.pic.levels & 0x40) !== this.#diskette.irq()
        || (fixed && Boolean(state.pic.levels & 0x20) !== fixed.controller.irq())
        || state.dma.levels !== (Number(state.refreshPending) | (this.#diskette.dreq() ? 4 : 0) | (fixed?.controller.dreq() ? 8 : 0))
        || state.system.control !== pins
        || !state.pit.channels[0].gate || !state.pit.channels[1].gate
        || state.pit.channels[2].gate !== Boolean(pins & 1)) {
        throw new RangeError("Stored device inputs do not match the XT wiring.");
      }
    }
    this.updateWiring();
  }

  get size(): number { return 0x100; }
  get irq(): boolean { return this.#pic.irq(); }
  get nmiPending(): boolean { return this.#system.nmiPending(); }
  get keyboardPending(): boolean { return this.#keyboard.irq(); }
  get keyboardSelfTesting(): boolean { return this.#keyboard.selfTesting(); }
  get keyboardData(): number { return this.#keyboard.data(); }
  get mousePowered(): boolean { return this.#serial.powered; }
  moveMouse(dx: number, dy: number, buttons: number): void { this.#serial.move(dx, dy, buttons); }
  serialState() { return this.#serial.inspect(); }
  get timer2Gate(): boolean { return Boolean(this.#ppi.driveB() & 1); }
  get speakerData(): boolean { return Boolean(this.#ppi.driveB() & 2); }
  get speakerLevel(): boolean { return this.speakerData && this.#pit.output(2); }
  get disketteMotorOn(): boolean { return this.#diskette.motorOn(); }
  get disketteWritable(): boolean { return this.#diskette.writable(); }
  get refreshOutput(): boolean { return this.#pit.output(1); }
  get oscillatorTicks(): number { return this.#clock.ticks; }
  get clock(): Pick<XtClock, "ticks" | "hertz"> { return this.#clock; }

  /** Detached interrupt inspection; no port read, acknowledge, or disk-image copy. */
  interruptState() {
    return { pic: this.#pic.snapshot(), vector: this.#pic.irq() ? this.#pic.vector() : null,
      intrRaisedDuringCpu: this.#intrRaisedDuringCpu, nmiPending: this.nmiPending };
  }

  /** Observe settled speaker transitions, including PIT edges inside a CPU interval. */
  observeSpeaker(observer: (ticks: number, level: boolean) => void): () => void {
    if (!this.#speakerObservers.size) this.#observedSpeakerLevel = this.speakerLevel;
    this.#speakerObservers.add(observer);
    return () => { this.#speakerObservers.delete(observer); };
  }

  /** Observe controller data/control transfers without issuing additional guest reads. */
  observeDiskette(observer: (access: XtDisketteAccess) => void): () => void {
    this.#disketteObservers.add(observer);
    return () => { this.#disketteObservers.delete(observer); };
  }

  #disketteAccess<T>(kind: XtDisketteAccess["kind"], value: number, transfer: () => T): T {
    if (!this.#disketteObservers.size) return transfer();
    const before = this.#diskette.snapshot(), result = transfer(), after = this.#diskette.snapshot();
    const access = { kind, value: typeof result === "number" ? result : value, before, after };
    for (const observer of this.#disketteObservers) observer(access);
    return result;
  }

  /** A request raised by the CPU's own bus transfer misses that instruction's INTR sample. */
  runCpuBoundary<T>(execute: (intr: boolean) => T): T {
    const before = this.irq;
    const result = execute(before && !this.#intrRaisedDuringCpu);
    // Devices do not advance until after this boundary. A new INT here came from the bus.
    this.#intrRaisedDuringCpu = !before && this.irq;
    return result;
  }

  snapshot(): XtIoSnapshot {
    return { pic: this.#pic.snapshot(), intrRaisedDuringCpu: this.#intrRaisedDuringCpu,
      ppi: this.#ppi.snapshot(), keyboard: this.#keyboard.snapshot(), serial: this.#serial.snapshot(),
      equipmentSwitches: this.#equipmentSwitches, pit: this.#pit.snapshot(), clock: this.#clock.snapshot(),
      dma: this.#dma.snapshot(), refreshPending: this.#refreshPending, system: this.#system.snapshot(),
      diskette: this.#diskette.snapshot(), diskettePage: this.#diskettePage, disketteImage: this.#disketteImage?.snapshot() ?? null };
  }

  read(address: XtReadPort): number;
  read(address: number): number | "bus-error";
  read(address: number): number | "bus-error" {
    checkUnsigned("XT I/O offset", address, 0xff);
    if (address < 0x10) return this.#dma.read(address);
    if (address === 0x20 || address === 0x21) return this.#pic.read(address - 0x20);
    if (address >= 0x40 && address <= 0x43) return this.#pit.read(address - 0x40);
    if (address >= 0x60 && address <= 0x63) return this.#ppi.read(address - 0x60);
    if (this.#fixed && address >= 0xd0 && address <= 0xd2) {
      const byte = this.#fixed.controller.read(address - 0xd0);
      this.updateWiring();
      return byte;
    }
    if (address === 0xf4) return this.#diskette.read(2);
    if (address === 0xf5) return this.#disketteAccess("read", 0, () => this.#diskette.read(3));
    if (address >= 0xf8) {
      const byte = this.#serial.read(address - 0xf8);
      this.#pic.setLine(4, this.#serial.irq);
      return byte;
    }
    return "bus-error";
  }

  write(address: number, value: number): void | "bus-error" {
    checkUnsigned("XT I/O offset", address, 0xff);
    checkUnsigned("XT I/O byte", value, 0xff);
    if (address < 0x10) this.#dma.write(address, value);
    else if (address === 0x20 || address === 0x21) this.#pic.write(address - 0x20, value);
    else if (address >= 0x40 && address <= 0x43) this.#pit.write(address - 0x40, value);
    else if (address >= 0x60 && address <= 0x63) this.#ppi.write(address - 0x60, value);
    else if (address === 0x81) this.#diskettePage = value & 0x0f;
    else if (this.#fixed && address === 0x82) this.#fixed.page = value & 0x0f;
    else if (this.#fixed && address >= 0xd0 && address <= 0xd3) this.#fixed.controller.write(address - 0xd0, value);
    else if (address === 0xa0) this.#system.write(0, value);
    else if (address >= 0xf8) {
      this.#serial.write(address - 0xf8, value);
      this.#pic.setLine(4, this.#serial.irq);
    }
    else if (address === 0xf2 || address === 0xf5) this.#disketteAccess(address === 0xf2 ? "control" : "write", value, () => this.#diskette.write(address - 0xf2, value));
    else return "bus-error";
    this.updateWiring();
  }

  /** Insert a private copy of a raw disk (write-protected by default), or eject it. Validate a replacement before removing the old disk. */
  setDiskette(bytes: Uint8Array | readonly number[] | null, { writable = false } = {}): void {
    if (typeof writable !== "boolean") throw new TypeError("XT diskette write permission must be Boolean.");
    const image = bytes === null ? null : new XtDisketteImage(bytes);
    if (this.#disketteImage !== null) this.#diskette.setMedia(false);
    this.#disketteImage = image;
    if (image !== null) this.#diskette.mountMedia(true, writable);
    this.updateWiring();
  }

  /** Return the current raw sectors in a detached buffer suitable for a .img file. */
  exportDiskette(): Uint8Array<ArrayBuffer> {
    if (!this.#disketteImage) throw new Error("Drive A is empty.");
    return Uint8Array.from(this.#disketteImage.snapshot());
  }

  /** Immutable current media for paused inspectors; later guest writes use a private copy. No device access. */
  inspectDiskette(): readonly number[] | null {
    return this.#disketteImage?.snapshot() ?? null;
  }

  /** Called only from the CPU's accepted INTR callback. */
  acknowledge(): number {
    const vector = this.#pic.vector();
    this.#pic.acknowledge();
    return vector;
  }

  acknowledgeNmi(): void { this.#system.acknowledgeNmi(); }

  setCheckErrors(parity: boolean, channel: boolean): void {
    this.#system.setErrors(parity, channel);
    this.updateWiring();
  }

  offerScanCode(byte: number): boolean {
    const accepted = this.#keyboard.offer(byte);
    this.updateWiring();
    return accepted;
  }

  setInterruptLine(line: number, high: boolean): void {
    checkUnsigned("XT interrupt line", line, 7);
    if (line < 2 || line === 6) throw new RangeError("IRQ0/IRQ1/IRQ6 belong to the XT timer, keyboard receiver, and diskette adapter.");
    if (line === 5 && this.#fixed) throw new RangeError("IRQ5 belongs to the XT fixed disk adapter.");
    if (line === 4) throw new RangeError("IRQ4 belongs to COM1.");
    this.#pic.setLine(line, high);
  }

  setEquipmentSwitches(value: number): void {
    checkUnsigned("XT equipment switches", value, 0xff);
    this.#equipmentSwitches = value;
    this.updateWiring();
  }

  /** Advance devices only, from an explicit interval or a completed timed CPU boundary. */
  advanceOscillatorTicks(ticks: number): void {
    this.#advance(ticks, false);
  }

  /** A refresh-only caller supplies no memory bus and cannot grant peripheral DMA. */
  serviceRefresh(): { readonly address: number; readonly oscillatorTicks: number } | undefined {
    const grant = this.serviceDma();
    return grant && { address: grant.address, oscillatorTicks: grant.oscillatorTicks };
  }

  /** Detached controller registers, without copying media or consuming status/result ports. */
  disketteState() {
    return { dma: this.#dma.snapshot(), page: this.#diskettePage, diskette: this.#diskette.snapshot(),
      status: this.#diskette.status(), dreq: this.#diskette.dreq(), irq: this.#diskette.irq() };
  }

  /** Grant one single-mode transfer. Refresh precedes diskette, then fixed disk. */
  serviceDma(memory?: ByteMemoryConnection): XtDmaTransfer | undefined {
    const request = this.#dma.pending();
    if (!request) return undefined;
    const refresh = request === 1;
    const oscillatorTicks = refresh ? 12 : 15; // Four CPU clocks for refresh, five for a peripheral.
    if (!Number.isSafeInteger(this.#clock.ticks + oscillatorTicks)) throw new RangeError("XT elapsed time exceeds its exact range.");
    let address = this.#dma.transferAddress();
    let transfer: XtDmaTransfer;
    if (refresh) {
      if (!this.#dma.transferReady() || !this.#dma.readTransfer()) {
        throw new RangeError("XT refresh supports only channel-0 single reads.");
      }
      transfer = { channel: 0, address, oscillatorTicks };
    } else {
      const fixed = request === 8 ? this.#fixed : undefined;
      const controller = fixed?.controller ?? this.#diskette;
      const image = fixed ?? this.#disketteImage;
      const writing = controller.writing();
      const directionMatches = writing ? this.#dma.readTransfer() : this.#dma.writeTransfer();
      const channel = fixed ? 3 : 2;
      if (request !== 1 << channel || !image || !memory || !this.#dma.transferReady() || !directionMatches) {
        throw new RangeError(`XT disk DMA requires the memory bus and channel ${channel} in the command's transfer direction.`);
      }
      address |= (fixed?.page ?? this.#diskettePage) << 16;
      const terminal = this.#dma.terminalTransfer();
      if (image instanceof XtDisketteImage && this.#diskette.formatting()) {
        const value = memory.read(address), offset = this.#diskette.formatIndex();
        if (this.#diskette.completesFormatId(value)) {
          image.fillSector(this.#diskette.mediaOffset(), this.#diskette.formatFill());
        }
        this.#diskette.acknowledgeFormat(value, terminal);
        transfer = { channel: 2, address, value, direction: "memory-to-disk", formatId: true, offset, terminal, oscillatorTicks };
      } else {
        const offset = controller.mediaOffset();
        let value: number;
        if (writing) {
          value = memory.read(address);
          image.write(offset, value, terminal);
        } else {
          value = image.read(offset);
          memory.write(address, value);
        }
        const byte = { address, value, direction: writing ? "memory-to-disk" : "disk-to-memory", offset, terminal, oscillatorTicks } as const;
        transfer = fixed ? { ...byte, channel: 3, bufferOnly: fixed.controller.bufferOnly() } : { ...byte, channel: 2 };
        controller.acknowledgeByte(terminal);
      }
    }
    this.#dma.completeTransfer();
    this.updateWiring(refresh);
    this.#advance(oscillatorTicks, refresh);
    return transfer;
  }

  #advance(ticks: number, refreshAcknowledged: boolean): void {
    this.#clock.advance(ticks, (microseconds, pitClock) => {
      this.#keyboard.advanceMicroseconds(microseconds);
      if (microseconds && this.#serial.active && this.#serial.advanceMicrosecond()) this.#pic.setLine(4, this.#serial.irq);
      this.#diskette.advanceMicroseconds(microseconds);
      this.#fixed?.controller.advanceMicroseconds(microseconds);
      if (pitClock) for (let channel = 0; channel < 3; channel++) this.#pit.clock(channel);
      this.updateWiring(refreshAcknowledged);
    });
  }

  reset(): void {
    this.#pit.reset(); this.#clock.reset();
    this.#pic.reset(); this.#intrRaisedDuringCpu = false; this.#ppi.reset(); this.#keyboard.reset();
    this.#serial.reset(); this.#pic.setLine(4, false);
    this.#dma.reset(); this.#refreshPending = false; this.#refreshOutput = false;
    this.#system.reset();
    this.#diskettePage = 0;
    this.#diskette.reset();
    this.#fixed?.reset();
    this.updateWiring();
  }

  #portCInputs(): number {
    const switches = this.#ppi.driveB() & 8 ? this.#equipmentSwitches >>> 4 : this.#equipmentSwitches & 0xf;
    // PC4 is spare (modelled low); PC6/PC7 carry the check latches.
    return switches | (this.#pit.output(2) ? 0x20 : 0) | this.#system.status();
  }

  protected updateWiring(refreshAcknowledged = false): void {
    const pins = this.#ppi.driveB();
    this.#pit.setGate(0, true); this.#pit.setGate(1, true); this.#pit.setGate(2, Boolean(pins & 1));
    this.#keyboard.setControl(Boolean(pins & 0x40), Boolean(pins & 0x80));
    this.#system.setControl(pins);
    this.#ppi.setPortInputs(this.#keyboard.data(), 0xff, this.#portCInputs());
    this.#pic.setLine(0, this.#pit.output(0));
    this.#pic.setLine(1, this.#keyboard.irq());
    if (this.#fixed) this.#pic.setLine(5, this.#fixed.controller.irq());
    this.#pic.setLine(6, this.#diskette.irq());
    const refresh = this.#pit.output(1);
    // U73 (74LS74): OUT1 rising clocks in 1; active-low DACK0 holds CLEAR.
    if (refreshAcknowledged) this.#refreshPending = false;
    else if (refresh && !this.#refreshOutput) this.#refreshPending = true;
    this.#refreshOutput = refresh;
    this.#dma.setRequests(this.#refreshPending, false, this.#disketteImage !== null && this.#diskette.dreq(),
      this.#fixed?.controller.dreq() ?? false);
    if (this.#speakerObservers.size) {
      const level = this.speakerLevel;
      if (level !== this.#observedSpeakerLevel) {
        this.#observedSpeakerLevel = level;
        for (const observer of this.#speakerObservers) observer(this.#clock.ticks, level);
      }
    }
  }
}

export class XtIo extends XtBoardIo {
  constructor(state?: XtIoSnapshot) { super(state); }
  forNextBoundary(): XtIo { return new XtIo(this.snapshot()); }
}

interface XtFixedIoSnapshot extends XtIoSnapshot { readonly fixedDisk: XtFixedDiskSnapshot }

export class XtFixedIo extends XtBoardIo {
  readonly #drive: XtFixedDisk;

  constructor(state?: XtFixedIoSnapshot) {
    if (state && !state.fixedDisk) throw new TypeError("XT fixed disk adapter state required.");
    const drive = new XtFixedDisk(state?.fixedDisk);
    super(state, drive);
    this.#drive = drive;
  }

  override read(address: XtReadPort | 0xd0 | 0xd1 | 0xd2): number;
  override read(address: number): number | "bus-error";
  override read(address: number) { return super.read(address); }

  override snapshot(): XtFixedIoSnapshot { return { ...super.snapshot(), fixedDisk: this.#drive.snapshot() }; }
  /** Preview grants DMA once, before the CPU. Without DREQ3 only the PIC's captured IRQ5 can affect this boundary. */
  forNextBoundary(): XtIo {
    return this.#drive.controller.dreq() ? new XtFixedIo(this.snapshot()) : new XtIo(super.snapshot());
  }
  setFixedDisk(bytes: Uint8Array | null): void {
    this.#drive.mount(bytes);
    this.updateWiring();
  }
  exportFixedDisk(): Uint8Array | null { return this.#drive.export(); }
  inspectFixedDisk() { return this.#drive.inspect(); }
  fixedDiskState() {
    const { controller, page } = this.#drive;
    return { page, controller: controller.snapshot(), status: controller.status(), irq: controller.irq(), dreq: controller.dreq() };
  }
}
