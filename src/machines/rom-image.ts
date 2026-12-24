import { Rom } from "../components/memory/rom.ts";
import type { MemoryConnection } from "../components/memory/connection.ts";
import { checkUnsigned } from "../components/validation.ts";

const verified = Symbol("verified ROM image");

export interface RomIdentity {
  readonly size: number;
  readonly sha256: string;
}

/** A firmware socket selects one image. A cartridge socket can select a family by header. */
export type RomRequirement = RomIdentity | {
  readonly size: number;
  readonly offset: number;
  readonly match: readonly number[];
};

function checkRequirement(expected: RomRequirement): void {
  const { size } = expected;
  if ("match" in expected) {
    const { offset, match } = expected;
    if ("sha256" in expected || !Number.isSafeInteger(size) || !Number.isSafeInteger(offset) || offset < 0
      || !Array.isArray(match) || !match.length || offset + match.length > size) {
      throw new TypeError("Invalid ROM header match.");
    }
    for (const byte of match) checkUnsigned("ROM header byte", byte, 0xff);
  } else if (!Number.isSafeInteger(size) || size <= 0 || !/^[\da-f]{64}$/.test(expected.sha256)) {
    throw new TypeError("ROM identity requires a positive size and lowercase SHA-256 digest.");
  }
}

function matchesHeader(bytes: Uint8Array, expected: RomRequirement): boolean {
  return !("match" in expected) || expected.match.every((byte, i) => byte === bytes[expected.offset + i]);
}

/** Host hashing completes before synchronous machine construction; verified bytes stay private. */
export class RomImage {
  readonly #bytes: Uint8Array;
  readonly #sha256: string;

  private constructor(bytes: Uint8Array, sha256: string, proof: typeof verified) {
    // Preserve the factory-only contract for JavaScript callers as well as TypeScript.
    if (proof !== verified) throw new TypeError("Use RomImage.verify to construct a verified image.");
    this.#bytes = bytes;
    this.#sha256 = sha256;
  }

  get sha256(): string { return this.#sha256; }

  static async verify(bytes: Uint8Array, expected: RomRequirement,
    digest: (bytes: Uint8Array) => Promise<string>): Promise<RomImage> {
    checkRequirement(expected);
    const size = expected.size;
    if (!(bytes instanceof Uint8Array) || bytes.length !== size) throw new RangeError(`ROM requires ${size} bytes.`);
    // Copy before yielding: changing the supplied file must not change the verified image.
    const owned = new Uint8Array(bytes);
    if (!matchesHeader(owned, expected)) throw new Error("ROM image does not match the declared header.");
    const required = "sha256" in expected ? expected.sha256 : undefined;
    const sha256 = await digest(new Uint8Array(owned));
    if (!/^[\da-f]{64}$/.test(sha256) || (required !== undefined && sha256 !== required)) {
      throw new Error("ROM image does not match the declared SHA-256 digest.");
    }
    return new RomImage(owned, sha256, verified);
  }

  createRom(expected: RomRequirement): Rom {
    checkRequirement(expected);
    if (this.#bytes.length !== expected.size || !matchesHeader(this.#bytes, expected)
      || ("sha256" in expected && this.#sha256 !== expected.sha256)) {
      throw new Error("Verified ROM does not match this machine's declared image.");
    }
    return new Rom(this.#bytes);
  }
}

/** Restore wiring only when the supplied firmware and saved firmware identity agree. */
export function romFromImage(image: RomImage, expected: RomRequirement, restoredHash?: string): Rom {
  if (!(image instanceof RomImage)) throw new TypeError("Supply a verified ROM image.");
  if (restoredHash !== undefined && restoredHash !== image.sha256) throw new Error("Snapshot ROM identity does not match this machine.");
  return image.createRom(expected);
}

/** A fixed ROM connection, initially empty or supplied with the declared verified image. */
export class ExternalRom implements MemoryConnection {
  readonly #requirement: RomRequirement;
  #rom: Rom | undefined;
  #hash: string | null = null;

  constructor(expected: RomRequirement, image: RomImage | null, restoredHash?: string | null) {
    checkRequirement(expected);
    this.#requirement = "match" in expected ? { ...expected, match: [...expected.match] } : { ...expected };
    if (image !== null) this.install(image);
    if (restoredHash !== undefined && restoredHash !== this.snapshot()) {
      throw new Error("Snapshot ROM identity does not match the supplied image.");
    }
  }

  get size(): number { return this.#requirement.size; }
  get loaded(): boolean { return this.#rom !== undefined; }
  snapshot(): string | null { return this.#hash; }

  /** Validate before replacement; installation leaves the rest of the machine untouched. */
  install(image: RomImage): void {
    this.#rom = romFromImage(image, this.#requirement);
    this.#hash = image.sha256;
  }

  read(address: number): number | "bus-error" {
    checkUnsigned("ROM address", address, this.size - 1);
    return this.#rom?.read(address) ?? "bus-error";
  }

  write(address: number, value: number): "bus-error" {
    checkUnsigned("ROM address", address, this.size - 1);
    checkUnsigned("ROM byte", value, 0xff);
    return "bus-error";
  }
}
