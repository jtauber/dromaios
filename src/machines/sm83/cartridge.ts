import { Mbc1, type Mbc1Snapshot } from "../../components/devices/generated/mbc1.ts";
import { Mbc3, type Mbc3Snapshot } from "../../components/devices/generated/mbc3.ts";
import type { MemoryConnection } from "../../components/memory/connection.ts";
import type { Rom } from "../../components/memory/rom.ts";
import { checkUnsigned } from "../../components/validation.ts";
import { RomImage } from "../rom-image.ts";
import { checkMachineSnapshot } from "../snapshot.ts";

const verified = Symbol("verified Game Boy board");
export const maximumCartridgeBytes = 2 * 1024 * 1024;

interface Board {
  readonly controller: "ROM only" | "MBC1" | "MBC3";
  readonly ram: boolean;
  readonly battery: boolean;
}

const boards = new Map<number, Board>([
  [0x00, { controller: "ROM only", ram: false, battery: false }],
  [0x01, { controller: "MBC1", ram: false, battery: false }],
  [0x02, { controller: "MBC1", ram: true, battery: false }],
  [0x03, { controller: "MBC1", ram: true, battery: true }],
  [0x11, { controller: "MBC3", ram: false, battery: false }],
  [0x12, { controller: "MBC3", ram: true, battery: false }],
  [0x13, { controller: "MBC3", ram: true, battery: true }],
]);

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
    readonly ramBytes: number, readonly multicart: boolean, proof: typeof verified,
  ) {
    if (proof !== verified) throw new TypeError("Use GameBoyImage.verify to check the cartridge header.");
    Object.freeze(this);
  }

  get battery(): boolean { return boards.get(this.type)!.battery; }
  get controller(): Board["controller"] | "MBC1M" {
    return this.multicart ? "MBC1M" : boards.get(this.type)!.controller;
  }

  static async verify(bytes: Uint8Array, digest: (bytes: Uint8Array) => Promise<string>): Promise<GameBoyImage> {
    if (!(bytes instanceof Uint8Array) || bytes.length < 0x8000 || bytes.length > maximumCartridgeBytes) {
      throw new RangeError("Choose a 32 KiB ROM-only or 32 KiB–2 MiB MBC1 or MBC3 cartridge.");
    }
    const type = bytes[0x147]!, romCode = bytes[0x148]!, ramCode = bytes[0x149]!;
    if (bytes[0x143] === 0xc0) throw new Error("This cartridge requires a Game Boy Color.");
    if (type === 0x0f || type === 0x10) throw new Error("This MBC3 cartridge requires a real-time clock.");
    const board = boards.get(type);
    if (!board) throw new Error("Unsupported Game Boy cartridge type. Choose ROM only, MBC1 or clockless MBC3.");
    if (romCode > 6 || (type === 0 && romCode !== 0)) throw new Error("Unsupported ROM size in cartridge header.");
    const ramBytes = [0, 0x800, 0x2000, 0x8000][ramCode];
    if (ramBytes === undefined || board.ram !== (ramBytes > 0)
      || (board.controller === "MBC1" && romCode >= 5 && ramBytes > 0x2000)) {
      throw new Error("RAM size in cartridge header does not match the controller wiring.");
    }
    const requirement = { size: 0x8000 << romCode, offset: 0x147, match: [type, romCode, ramCode] };
    // Newer headers share the last four title characters with a manufacturer code.
    const maker = String.fromCharCode(...bytes.subarray(0x13f, 0x143));
    const end = bytes[0x14b] === 0x33 && /^[A-Z0-9]{4}$/.test(maker) ? 0x13f : bytes[0x143] === 0x80 ? 0x143 : 0x144;
    const title = String.fromCharCode(...bytes.subarray(0x134, end))
      .split("\0")[0]!.replace(/[^ -~]/g, "?").trim();
    const multi = board.controller === "MBC1" && multicart(bytes);
    const image = await RomImage.verify(bytes, requirement, digest);
    return new GameBoyImage(image.createRom(requirement), image.sha256, title, type, ramBytes, multi, verified);
  }
}

interface CartridgeState {
  readonly sha256: string | null;
  readonly controller: Mbc1Snapshot | Mbc3Snapshot | null;
  readonly ram: readonly number[];
}

/** Physical bank numbers visible through the three windows, independent of the RAM gate. */
export interface CartridgeBanks {
  readonly lower: number;
  readonly upper: number;
  readonly ram?: number;
}

