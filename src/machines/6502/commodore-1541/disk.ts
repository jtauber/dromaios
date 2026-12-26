import { Board1541 } from "../../../components/devices/generated/board-1541.ts";
import { checkMachineSnapshot } from "../../snapshot.ts";

export const d64Size = 683 * 256;
export interface D64Snapshot {
  readonly name: string;
  readonly bytes: readonly number[];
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
    const length = Math.floor(format.revolution() / format.byteClocks(zone));
    const gap = format.gap(zone), stride = syncBytes * 2 + headerBytes + headerGap + dataBytes + gap;
    // VICE fsimage-dxx.c adds 100/270 of a turn for the step to the next track.
    const step = Math.floor(length * 100 / 270);
    skew = (skew + sectors * stride - gap + step) % length;
    tracks.push({ zone, sectors, length, stride, skew, offset });
    offset += sectors * 256;
  }
  return tracks;
}
const tracks = geometry();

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

/** Own a private, immutable copy. The drive sees the bit stream, never the sectors. */
export class D64 {
  readonly name: string;
  readonly #bytes: Uint8Array;
  readonly #tracks = new Map<number, Uint8Array>();

  constructor(bytes: Uint8Array, name: string) {
    if (bytes.length !== d64Size) throw new RangeError("Choose a 35-track D64 of exactly 174,848 bytes.");
    if (!name || typeof name !== "string" || name.length > 255) throw new RangeError("Invalid D64 name.");
    this.name = name;
    this.#bytes = new Uint8Array(bytes);
  }

  static restore(saved: D64Snapshot) {
    checkMachineSnapshot(saved, ["name", "bytes"]);
    if (!Array.isArray(saved.bytes) || saved.bytes.length !== d64Size ||
        saved.bytes.some(b => !Number.isInteger(b) || b < 0 || b > 255)) throw new RangeError("Invalid saved D64.");
    return new D64(Uint8Array.from(saved.bytes), saved.name);
  }

  snapshot(): D64Snapshot { return { name: this.name, bytes: Array.from(this.#bytes) }; }

  /** Return the next bit only when a cell boundary passes the head this clock. */
  sample(track: number, position: number, zone: number): boolean | undefined {
    const layout = tracks[track - 1];
    if (!layout || layout.zone !== zone) return;
    const cells = layout.length * 8, turn = format.revolution();
    const cell = Math.floor(position * cells / turn);
    if (cell === Math.floor((position + 1) * cells / turn)) return;
    let bytes = this.#tracks.get(track);
    if (!bytes) {
      bytes = encode(track, this.#bytes);
      this.#tracks.set(track, bytes);
    }
    return !!(bytes[cell >> 3]! & (0x80 >> (cell & 7)));
  }

  /** Angular position is an inspector aid, never fed into DOS. */
  sector(track: number, position: number) {
    const layout = tracks[track - 1];
    if (!layout) return;
    const { length, skew, stride, sectors } = layout;
    const offset = (Math.floor(position * length / format.revolution()) + length - skew) % length;
    return Math.min(sectors - 1, Math.floor(offset / stride));
  }
}
