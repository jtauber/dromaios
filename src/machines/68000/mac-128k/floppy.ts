import { MacIwm, type MacIwmSnapshot } from "../../../components/devices/generated/mac-iwm.ts";
import { Sony400k, type Sony400kSnapshot } from "../../../components/devices/generated/sony-400k.ts";
import { Mac400kDisk, macSectorSpan } from "../../../components/devices/mac-400k-disk.ts";
import { checkUnsigned } from "../../../components/validation.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";
import { macViaHz } from "./timing.ts";

const minimumEjectPeriods = Math.ceil(new Sony400k().minimumEjectMs() * macViaHz / 1000);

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

export type MacDrive = "internal" | "external";

interface DriveState {
  readonly drive: Sony400kSnapshot;
  readonly disk: readonly number[] | null;
  readonly writable?: boolean;
  readonly tags?: readonly number[];
  readonly shifted?: readonly number[];
  readonly ejectPeriods?: number;
  readonly position: number;
  readonly tachPhase: number;
}

// Retain the original checkpoint fields for the internal drive. No external state means no drive attached.
interface FloppyState extends DriveState {
  readonly controller: MacIwmSnapshot;
  readonly external?: DriveState;
  readonly rpm: number;
  readonly widths: number;
}
export type StartupIwm = Pick<MacIwmSnapshot, "mode" | "motor" | "q6" | "q7">;

/** Each connector has its own mechanics, circular byte stream and unfinished write field. */
class Drive {
  readonly #sony: Sony400k;
  #disk: Mac400kDisk | null = null;
  #shifted: number[] = [];
  #position = 0;
  #tachPhase = 0;
  #ejectPeriods?: number;

