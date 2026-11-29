import { checkUnsigned } from "../validation.ts";
import { appleGcr } from "./apple-gcr.ts";

const sectorBytes = 512;
const encodedSectorBytes = 768;

function sectorsOnTrack(track: number): number {
  return 12 - Math.floor(track / 16);
}

/** Pack the high pairs together, then translate the three low six-bit groups. */
function group(field: number[], a: number, b: number, c: number, count = 3): void {
  field.push(appleGcr[(a >> 6) << 4 | (b >> 6) << 2 | c >> 6]!, appleGcr[a & 63]!, appleGcr[b & 63]!);
  if (count === 3) field.push(appleGcr[c & 63]!);
}

function encodeData(field: number[], payload: Uint8Array): void {
  const data = new Uint8Array(12 + sectorBytes); // Raw images omit the twelve tag bytes.
  data.set(payload, 12);
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < data.length; i += 3) {
    c = (c << 1 & 0xff) | (c >> 7);
    const x = data[i]!, y = data[i + 1]!, z = data[i + 2] ?? 0;
    const sumA = a + x + (c & 1);
    a = sumA & 0xff;
    const sumB = b + y + (sumA >> 8);
    b = sumB & 0xff;
    const count = Math.min(3, data.length - i);
    group(field, x ^ c, y ^ a, z ^ b, count);
    if (count === 3) c = (c + z + (sumB >> 8)) & 0xff;
  }
  group(field, a, b, c);
}

/** An owned, read-only 400 KiB image, exposed as a circular GCR stream per track. */
export class Mac400kDisk {
  static readonly size = 800 * sectorBytes;
  readonly #bytes: Uint8Array;
  readonly #tracks = new Map<number, Uint8Array>();
  #snapshot?: readonly number[];

  constructor(bytes: Uint8Array | readonly number[]) {
    if ((!(bytes instanceof Uint8Array) && !Array.isArray(bytes)) || bytes.length !== Mac400kDisk.size) {
      throw new RangeError("Macintosh disk requires 409600 bytes.");
    }
    if (!(bytes instanceof Uint8Array)) for (const byte of bytes) checkUnsigned("Disk byte", byte, 255);
    this.#bytes = Uint8Array.from(bytes);
  }

  snapshot(): readonly number[] { return this.#snapshot ??= Object.freeze(Array.from(this.#bytes)); }

  trackLength(track: number): number {
    checkUnsigned("Macintosh track", track, 79);
    return sectorsOnTrack(track) * encodedSectorBytes;
  }

  read(track: number, position: number): number {
    checkUnsigned("Macintosh track position", position, this.trackLength(track) - 1);
    let stream = this.#tracks.get(track);
    if (!stream) {
      stream = this.#encodeTrack(track);
      this.#tracks.set(track, stream);
    }
    return stream[position]!;
  }

  #encodeTrack(track: number): Uint8Array {
    const sectors = sectorsOnTrack(track);
    let firstBlock = 0;
    for (let t = 0; t < track; t++) firstBlock += sectorsOnTrack(t);

    const stream: number[] = [];
    for (let slot = 0; slot < sectors; slot++) {
      const sector = Math.floor(slot / 2) + (slot % 2) * Math.ceil(sectors / 2);
      const address = [track & 63, sector, track >> 6, 2]; // Single side; 2:1 interleave.
      stream.push(...Array<number>(40).fill(0xff), 0xd5, 0xaa, 0x96);
      const check = address.reduce((a, b) => a ^ b, 0);
      for (const value of [...address, check]) stream.push(appleGcr[value]!);
      stream.push(0xde, 0xaa, ...Array<number>(8).fill(0xff), 0xd5, 0xaa, 0xad, appleGcr[sector]!);
      const offset = (firstBlock + sector) * sectorBytes;
      encodeData(stream, this.#bytes.subarray(offset, offset + sectorBytes));
      stream.push(0xde, 0xaa, 0xff);
    }
    return Uint8Array.from(stream);
  }
}