/** The two ROM windows and the RAM window use the console's original addresses. */
export class DmgCartridge implements MemoryConnection {
  readonly size = 0xc000;
  readonly #controller: Mbc1 | Mbc3 | null;
  readonly #ram: Uint8Array;
  #banks: CartridgeBanks | undefined;
  #revision = 0;

  constructor(readonly image: GameBoyImage | null, state?: CartridgeState) {
    if (image !== null && !(image instanceof GameBoyImage)) throw new TypeError("Supply a verified Game Boy cartridge.");
    const banked = image !== null && image.type !== 0;
    this.#ram = new Uint8Array(image?.ramBytes ?? 0);
    if (state !== undefined) {
      checkMachineSnapshot(state, ["sha256", "controller", "ram"]);
      if (state.sha256 !== (image?.sha256 ?? null)) throw new Error("Snapshot ROM identity does not match this cartridge.");
      if (banked !== (state.controller !== null) || !Array.isArray(state.ram) || state.ram.length !== this.#ram.length) {
        throw new Error("Checkpoint does not match the cartridge hardware.");
      }
      for (const byte of state.ram) checkUnsigned("Cartridge RAM byte", byte, 0xff);
      this.#ram.set(state.ram);
    }
    const registers = state?.controller ?? undefined;
    if (image?.controller === "MBC3") {
      if (registers && !("romb" in registers)) throw new Error("Expected MBC3 registers.");
      this.#controller = new Mbc3(registers);
    } else {
      if (registers && !("bank1" in registers)) throw new Error("Expected MBC1 registers.");
      this.#controller = banked ? new Mbc1(registers) : null;
    }
  }

  get controller(): Pick<Mbc1 | Mbc3, "snapshot" | "ramEnabled" | "romOffset" | "ramOffset"> | null {
    return this.#controller;
  }
  get loaded(): boolean { return this.image !== null; }
  get revision(): number { return this.#revision; }
  get ramEnabled(): boolean { return this.#ram.length > 0 && this.#controller!.ramEnabled(); }

  /** Keep a stable view for instruction fetches until a bank register is written. */
  get banks(): CartridgeBanks | undefined {
    if (!this.#controller) return undefined;
    return this.#banks ??= Object.freeze({
      lower: this.romOffset(0) >>> 14,
      upper: this.romOffset(0x4000) >>> 14,
      ...(this.#ram.length && { ram: this.ramOffset(0xa000) >>> 13 }),
    });
  }

  snapshot(): CartridgeState {
    return { sha256: this.image?.sha256 ?? null, controller: this.#controller?.snapshot() ?? null, ram: Array.from(this.#ram) };
  }

  /** A battery file is just the physical RAM in bank order. It contains no mapper state. */
  batteryBytes(): Uint8Array {
    if (!this.image?.battery) throw new Error("This cartridge has no battery.");
    return this.#ram.slice();
  }

  loadBattery(bytes: Uint8Array): void {
    if (!this.image?.battery || !(bytes instanceof Uint8Array) || bytes.length !== this.#ram.length) {
      throw new RangeError("Battery save does not match the cartridge RAM size.");
    }
    this.#ram.set(bytes);
  }

  romOffset(address: number): number {
    if (!this.#controller) return address;
    const mask = this.image!.rom.size / 0x4000 - 1;
    return this.#controller instanceof Mbc3 ? this.#controller.romOffset(address, mask)
      : this.#controller.romOffset(address, mask, this.image!.multicart);
  }

  ramOffset(address: number): number {
    if (!this.#controller || !this.#ram.length) throw new Error("This cartridge has no RAM.");
    return this.#controller.ramOffset(address, this.#ram.length - 1);
  }

  /** A physical probe can see a RAM chip even with its enable line low. */
  inspect(address: number): number | undefined {
    if (address < 0x8000) return this.image?.rom.read(this.romOffset(address));
    if (address >= 0xa000 && address < 0xc000 && this.#ram.length) return this.#ram[this.ramOffset(address)];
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
      this.#controller?.write(address >>> 13, value);
      if (address >= 0x2000) this.#banks = undefined;
    } else if (address >= 0xa000 && address < 0xc000 && this.ramEnabled) {
      const offset = this.ramOffset(address);
      if (this.#ram[offset] !== value) {
        this.#ram[offset] = value;
        this.#revision++;
      }
    }
  }
}
