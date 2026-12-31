import { Board1541 } from "../../../components/devices/generated/board-1541.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";

export const d64Size = 683 * 256;
export interface D64Sector {
  readonly track: number;
  readonly sector: number;
}
export interface D64Commit {
  readonly block: D64Sector;
  readonly number: number;
  readonly before: readonly number[];
  readonly after: readonly number[];
}
export interface D64Snapshot {
  readonly name: string;
  readonly bytes: readonly number[];
  readonly writable?: boolean;
}

const format = new Board1541();
const syncBytes = 5, headerBytes = 10, headerGap = 9, dataBytes = 325;
const codes = [0x0a, 0x0b, 0x12, 0x13, 0x0e, 0x0f, 0x16, 0x17, 0x09, 0x19, 0x1a, 0x1b, 0x0d, 0x1d, 0x1e, 0x15];

// A D64 supplies no index mark. Reproduce the sector spacing and track
// skew chosen by VICE for a logical image, including the wrap at index.
function geometry() {
  let offset = 0, skew = 0;
  const tracks = [];
  for (let track = 1; track <= 35; track++) {
    const zone = format.zone(track), sectors = format.sectors(zone);
    const byteClocks = format.byteClocks(zone);
    const length = Math.floor(format.revolution() / byteClocks);
    const gap = format.gap(zone), stride = syncBytes * 2 + headerBytes + headerGap + dataBytes + gap;
    // VICE fsimage-dxx.c adds 100/270 of a turn for the step to the next track.
    const step = Math.floor(length * 100 / 270);
    skew = (skew + sectors * stride - gap + step) % length;
    tracks.push(Object.freeze({ zone, byteClocks, sectors, length, stride, skew, offset }));
    offset += sectors * 256;
  }
  return tracks;
}
const tracks = geometry();
export function trackLayout(track: number) { return tracks[track - 1]; }

// Byte offsets relative to the first sync mark, before wrapping at index.
export const fields = {
  headerSync: 0, header: syncBytes, headerGap: syncBytes + headerBytes,
  dataSync: syncBytes + headerBytes + headerGap,
  data: 2 * syncBytes + headerBytes + headerGap,
  gap: 2 * syncBytes + headerBytes + headerGap + dataBytes,
} as const;
export type TrackField = keyof typeof fields;
const parts = (Object.keys(fields) as TrackField[]).reverse();

export function trackCell(track: number, position: number) {
  return Math.floor(position * tracks[track - 1]!.length * 8 / format.revolution());
}

export function trackByte(track: number, sector: number, field: TrackField, offset = 0) {
  const { length, skew, stride } = tracks[track - 1]!;
  return (skew + sector * stride + fields[field] + offset) % length;
}

export function locateByte(track: number, index: number) {
  const { length, skew, stride, sectors } = tracks[track - 1]!;
  const relative = (index + length - skew) % length;
  const sector = Math.min(sectors - 1, Math.floor(relative / stride));
  const offset = relative - sector * stride;
  const field = parts.find(name => offset >= fields[name])!;
  return { track, sector, field, offset: offset - fields[field] };
}
// Retain one overflow bit so a long, unsupported write cannot look complete.
export const recordingLimit = Math.max(...tracks.map(track => track.stride)) * 8 + 1;

export function sectorOffset(track: number, sector: number) {
  const layout = tracks[track - 1];
  if (!layout || !Number.isInteger(sector) || sector < 0 || sector >= layout.sectors) {
    throw new RangeError("Sector outside standard 35-track D64.");
  }
  return layout.offset + sector * 256;
}

function encode(track: number, image: Uint8Array) {
  const { length, stride, sectors, skew } = tracks[track - 1]!;
  const bytes = new Uint8Array(length).fill(0x55);
  const id = sectorOffset(18, 0) + 0xa2;
  const first = image[id]!, second = image[id + 1]!;
  let cursor = 0;
  function block(raw: Uint8Array) {
    for (let i = 0; i < syncBytes; i++) bytes[cursor++ % length] = 0xff;
    let bits = 0, available = 0;
    for (const byte of raw) {
      bits = (bits << 10) | (codes[byte >> 4]! << 5) | codes[byte & 15]!;
      available += 10;
      while (available >= 8) {
        available -= 8;
        bytes[cursor++ % length] = bits >>> available;
      }
    }
  }
  const data = new Uint8Array(260);
  data[0] = 7;
  for (let sector = 0; sector < sectors; sector++) {
    cursor = skew + sector * stride;
    block(Uint8Array.of(8, track ^ sector ^ first ^ second, sector, track, second, first, 15, 15));
    cursor += headerGap;
    const start = sectorOffset(track, sector);
    const payload = image.subarray(start, start + 256);
    data.set(payload, 1);
    data[257] = payload.reduce((sum, byte) => sum ^ byte, 0);
    block(data);
  }
  return bytes;
}

const fieldBytes = 1 + 256 + 1; // marker, payload and XOR checksum
const fieldBits = fieldBytes * 10;

function decodeGroups(count: number, bit: (index: number) => number) {
  const bytes = new Uint8Array(count);
  let group = 0;
  for (let i = 0; i < count * 10; i++) {
    group = (group << 1) | bit(i);
    if (i % 5 !== 4) continue;
    const nibble = codes.indexOf(group);
    if (nibble < 0) return;
    const index = Math.floor(i / 10);
    bytes[index] = (bytes[index]! << 4) | nibble;
    group = 0;
  }
  return bytes;
}

/** Unpack complete groups of five GCR bytes, starting just after sync. */
export function decodeGcr(encoded: ArrayLike<number>) {
  if (encoded.length % 5 !== 0) return;
  return decodeGroups(encoded.length / 5 * 4, i => encoded[i >> 3]! >> (7 - (i & 7)) & 1);
}