  constructor(saved?: { state: DriveState; enabled: boolean; controller: MacIwm }) {
    if (!saved) {
      this.#sony = new Sony400k();
      return;
    }
    const { state, enabled, controller } = saved;
    const { writable = false, tags, shifted = [], ejectPeriods, ...original } = state;
    checkMachineSnapshot(original, ["drive", "disk", "position", "tachPhase"]);
    this.#sony = new Sony400k(state.drive);
    if (state.disk !== null) this.#disk = new Mac400kDisk(state.disk, { writable, tags });
    else if (writable !== false || tags !== undefined) throw new TypeError("Disk write state requires a mounted disk.");
    if (this.#sony.spinning() && (!this.#disk || !enabled)) throw new RangeError("Invalid spinning drive.");
    if (ejectPeriods !== undefined) {
      checkUnsigned("Eject pulse duration", ejectPeriods, minimumEjectPeriods);
      if (!this.#disk || !enabled || !controller.strobe() || !this.#sony.ejectSignal(controller.phases(), false)) {
        throw new RangeError("Invalid Macintosh eject pulse.");
      }
      this.#ejectPeriods = ejectPeriods;
    }
    if (!Array.isArray(shifted) || shifted.length > macSectorSpan + 1
      || (shifted.length && !(writable && controller.writeGate() && this.#sony.spinning() && controller.phases() === 4))) {
      throw new TypeError("Invalid pending Macintosh write field.");
    }
    for (const byte of shifted) checkUnsigned("Macintosh write byte", byte, 255);
    this.#shifted = [...shifted];
    checkUnsigned("Disk position", state.position, this.#disk ? this.#disk.trackLength(this.#sony.cylinder()) - 1 : 0);
    checkUnsigned("Tachometer phase", state.tachPhase, macViaHz - 1);
    this.#position = state.position;
    this.#tachPhase = state.tachPhase;
  }

  snapshot(): DriveState {
    const tags = this.#disk?.snapshotTags();
    return { drive: this.#sony.snapshot(), disk: this.#disk?.snapshot() ?? null,
      ...(this.#disk?.writable && { writable: true }), ...(tags && { tags }),
      ...(this.#shifted.length && { shifted: [...this.#shifted] }),
      ...(this.#ejectPeriods !== undefined && { ejectPeriods: this.#ejectPeriods }),
      position: this.#position, tachPhase: this.#tachPhase };
  }

  get disk(): Mac400kDisk | null { return this.#disk; }

  setDisk(disk: Mac400kDisk | null): void {
    this.#disk = disk;
    this.#position = 0;
    this.disable();
  }

  disable(): void {
    this.#ejectPeriods = undefined;
    this.#shifted = [];
    this.#sony.reset();
  }

  tick(rpm: number, sel: boolean): void {
    if (this.#sony.spinning()) this.#tachPhase = (this.#tachPhase + rpm) % macViaHz;
    if (this.#ejectPeriods !== undefined) {
      if (sel) this.#ejectPeriods = undefined;
      else if (this.#ejectPeriods < minimumEjectPeriods) this.#ejectPeriods++;
    }
  }

  sense(phases: number, sel: boolean): boolean {
    return this.#sony.sense(phases, sel, this.#disk !== null, this.#disk?.writable ?? false, this.#tachPhase < macViaHz / 2);
  }

  strobe(phases: number, sel: boolean, high: boolean): void {
    const eject = this.#disk && this.#sony.ejectSignal(phases, sel);
    if (high) {
      if (eject) this.#ejectPeriods ??= 0;
      else this.#ejectPeriods = undefined;
      return;
    }
    const held = this.#ejectPeriods;
    this.#ejectPeriods = undefined;
    if (sel) return;
    if (eject && held === minimumEjectPeriods) {
      this.setDisk(null);
      return;
    }
    const track = this.#sony.cylinder();
    this.#sony.command(phases, this.#disk !== null);
    if (this.#sony.cylinder() !== track) {
      this.#shifted = [];
      this.#position = 0;
    }
  }

  transfer(controller: MacIwm, sel: boolean, value?: number): number | undefined {
    const disk = this.#disk;
    if (!disk || !this.#sony.spinning() || sel || controller.phases() !== 4) {
      this.#shifted.length = 0;
      return;
    }
    const track = this.#sony.cylinder(), length = disk.trackLength(track);
    if (this.#shifted.length && !controller.writeGate()) {
      const start = (length + this.#position - this.#shifted.length) % length;
      disk.writeDataField(track, start, this.#shifted);
      this.#shifted = [];
    }
    let byte: number | undefined;
    if (value === undefined && controller.dataSelected()) {
      byte = disk.read(track, this.#position);
    } else if (value !== undefined && controller.writeDataSelected()) {
      // Retain one extra byte to distinguish an oversized burst from a full sector.
      if (disk.writable && this.#shifted.length <= macSectorSpan) this.#shifted.push(value);
    } else return;
    this.#position = (this.#position + 1) % length;
    return byte;
  }
}

/** One IWM and one PWM speed output serve two independently selected Sony drives. */
export class MacFloppy {
  readonly size = 32; // Sixteen IWM switches under each level of VIA PA5 (SEL).
  readonly #controller: MacIwm;
  readonly #internal: Drive;
  #external?: Drive;
  #rpm = spindleRpm(0);
  #widths = 0;

  constructor(state?: FloppyState | StartupIwm) {
    if (state === undefined || "mode" in state) {
      if (state) checkMachineSnapshot(state, ["mode", "motor", "q6", "q7"]);
      this.#controller = new MacIwm(state ? { ...state, phase: 0, strobe: false, external: false } : undefined);
      this.#internal = new Drive();
      return;
    }
    const { controller, external, rpm, widths, ...internal } = state;
    if (!controller) throw new TypeError("Missing IWM controller.");
    const iwm = new MacIwm(controller);
    this.#controller = iwm;
    this.#internal = new Drive({ state: internal, enabled: iwm.internalDrive(), controller: iwm });
    if (external !== undefined) this.#external = new Drive({ state: external, enabled: iwm.externalDrive(), controller: iwm });
    checkUnsigned("Spindle RPM", rpm, spindleRpm(10 * 63));
    if (rpm < spindleRpm(0)) throw new RangeError("Invalid spindle speed.");
    checkUnsigned("Accumulated pulse widths", widths, 9 * 63);
    this.#rpm = rpm;
    this.#widths = widths;
  }

  snapshot(): FloppyState {
    return { controller: this.#controller.snapshot(), ...this.#internal.snapshot(),
      ...(this.#external && { external: this.#external.snapshot() }), rpm: this.#rpm, widths: this.#widths };
  }

  mount(bytes: Uint8Array, { writable = false, drive = "internal" }: { writable?: boolean; drive?: MacDrive } = {}): void {
    this.insert(new Mac400kDisk(bytes, { writable }), drive);
  }

  get disk(): Mac400kDisk | null { return this.#internal.disk; }
  get externalDisk(): Mac400kDisk | null { return this.#external?.disk ?? null; }

  connectExternal(): void { this.#external ??= new Drive(); }

  insert(disk: Mac400kDisk, drive: MacDrive = "internal"): void {
    if (disk === (drive === "internal" ? this.externalDisk : this.disk)) {
      throw new Error("A Macintosh disk cannot be in both drives at once.");
    }
    if (drive === "internal") this.#internal.setDisk(disk);
    else {
      this.#external ??= new Drive();
      this.#external.setDisk(disk);
    }
  }

  /** Export committed payload bytes in raw block order. The mounted copy retains its own storage. */
  exportImage(drive: MacDrive = "internal"): Uint8Array<ArrayBuffer> {
    const disk = drive === "internal" ? this.disk : this.externalDisk;
    if (!disk) throw new Error("No disk in the Macintosh drive.");
    return disk.exportImage();
  }

  eject(drive: MacDrive = "internal"): void {
    (drive === "internal" ? this.#internal : this.#external)?.setDisk(null);
  }

  reset(): void {
    this.#controller.reset();
    this.#internal.disable();
    this.#external?.disable();
  }

  /** Ten successive low bytes from the raster set the spindle speed. */
  sampleSpeed(line: number, byte: number): void {
    this.#widths += pulseWidth[byte & 63]!;
    if (line % 10 === 9) {
      this.#rpm = spindleRpm(this.#widths);
      this.#widths = 0;
    }
  }

  tick(sel = false): void {
    this.#internal.tick(this.#rpm, sel);
    this.#external?.tick(this.#rpm, sel);
  }

  #enabled(): Drive | undefined {
    if (this.#controller.internalDrive()) return this.#internal;
    if (this.#controller.externalDrive()) return this.#external;
  }

  #access(address: number, value?: number): number {
    checkUnsigned("Floppy register", address, this.size - 1);
    const sel = address >= 16, controller = this.#controller;
    const previous = this.#enabled(), strobe = controller.strobe();
    let status = 0;
    if (value === undefined) status = controller.read(address & 15);
    else controller.write(address & 15, value);
    const drive = this.#enabled();
    if (drive !== previous) previous?.disable();
    if (strobe || controller.strobe()) drive?.strobe(controller.phases(), sel, controller.strobe());
    const byte = drive?.transfer(controller, sel, value);
    if (controller.statusSelected()) {
      const sense = drive ? drive.sense(controller.phases(), sel) : controller.externalDrive();
      if (sense) status |= 0x80;
    }
    return byte ?? status;
  }

  read(address: number): number { return this.#access(address); }
  write(address: number, value: number): void { this.#access(address, value); }
}
