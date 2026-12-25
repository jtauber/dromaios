import { Mbc1, type Mbc1Snapshot } from "../../components/devices/generated/mbc1.ts";
import { Mbc2, type Mbc2Snapshot } from "../../components/devices/generated/mbc2.ts";
import { Mbc3, type Mbc3Snapshot } from "../../components/devices/generated/mbc3.ts";
import { Mbc3Rtc, type Mbc3RtcSnapshot } from "../../components/devices/generated/mbc3-rtc.ts";
import { Mbc5, type Mbc5Snapshot } from "../../components/devices/generated/mbc5.ts";
import type { MemoryConnection } from "../../components/memory/connection.ts";
import type { Rom } from "../../components/memory/rom.ts";
import { checkUnsigned } from "../../components/validation.ts";
import { RomImage } from "../rom-image.ts";
import { checkMachineSnapshot } from "../snapshot.ts";
import { readRtcSave, rtcSaveBytes, writeRtcSave } from "./rtc-save.ts";

const verified = Symbol("verified Game Boy board");
export const maximumCartridgeBytes = 8 * 1024 * 1024;

function compatibility(flag: number) {
  if (!(flag & 0x80)) return "monochrome";
  return flag & 0x40 ? "color-only" : "dual";
}

interface Board {
  readonly controller: "ROM only" | "MBC1" | "MBC2" | "MBC3" | "MBC5";
  /** A separate RAM chip with its size declared in the cartridge header. */
  readonly ram: boolean;
  readonly battery: boolean;
  readonly timer?: boolean;
  readonly rumble?: boolean;
}

const boards = new Map<number, Board>([
  [0x00, { controller: "ROM only", ram: false, battery: false }],
  [0x01, { controller: "MBC1", ram: false, battery: false }],
  [0x02, { controller: "MBC1", ram: true, battery: false }],
  [0x03, { controller: "MBC1", ram: true, battery: true }],
  // MBC2 has its own memory. The external RAM size in the header must be zero.
  [0x05, { controller: "MBC2", ram: false, battery: false }],
  [0x06, { controller: "MBC2", ram: false, battery: true }],
  [0x0f, { controller: "MBC3", ram: false, battery: true, timer: true }],
  [0x10, { controller: "MBC3", ram: true, battery: true, timer: true }],
  [0x11, { controller: "MBC3", ram: false, battery: false }],
  [0x12, { controller: "MBC3", ram: true, battery: false }],
  [0x13, { controller: "MBC3", ram: true, battery: true }],
  [0x19, { controller: "MBC5", ram: false, battery: false }],
  [0x1a, { controller: "MBC5", ram: true, battery: false }],
  [0x1b, { controller: "MBC5", ram: true, battery: true }],
  [0x1c, { controller: "MBC5", ram: false, battery: false, rumble: true }],
  [0x1d, { controller: "MBC5", ram: true, battery: false, rumble: true }],
  [0x1e, { controller: "MBC5", ram: true, battery: true, rumble: true }],
]);

const maxRomCode = { "ROM only": 0, MBC1: 6, MBC2: 3, MBC3: 6, MBC5: 8 };
const ramSizes = [0, 0x800, 0x2000, 0x8000, 0x20000, 0x10000];

function ramCapacity(board: Board, romCode: number): number {
  if (!board.ram) return 0;
  if (board.controller === "MBC5") return board.rumble ? 0x10000 : 0x20000;
  // Large MBC1 boards use the two upper bank lines for ROM.
  if (board.controller === "MBC1" && romCode >= 5) return 0x2000;
  return 0x8000;
}

// MBC1M has no type code. Look for the same non-blank logo and a valid
// second header checksum at the start of the next 256 KiB game.
function multicart(bytes: Uint8Array): boolean {
  if (bytes.length !== 0x100000) return false;
  const logo = bytes.subarray(0x104, 0x134);
  if (logo.every(value => value === logo[0]) || !logo.every((value, i) => value === bytes[0x40104 + i])) return false;
  let checksum = 0;
  for (let i = 0x40134; i <= 0x4014c; i++) checksum = (checksum - bytes[i]! - 1) & 0xff;
  return checksum === bytes[0x4014d];
}

