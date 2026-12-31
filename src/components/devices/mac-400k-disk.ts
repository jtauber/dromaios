import { checkUnsigned } from "../validation.ts";
import { appleGcr } from "./apple-gcr.ts";

const sectorBytes = 512, tagBytes = 12;
export const macSectorSpan = 768; // One address field, data field and their gaps.
const sixBit = new Int16Array(256).fill(-1);
appleGcr.forEach((code, value) => { sixBit[code] = value; });

function sectorsOnTrack(track: number): number {
  return 12 - Math.floor(track / 16);
}

function sectorInSlot(track: number, slot: number): number {
  return Math.floor(slot / 2) + (slot % 2) * Math.ceil(sectorsOnTrack(track) / 2);
}

function firstBlock(track: number): number {
  let block = 0;
  for (let t = 0; t < track; t++) block += sectorsOnTrack(t);
  return block;
}

/** Pack the high pairs together, then translate the three low six-bit groups. */
function group(field: number[], a: number, b: number, c: number, count = 3): void {
  field.push(appleGcr[(a >> 6) << 4 | (b >> 6) << 2 | c >> 6]!, appleGcr[a & 63]!, appleGcr[b & 63]!);
  if (count === 3) field.push(appleGcr[c & 63]!);
}

function encodeData(field: number[], data: Uint8Array): void {
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < data.length; i += 3) {
    c = (c << 1 & 0xff) | (c >> 7);
    const x = data[i]!, y = data[i + 1]!, z = data[i + 2] ?? 0;
    const sumA = a + x + (c & 1);
    a = sumA & 0xff;
    const sumB = b + y + (sumA >> 8);
    b = sumB & 0xff;
    const count = Math.min(3, data.length - i);
    group(field, x ^ c, y ^ a, count === 3 ? z ^ b : 0, count);
    if (count === 3) c = (c + z + (sumB >> 8)) & 0xff;
  }
  group(field, a, b, c);
}

/** Decode all 524 bytes before accepting the field. The last group holds only two bytes. */
function decodeData(field: readonly number[], start: number): Uint8Array | undefined {
  const data = new Uint8Array(tagBytes + sectorBytes);
  let a = 0, b = 0, c = 0, pos = start;
  const nextSix = () => sixBit[field[pos++]!] ?? -1;
  for (let i = 0; i < data.length; i += 3) {
    const pairs = nextSix(), lowX = nextSix(), lowY = nextSix();
    if ((pairs | lowX | lowY) < 0) return;
    c = (c << 1 & 255) | (c >> 7);
    const x = (((pairs & 0x30) << 2) | lowX) ^ c;
    const sumA = a + x + (c & 1);
    a = sumA & 255;
    const y = (((pairs & 0x0c) << 4) | lowY) ^ a;
    const sumB = b + y + (sumA >> 8);
    b = sumB & 255;
    data[i] = x;
    data[i + 1] = y;
    if (i + 2 < data.length) {
      const lowZ = nextSix();
      if (lowZ < 0) return;
      const z = (((pairs & 0x03) << 6) | lowZ) ^ b;
      data[i + 2] = z;
      c = (c + z + (sumB >> 8)) & 255;
    }
  }
  const checksum: number[] = [];
  group(checksum, a, b, c);
  if (checksum.every((byte, i) => byte === field[pos + i])) return data;
}

/** Owned raw sectors and their circular encoded tracks. Tags written by the guest travel with the mounted disk. */
export class Mac400kDisk {
  static readonly size = 800 * sectorBytes;
  #writable: boolean;
  readonly #bytes: Uint8Array;
  #tags?: Uint8Array;
  readonly #tracks = new Map<number, Uint8Array>();
  #snapshot?: readonly number[];
  #lastWrite?: { readonly sector: number; readonly number: number; readonly before: readonly number[] };

