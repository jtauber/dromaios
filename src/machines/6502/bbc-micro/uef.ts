/** Uncompressed UEF 0.10, with the carrier and implicit serial data chunks used by BBC BASIC. */
const header = [0x55, 0x45, 0x46, 0x20, 0x46, 0x69, 0x6c, 0x65, 0x21, 0, 10, 0];
export const tapeLimit = 1024 * 1024;
export const cellClocks = Math.floor(2_000_000 / 1200);

type Chunk = { readonly kind: "carrier"; readonly cells: number }
  | { readonly kind: "data"; readonly offset: number; readonly cells: number };

function word(bytes: readonly number[], offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

export function uefChunks(bytes: readonly number[]): Chunk[] {
  if (bytes.length > tapeLimit || !header.every((byte, i) => byte === bytes[i])) {
    throw new RangeError("Expected an uncompressed UEF 0.10 tape up to 1 MiB.");
  }
  const chunks: Chunk[] = [];
  for (let at = header.length; at < bytes.length;) {
    if (at + 6 > bytes.length) throw new RangeError("Truncated UEF chunk header.");
    const id = word(bytes, at);
    const length = word(bytes, at + 2) + word(bytes, at + 4) * 65536;
    at += 6;
    if (length > bytes.length - at) throw new RangeError("Truncated UEF chunk.");
    if (id === 0x110 && length === 2 && word(bytes, at)) {
      chunks.push({ kind: "carrier", cells: word(bytes, at) });
    } else if (id === 0x100 && length) {
      // One initial framing cell followed by ten per character, as in the reference reader.
      chunks.push({ kind: "data", offset: at, cells: 1 + length * 10 });
    } else if (id !== 0) {
      throw new RangeError(`Unsupported or empty UEF chunk $${id.toString(16)}.`);
    }
    at += length;
  }
  if (!chunks.length) throw new RangeError("UEF tape has no signal.");
  return chunks;
}

export interface RecordedFrame {
  readonly byte: number;
  readonly start: number;
  readonly end: number;
}

/** Find the end of one MOS block. Keep the two original CRCs for the receiving ROM to check. */
function blockEnd(frames: readonly RecordedFrame[], start: number): number {
  let nameEnd = start + 1;
  while (nameEnd < frames.length && frames[nameEnd]!.byte !== 0) nameEnd++;
  const header = nameEnd + 1;
  if (nameEnd - start > 11 || header + 19 > frames.length) throw new RangeError("Incomplete cassette header.");
  // Load and execution addresses, block number, length, flags, next address, header CRC.
  const length = frames[header + 10]!.byte | (frames[header + 11]!.byte << 8);
  const end = header + 19 + length + (length ? 2 : 0);
  if (length > 256 || end > frames.length) throw new RangeError("Incomplete or oversized cassette block.");
  return end;
}

/** Convert the intervals outside MOS blocks to carrier, including the OS's leader and trailer padding. */
export function recordedUef(frames: readonly RecordedFrame[], elapsed: number): Uint8Array {
  const bytes = header.slice();
  function carrier(clocks: number) {
    let count = Math.round(clocks * 1200 / 2_000_000);
    while (count > 0) {
      const part = Math.min(count, 0xffff);
      bytes.push(0x10, 1, 2, 0, 0, 0, part & 255, part >> 8);
      count -= part;
      if (bytes.length > tapeLimit) throw new RangeError("Cassette exceeds 1 MiB.");
    }
  }

  let previous = 0;
  for (let at = 0; at < frames.length;) {
    if (frames[at]!.byte !== 0x2a) {
      at++;
      continue;
    }
    const end = blockEnd(frames, at);
    carrier(frames[at]!.start - previous);
    const size = end - at;
    bytes.push(0, 1, size & 255, size >> 8, 0, 0);
    for (; at < end; at++) bytes.push(frames[at]!.byte);
    const last = frames[end - 1]!;
    previous = last.end;
    // The transmitter can repeat the last CRC byte, which can itself be the sync value.
    while (frames[at]?.byte === last.byte && frames[at]!.start - frames[at - 1]!.end < cellClocks) at++;
    if (bytes.length > tapeLimit) throw new RangeError("Cassette exceeds 1 MiB.");
  }
  if (!previous) throw new RangeError("No complete MOS cassette block was recorded.");
  carrier(elapsed - previous);
  return Uint8Array.from(bytes);
}