/** Verified, immutable board wiring. The mutable controller and RAM belong to each insertion. */
export class GameBoyImage {
  private constructor(
    readonly rom: Rom, readonly sha256: string, readonly title: string, readonly type: number,
    readonly externalRamBytes: number, readonly multicart: boolean, proof: typeof verified,
  ) {
    if (proof !== verified) throw new TypeError("Use GameBoyImage.verify to check the cartridge header.");
    Object.freeze(this);
  }

  get compatibility(): "monochrome" | "dual" | "color-only" {
    return compatibility(this.rom.read(0x143));
  }
  get rumble(): boolean { return boards.get(this.type)!.rumble === true; }
  get timer(): boolean { return boards.get(this.type)!.timer === true; }
  get ramBytes(): number { return this.controller === "MBC2" ? 256 : this.externalRamBytes; }
  // MBC2 save files use one byte per four-bit cell.
  get saveBytes(): number { return this.controller === "MBC2" ? 512 : this.ramBytes + (this.timer ? rtcSaveBytes : 0); }
  get battery(): boolean { return boards.get(this.type)!.battery; }
  get controller(): Board["controller"] | "MBC1M" {
    return this.multicart ? "MBC1M" : boards.get(this.type)!.controller;
  }

  static async verify(bytes: Uint8Array, digest: (bytes: Uint8Array) => Promise<string>,
    model: "dmg" | "cgb" = "dmg"): Promise<GameBoyImage> {
    if (!(bytes instanceof Uint8Array) || bytes.length < 0x8000 || bytes.length > maximumCartridgeBytes) {
      throw new RangeError("Choose a Game Boy cartridge between 32 KiB and 8 MiB.");
    }
    const type = bytes[0x147]!, romCode = bytes[0x148]!, ramCode = bytes[0x149]!;
    const support = compatibility(bytes[0x143]!);
    if (support === "color-only" && model !== "cgb") throw new Error("This cartridge requires a Game Boy Color.");
    const board = boards.get(type);
    if (!board) throw new Error("Unsupported Game Boy cartridge type. Choose ROM only, MBC1, MBC2, MBC3 or MBC5.");
    if (romCode > maxRomCode[board.controller]) throw new Error("Unsupported ROM size in cartridge header.");
    const ramBytes = ramSizes[ramCode];
    if (ramBytes === undefined || board.ram !== (ramBytes > 0) || ramBytes > ramCapacity(board, romCode)) {
      throw new Error("RAM size in cartridge header does not match the controller wiring.");
    }
    const requirement = { size: 0x8000 << romCode, offset: 0x147, match: [type, romCode, ramCode] };
    // Newer headers share the last four title characters with a manufacturer code.
    const maker = String.fromCharCode(...bytes.subarray(0x13f, 0x143));
    const hasMaker = bytes[0x14b] === 0x33 && /^[A-Z0-9]{4}$/.test(maker);
    const end = hasMaker ? 0x13f : support === "monochrome" ? 0x144 : 0x143;
    const title = String.fromCharCode(...bytes.subarray(0x134, end))
      .split("\0")[0]!.replace(/[^ -~]/g, "?").trim();
    const multi = board.controller === "MBC1" && multicart(bytes);
    const image = await RomImage.verify(bytes, requirement, digest);
    return new GameBoyImage(image.createRom(requirement), image.sha256, title, type, ramBytes, multi, verified);
  }
}

type Controller = Mbc1 | Mbc2 | Mbc3 | Mbc5;

interface CartridgeState {
  readonly sha256: string | null;
  readonly controller: Mbc1Snapshot | Mbc2Snapshot | Mbc3Snapshot | Mbc5Snapshot | null;
  readonly ram: readonly number[];
  readonly clock?: Mbc3RtcSnapshot;
}

/** Physical bank numbers visible through the three windows, independent of the RAM gate. */
export interface CartridgeBanks {
  readonly lower: number;
  readonly upper: number;
  readonly ram?: number;
  readonly rtc?: number;
}

