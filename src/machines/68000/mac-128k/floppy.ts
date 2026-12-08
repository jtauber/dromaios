import { MacIwm, type MacIwmSnapshot } from "../../../components/devices/generated/mac-iwm.ts";
import type { MacVia } from "../../../components/devices/generated/mac-via.ts";
import { Sony400k, type Sony400kSnapshot } from "../../../components/devices/generated/sony-400k.ts";
import { Mac400kDisk, macSectorSpan } from "../../../components/devices/mac-400k-disk.ts";
import type { Ram } from "../../../components/memory/ram.ts";
import { checkUnsigned } from "../../../components/validation.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";

const viaHz = 783_360;
const clocksPerLine = 352;
export const macSoundSampleRate = viaHz * 10 / clocksPerLine;
// The ASG shifts this six-bit seed until its counter reaches $20.
const pulseWidth = Array.from({ length: 64 }, (_, code) => {
  if (!code) return 0;
  let state = code, width = 0;
  do {
    state = (state >> 1) | (((state ^ (state >> 1)) & 1) << 5);
    width++;
  } while (state !== 0x20);
  return width;
});

/** Ten dithered samples select one of 400 speed settings. Interpolate between
 * the midpoints of the Sony drive's specified 9.4% and 91% duty ranges. */
function spindleRpm(widths: number): number {
  const setting = Math.max(0, Math.min(399, widths - 11));
  const duty = setting / 419;
  return Math.round(342.5 + (duty - 0.094) * (702.5 - 342.5) / (0.91 - 0.094));
}

interface FloppyState {
  readonly controller: MacIwmSnapshot;
  readonly drive: Sony400kSnapshot;
  readonly disk: readonly number[] | null;
  readonly writable?: boolean;
  readonly tags?: readonly number[];
  readonly shifted?: readonly number[];
  readonly position: number;
  readonly tachPhase: number;
  readonly rpm: number;
  readonly line: number;
  readonly linePhase: number;
  readonly widths: number;
}
type StartupIwm = Pick<MacIwmSnapshot, "mode" | "motor" | "q6" | "q7">;

/** Wiring between the IWM, the internal Sony drive and the board's PWM speed output. */
export class MacFloppy {
  readonly size = 32; // Sixteen IWM switches under each level of VIA PA5 (SEL).
  readonly #controller: MacIwm;
  readonly #drive: Sony400k;
  #disk: Mac400kDisk | null = null;
  #shifted: number[] = [];
  #position = 0;
  #tachPhase = 0;
  #rpm = spindleRpm(0);
  #line = 0;
  #linePhase = 0;
  #widths = 0;