  constructor(bytes: Uint8Array | readonly number[], { writable = false, tags }: { writable?: boolean; tags?: readonly number[] } = {}) {
    if ((!(bytes instanceof Uint8Array) && !Array.isArray(bytes)) || bytes.length !== Mac400kDisk.size) {
      throw new RangeError("Macintosh disk requires 409600 bytes.");
    }
    if (!(bytes instanceof Uint8Array)) for (const byte of bytes) checkUnsigned("Disk byte", byte, 255);
    if (typeof writable !== "boolean") throw new TypeError("Disk write permission must be Boolean.");
    this.#writable = writable;
    if (tags !== undefined) {
      if (!writable || !Array.isArray(tags) || tags.length !== 800 * tagBytes) throw new RangeError("Invalid Macintosh disk tags.");
      for (const byte of tags) checkUnsigned("Disk tag byte", byte, 255);
      this.#tags = Uint8Array.from(tags);
    }
    this.#bytes = Uint8Array.from(bytes);
  }

  snapshot(): readonly number[] { return this.#snapshot ??= Object.freeze(Array.from(this.#bytes)); }

  get writable(): boolean { return this.#writable; }

  /** A new observation for each accepted data field, even when the bytes are unchanged. */
  get lastWrite() { return this.#lastWrite; }

  /** Release write protection on the disk's owned copy of the input bytes. */
  enableWrites(): void { this.#writable = true; }

  exportImage(): Uint8Array<ArrayBuffer> { return this.#bytes.slice(); }

  snapshotTags(): readonly number[] | undefined { return this.#tags && Array.from(this.#tags); }

  /** A sector image can represent a complete data field written after an existing address field. */
  writeDataField(track: number, position: number, bytes: readonly number[]): void {
    checkUnsigned("Macintosh write position", position, this.trackLength(track) - 1);
    const within = position % macSectorSpan;
    // The address epilogue ends at 49. The canonical data prologue begins at 58.
    if (!this.writable || within < 50 || within > 58 || within + bytes.length > macSectorSpan) return;
    const sector = sectorInSlot(track, Math.floor(position / macSectorSpan));
    const mark = bytes.indexOf(0xd5);
    if (mark < 0 || within + mark > 58 || bytes[mark + 1] !== 0xaa || bytes[mark + 2] !== 0xad
      || bytes[mark + 3] !== appleGcr[sector]) return;
    const end = mark + 4 + 699 + 4; // Tag and payload groups, then the translated checksum.
    if (bytes[end] !== 0xde || bytes[end + 1] !== 0xaa || bytes.slice(end + 2).some(byte => byte !== 0xff)) return;
    const data = decodeData(bytes, mark + 4);
    if (!data) return;
    const block = firstBlock(track) + sector;
    const tags = data.subarray(0, tagBytes);
    if (this.#tags || tags.some(byte => byte !== 0)) {
      this.#tags ??= new Uint8Array(800 * tagBytes);
      this.#tags.set(tags, block * tagBytes);
    }
    const offset = block * sectorBytes;
    const before = Object.freeze(Array.from(this.#bytes.subarray(offset, offset + sectorBytes)));
    this.#lastWrite = { sector: block, number: (this.#lastWrite?.number ?? 0) + 1, before };
    this.#bytes.set(data.subarray(tagBytes), offset);
    this.#tracks.delete(track);
    this.#snapshot = undefined;
  }

  trackLength(track: number): number {
    checkUnsigned("Macintosh track", track, 79);
    return sectorsOnTrack(track) * macSectorSpan;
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
    const first = firstBlock(track);

    const stream: number[] = [];
    for (let slot = 0; slot < sectors; slot++) {
      const sector = sectorInSlot(track, slot);
      const address = [track & 63, sector, track >> 6, 2]; // Single side; 2:1 interleave.
      stream.push(...Array<number>(40).fill(0xff), 0xd5, 0xaa, 0x96);
      const check = address.reduce((a, b) => a ^ b, 0);
      for (const value of [...address, check]) stream.push(appleGcr[value]!);
      stream.push(0xde, 0xaa, ...Array<number>(8).fill(0xff), 0xd5, 0xaa, 0xad, appleGcr[sector]!);
      const block = first + sector, offset = block * sectorBytes;
      const data = new Uint8Array(tagBytes + sectorBytes);
      if (this.#tags) data.set(this.#tags.subarray(block * tagBytes, (block + 1) * tagBytes));
      data.set(this.#bytes.subarray(offset, offset + sectorBytes), tagBytes);
      encodeData(stream, data);
      stream.push(0xde, 0xaa, 0xff);
    }
    return Uint8Array.from(stream);
  }
}