/** The two ROM windows and the RAM window use the console's original addresses. */
export class GameBoyCartridge implements MemoryConnection {
  readonly size = 0xc000;
  readonly #controller: Controller | null;
  readonly #portShift: number;
  readonly #ram: Uint8Array;
  #clock?: Mbc3Rtc;
  #banks: CartridgeBanks | undefined;
  #revision = 0;

  constructor(readonly image: GameBoyImage | null, state?: CartridgeState) {
    if (image !== null && !(image instanceof GameBoyImage)) throw new TypeError("Supply a verified Game Boy cartridge.");
    const banked = image !== null && image.type !== 0;
    this.#ram = new Uint8Array(image?.externalRamBytes ?? 0);
    if (state !== undefined) {
      checkMachineSnapshot(state, image?.timer ? ["sha256", "controller", "ram", "clock"] : ["sha256", "controller", "ram"]);
      if (state.sha256 !== (image?.sha256 ?? null)) throw new Error("Snapshot ROM identity does not match this cartridge.");
      if (banked !== (state.controller !== null) || !Array.isArray(state.ram) || state.ram.length !== this.#ram.length) {
        throw new Error("Checkpoint does not match the cartridge hardware.");
      }
      for (const byte of state.ram) checkUnsigned("Cartridge RAM byte", byte, 0xff);
      this.#ram.set(state.ram);
    }
    const registers = state?.controller ?? undefined;
    if (image?.controller === "MBC2") {
      if (registers && !("cells" in registers)) throw new Error("Expected MBC2 registers.");
      this.#controller = new Mbc2(registers);
    } else if (image?.controller === "MBC5") {
      if (registers && !("romb0" in registers)) throw new Error("Expected MBC5 registers.");
      this.#controller = new Mbc5(registers);
    } else if (image?.controller === "MBC3") {
      if (registers && (!("romb" in registers) || !("ramb" in registers))) throw new Error("Expected MBC3 registers.");
      this.#controller = new Mbc3(registers);
      if (image.timer) this.#clock = new Mbc3Rtc(state?.clock);
      else if (this.#controller.window() > 3) throw new Error("Invalid clockless MBC3 RAM bank.");
    } else {
      if (registers && !("bank1" in registers)) throw new Error("Expected MBC1 registers.");
      this.#controller = banked ? new Mbc1(registers) : null;
    }
    // The local ports divide the 32 KiB ROM window into equal pages.
    // Each chapter chooses how many high address lines reach its decoder.
    this.#portShift = Math.log2(0x8000 / (this.#controller?.size ?? 1));
  }

  get controller(): Pick<Controller, "snapshot" | "ramEnabled" | "romOffset" | "ramOffset"> | null {
    return this.#controller;
  }
  get loaded(): boolean { return this.image !== null; }
  get revision(): number { return this.#revision; }
  get ramEnabled(): boolean { return (!!this.image?.ramBytes || !!this.#clock) && this.#controller!.ramEnabled(); }
  get motor(): boolean | undefined {
    if (this.image?.rumble && this.#controller instanceof Mbc5) return this.#controller.motor();
    return undefined;
  }
  get clock(): Mbc3RtcSnapshot | undefined { return this.#clock?.snapshot(); }

  /** Four T-cycles, independent of CPU HALT and of the external RAM gate. */
  tick(): void { this.#clock?.tick(); }

  /** Keep a stable view for instruction fetches until the next controller write. */
  get banks(): CartridgeBanks | undefined {
    if (!this.#controller) return undefined;
    if (this.#banks) return this.#banks;
    const window = this.#clock && this.#controller instanceof Mbc3 ? this.#controller.window() : 0;
    return this.#banks = Object.freeze({
      lower: this.romOffset(0) >>> 14,
      upper: this.romOffset(0x4000) >>> 14,
      ...(window >= 8 && window <= 12 && { rtc: window }),
      ...(window < 4 && this.image!.ramBytes && { ram: this.ramOffset(0xa000) >>> 13 }),
    });
  }

  snapshot(): CartridgeState {
    return {
      sha256: this.image?.sha256 ?? null, controller: this.#controller?.snapshot() ?? null,
      ram: Array.from(this.#ram), ...(this.#clock && { clock: this.#clock.snapshot() }),
    };
  }

  /** Physical RAM in bank order, followed by the optional cartridge clock. */
  batteryBytes(now?: number): Uint8Array {
    if (!this.image?.battery) throw new Error("This cartridge has no battery.");
    if (this.#controller instanceof Mbc2) return Uint8Array.from(this.#controller.snapshot().cells);
    if (!this.#clock) return this.#ram.slice();
    const bytes = new Uint8Array(this.image.saveBytes);
    bytes.set(this.#ram);
    writeRtcSave(new DataView(bytes.buffer, this.#ram.length), this.#clock.snapshot(), now);
    return bytes;
  }

  loadBattery(bytes: Uint8Array, now?: number): void {
    if (!this.image?.battery || !(bytes instanceof Uint8Array) || bytes.length !== this.image.saveBytes) {
      throw new RangeError("Battery save does not match the cartridge RAM size or clock.");
    }
    if (this.#controller instanceof Mbc2) {
      for (let i = 0; i < bytes.length; i++) this.#controller.storeRam(i, bytes[i]!);
      return;
    }
    if (this.#clock) {
      const data = new DataView(bytes.buffer, bytes.byteOffset + this.#ram.length, rtcSaveBytes);
      this.#clock = readRtcSave(data, now);
    }
    this.#ram.set(bytes.subarray(0, this.#ram.length));
  }

  romOffset(address: number): number {
    if (!this.#controller) return address;
    const mask = this.image!.rom.size / 0x4000 - 1;
    return this.#controller instanceof Mbc1 ? this.#controller.romOffset(address, mask, this.image!.multicart)
      : this.#controller.romOffset(address, mask);
  }

  ramOffset(address: number): number {
    if (this.#controller instanceof Mbc2) return this.#controller.ramOffset(address);
    if (!this.#controller || !this.#ram.length) throw new Error("This cartridge has no RAM.");
    return this.#controller.ramOffset(address, this.#ram.length - 1);
  }

  /** A physical probe can see a RAM chip even with its enable line low. */
  inspect(address: number): number | undefined {
    if (address < 0x8000) return this.image?.rom.read(this.romOffset(address));
    if (address >= 0xa000 && address < 0xc000) {
      if (this.#controller instanceof Mbc2) return this.#controller.readRam(address);
      const banks = this.banks;
      if (banks?.rtc !== undefined) return this.#clock!.read(banks.rtc - 8);
      if (banks?.ram !== undefined) return this.#ram[this.ramOffset(address)];
    }
    return undefined;
  }

  read(address: number): number | "bus-error" {
    checkUnsigned("Cartridge address", address, this.size - 1);
    if (address >= 0xa000 && !this.ramEnabled) return "bus-error";
    return this.inspect(address) ?? "bus-error";
  }

  write(address: number, value: number): void {
    checkUnsigned("Cartridge address", address, this.size - 1);
    checkUnsigned("Cartridge byte", value, 0xff);
    if (address < 0x8000) {
      const port = address >>> this.#portShift;
      if (this.#clock && port === 3) this.#clock.latchClock(value);
      else if (this.#clock && port === 2 && this.#controller instanceof Mbc3) this.#controller.selectWindow(value);
      else this.#controller?.write(port, value);
      this.#banks = undefined;
    } else if (address >= 0xa000 && address < 0xc000 && this.ramEnabled) {
      if (this.#controller instanceof Mbc2) {
        const before = this.#controller.readRam(address);
        this.#controller.storeRam(address, value);
        if (before !== this.#controller.readRam(address)) this.#revision++;
        return;
      }
      const banks = this.banks!;
      if (banks.rtc !== undefined) {
        this.#clock!.write(banks.rtc - 8, value);
        this.#revision++;
        return;
      }
      if (banks.ram === undefined) return;
      const offset = this.ramOffset(address);
      if (this.#ram[offset] !== value) {
        this.#ram[offset] = value;
        this.#revision++;
      }
    }
  }
}

/** Recheck the socket even if the image was originally verified for a Color. */
export class DmgCartridge extends GameBoyCartridge {
  constructor(image: GameBoyImage | null, state?: CartridgeState) {
    if (image?.compatibility === "color-only") throw new Error("This cartridge requires a Game Boy Color.");
    super(image, state);
  }
}