  constructor(state?: FloppyState | StartupIwm) {
    if (state === undefined || "mode" in state) {
      if (state) checkMachineSnapshot(state, ["mode", "motor", "q6", "q7"]);
      this.#controller = new MacIwm(state ? { ...state, phase: 0, strobe: false, external: false } : undefined);
      this.#drive = new Sony400k();
      return;
    }
    const { writable = false, tags, shifted = [], ...original } = state;
    checkMachineSnapshot(original, ["controller", "drive", "disk", "position", "tachPhase", "rpm", "line", "linePhase", "widths"]);
    this.#controller = new MacIwm(state.controller);
    this.#drive = new Sony400k(state.drive);
    if (state.disk !== null) this.#disk = new Mac400kDisk(state.disk, { writable, tags });
    else if (writable !== false || tags !== undefined) throw new TypeError("Disk write state requires a mounted disk.");
    if (!Array.isArray(shifted) || shifted.length > macSectorSpan + 1
      || (shifted.length && !(writable && this.#controller.writeGate() && this.#drive.spinning() && this.#controller.phases() === 4))) {
      throw new TypeError("Invalid pending Macintosh write field.");
    }
    for (const byte of shifted) checkUnsigned("Macintosh write byte", byte, 255);
    this.#shifted = [...shifted];
    checkUnsigned("Disk position", state.position, this.#disk ? this.#disk.trackLength(this.#drive.cylinder()) - 1 : 0);
    checkUnsigned("Tachometer phase", state.tachPhase, viaHz - 1);
    checkUnsigned("Spindle RPM", state.rpm, spindleRpm(10 * 63));
    if (state.rpm < spindleRpm(0)) throw new RangeError("Invalid spindle speed.");
    checkUnsigned("Sound buffer row", state.line, 369);
    checkUnsigned("Scanline phase", state.linePhase, clocksPerLine - 1);
    checkUnsigned("Accumulated pulse widths", state.widths, (state.line % 10) * 63);
    if (this.#drive.spinning() && (!this.#disk || !this.#controller.internalDrive())) throw new RangeError("Invalid spinning drive.");
    this.#position = state.position;
    this.#tachPhase = state.tachPhase;
    this.#rpm = state.rpm;
    this.#line = state.line;
    this.#linePhase = state.linePhase;
    this.#widths = state.widths;
  }

  snapshot(): FloppyState {
    const tags = this.#disk?.snapshotTags();
    return { controller: this.#controller.snapshot(), drive: this.#drive.snapshot(), disk: this.#disk?.snapshot() ?? null,
      ...(this.#disk?.writable && { writable: true }), ...(tags && { tags }),
      ...(this.#shifted.length && { shifted: [...this.#shifted] }),
      position: this.#position, tachPhase: this.#tachPhase, rpm: this.#rpm, line: this.#line,
      linePhase: this.#linePhase, widths: this.#widths };
  }

  mount(bytes: Uint8Array, { writable = false } = {}): void {
    this.insert(new Mac400kDisk(bytes, { writable }));
  }

  get disk(): Mac400kDisk | null { return this.#disk; }

  insert(disk: Mac400kDisk): void {
    this.#disk = disk;
    this.#shifted = [];
    this.#position = 0;
    this.#drive.reset();
  }

  /** Export committed payload bytes in raw block order. The mounted copy retains its own storage. */
  exportImage(): Uint8Array<ArrayBuffer> {
    if (!this.#disk) throw new Error("No disk in the Macintosh drive.");
    return this.#disk.exportImage();
  }

  eject(): void {
    this.#disk = null;
    this.#shifted = [];
    this.#position = 0;
    this.#drive.reset();
  }

  reset(): void {
    this.#shifted = [];
    this.#controller.reset();
    this.#drive.reset();
  }

  /** One VIA clock. At each scanline fetch, return the address of the sound/speed word. */
  advance(ram: Ram, via: MacVia): number | undefined {
    let soundAddress: number | undefined;
    this.#linePhase += 10;
    if (this.#linePhase >= clocksPerLine) {
      this.#linePhase -= clocksPerLine;
      soundAddress = via.speedBuffer() + 2 * this.#line;
      this.#widths += pulseWidth[ram.read(soundAddress + 1) & 63]!;
      this.#line = (this.#line + 1) % 370;
      if (this.#line % 10 === 0) {
        this.#rpm = spindleRpm(this.#widths);
        this.#widths = 0;
      }
    }
    if (this.#drive.spinning()) this.#tachPhase = (this.#tachPhase + this.#rpm) % viaHz;
    return soundAddress;
  }

  #updateDrive(strobe: boolean, sel: boolean): void {
    if (!this.#controller.internalDrive()) {
      this.#drive.reset();
    } else if (strobe && !this.#controller.strobe() && !sel) {
      const track = this.#drive.cylinder();
      this.#drive.command(this.#controller.phases(), this.#disk !== null);
      if (this.#drive.cylinder() !== track) {
        this.#shifted = [];
        this.#position = 0;
      }
    }
    if (this.#shifted.length) {
      if (!this.#lowerHead(sel)) this.#shifted = [];
      else if (!this.#controller.writeGate()) {
        const track = this.#drive.cylinder(), length = this.#disk!.trackLength(track);
        const start = (length + this.#position - this.#shifted.length) % length;
        this.#disk!.writeDataField(track, start, this.#shifted);
        this.#shifted = [];
      }
    }
  }

  #lowerHead(sel: boolean): boolean {
    return this.#drive.spinning() && !sel && this.#controller.phases() === 4;
  }

  #advanceByte(track: number): void {
    this.#position = (this.#position + 1) % this.#disk!.trackLength(track);
  }

  read(address: number): number {
    checkUnsigned("Floppy register", address, this.size - 1);
    const sel = address >= 16, strobe = this.#controller.strobe();
    const status = this.#controller.read(address & 15);
    this.#updateDrive(strobe, sel);
    if (this.#controller.statusSelected()) {
      const sense = this.#controller.internalDrive()
        ? this.#drive.sense(this.#controller.phases(), sel, this.#disk !== null, this.#disk?.writable ?? false, this.#tachPhase < viaHz / 2)
        : Boolean(status & 0x20); // Enabled external connector floats high.
      return status | (sense ? 0x80 : 0);
    }
    if (this.#disk && this.#lowerHead(sel) && this.#controller.dataSelected()) {
      const track = this.#drive.cylinder();
      const byte = this.#disk.read(track, this.#position);
      this.#advanceByte(track);
      return byte;
    }
    return status;
  }

  write(address: number, value: number): void {
    checkUnsigned("Floppy register", address, this.size - 1);
    const strobe = this.#controller.strobe();
    this.#controller.write(address & 15, value);
    const sel = address >= 16;
    this.#updateDrive(strobe, sel);
    if (this.#disk && this.#controller.writeDataSelected() && this.#lowerHead(sel)) {
      // Retain one extra byte to distinguish an oversized burst from a full sector.
      if (this.#disk.writable && this.#shifted.length <= macSectorSpan) this.#shifted.push(value);
      this.#advanceByte(this.#drive.cylinder());
    }
  }
}