export function validData(bytes: Uint8Array) {
  return bytes.length >= fieldBytes && bytes[0] === 7 &&
    bytes.subarray(1, fieldBytes).reduce((sum, byte) => sum ^ byte, 0) === 0;
}

// DOS writes a fresh sync mark and a data field under an existing header.
// The starting phase need not be byte aligned. Locate the first zero after
// at least ten ones and decode the two five-bit groups for each byte.
function dataField(bits: readonly number[]) {
  let ones = 0, start = 0;
  for (; start < bits.length; start++) {
    if (bits[start]) ones++;
    else if (ones >= 10) break;
    else ones = 0;
  }
  // The two pad bytes after the checksum carry no sector information.
  if (bits.length - start < fieldBits) return;
  const bytes = decodeGroups(fieldBytes, i => bits[start + i]!);
  if (!bytes || !validData(bytes)) return;
  return { start, payload: bytes.subarray(1, 257) };
}

/** A mounted image owns its bytes. Only an explicit copy accepts writes. */
export class D64 {
  readonly name: string;
  readonly writable: boolean;
  readonly #bytes: Uint8Array;
  readonly #tracks = new Map<number, Uint8Array>();
  #lastCommit?: D64Commit;

  constructor(bytes: Uint8Array, name: string, writable = false) {
    if (bytes.length !== d64Size) throw new RangeError("Choose a 35-track D64 of exactly 174,848 bytes.");
    if (!name || typeof name !== "string" || name.length > 255) throw new RangeError("Invalid D64 name.");
    this.name = name;
    this.writable = writable;
    this.#bytes = new Uint8Array(bytes);
  }

  static restore(saved: D64Snapshot) {
    // Disks in the first laboratory checkpoints were always protected.
    const fields = ["name", "bytes"];
    if (saved && Object.hasOwn(saved, "writable")) fields.push("writable");
    checkMachineSnapshot(saved, fields);
    if (saved.writable !== undefined && typeof saved.writable !== "boolean") {
      throw new RangeError("Invalid D64 write permission.");
    }
    if (!Array.isArray(saved.bytes) || saved.bytes.length !== d64Size ||
        saved.bytes.some(b => !Number.isInteger(b) || b < 0 || b > 255)) throw new RangeError("Invalid saved D64.");
    return new D64(Uint8Array.from(saved.bytes), saved.name, saved.writable);
  }

  snapshot(): D64Snapshot {
    return { name: this.name, bytes: Array.from(this.#bytes), writable: this.writable };
  }

  writableCopy() { return new D64(this.#bytes, this.name, true); }
  exportD64() { return this.#bytes.slice(); }
  /** A new identity for every accepted sector, even when the data did not change. */
  get lastWrite() { return this.#lastCommit?.block; }
  /** Inspection only. A restored disk begins a new sequence of accepted fields. */
  get lastCommit() { return this.#lastCommit; }

  /** Close the write gate. Only a complete, checksummed sector fits a D64. */
  record(track: number, position: number, bits: readonly number[]) {
    const layout = tracks[track - 1];
    if (!this.writable || !layout || bits.length > layout.stride * 8) return false;
    const field = dataField(bits);
    if (!field) return false;
    const { length, skew, sectors, stride } = layout;
    const turn = length * 8;
    // Work back from the first unwritten cell to the data marker, wrapping at index.
    const end = Math.floor(position * turn / format.revolution());
    const start = (end - bits.length + field.start - skew * 8 + turn) % turn;
    const sector = Math.floor(start / (stride * 8));
    const offset = start % (stride * 8);
    if (sector >= sectors || offset < (syncBytes + headerBytes) * 8 || offset + fieldBits > stride * 8) return false;
    const at = sectorOffset(track, sector);
    this.#lastCommit = Object.freeze({
      block: Object.freeze({ track, sector }), number: (this.#lastCommit?.number ?? 0) + 1,
      before: Object.freeze(Array.from(this.#bytes.subarray(at, at + 256))),
      after: Object.freeze(Array.from(field.payload)),
    });
    this.#bytes.set(field.payload, at);
    if (track === 18 && sector === 0) this.#tracks.clear(); // The disk ID appears in every header.
    else this.#tracks.delete(track);
    return true;
  }

  /** Return the next bit only when a cell boundary passes the head this clock. */
  sample(track: number, position: number, zone: number, access: "read" | "write" = "read"): boolean | undefined {
    const layout = tracks[track - 1];
    // The read channel can recover a header one density step away.
    // A replacement field must fit the original recording exactly.
    if (!layout || Math.abs(layout.zone - zone) > (access === "read" ? 1 : 0)) return;
    const cells = layout.length * 8, turn = format.revolution();
    const cell = Math.floor(position * cells / turn);
    if (cell === Math.floor((position + 1) * cells / turn)) return;
    return !!(this.#encoded(track)[cell >> 3]! & (0x80 >> (cell & 7)));
  }

  #encoded(track: number) {
    let bytes = this.#tracks.get(track);
    if (!bytes) {
      bytes = encode(track, this.#bytes);
      this.#tracks.set(track, bytes);
    }
    return bytes;
  }

  /** Inspect the same reconstructed turn the head samples, without exposing writable storage. */
  encodedTrack(track: number) {
    if (!trackLayout(track)) throw new RangeError("Track outside standard 35-track D64.");
    return this.#encoded(track).slice();
  }

  /** Angular position for inspection. DOS identifies sectors from their headers. */
  sector(track: number, position: number) {
    const layout = tracks[track - 1];
    if (!layout) return;
    return locateByte(track, trackCell(track, position) >> 3).sector;
  }
}
