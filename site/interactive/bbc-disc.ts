import { discCapacity, sectorSize, sectorsPerTrack } from "../../src/machines/6502/bbc-micro/drive.js";

/** A read-only view of the two catalogue sectors. The guest always reads the original bytes. */
export function dfsCatalogue(image: Uint8Array) {
  if (image.length < sectorSize * 2) return undefined;
  const text = (offset: number, length: number) =>
    String.fromCharCode(...image.slice(offset, offset + length).map(byte => byte & 127)).replaceAll("\0", " ");
  const word = (offset: number) => image[offset]! | image[offset + 1]! << 8;
  const last = image[0x105]!, options = image[0x106]!, sectors = (options & 3) << 8 | image[0x107]!;
  if (last % 8 || sectors < 2 || sectors > discCapacity / sectorSize) return undefined;
  const files = [];
  for (let at = 8; at <= last; at += 8) {
    const directory = image[at + 7]!, attributes = at + sectorSize;
    const high = image[attributes + 6]!;
    const start = (high & 3) << 8 | image[attributes + 7]!;
    const length = (high & 0x30) << 12 | word(attributes + 4);
    if (start < 2 || start * sectorSize + length > sectors * sectorSize) return undefined;
    files.push({ name: String.fromCharCode(directory & 127) + "." + text(at, 7).trimEnd(),
      locked: !!(directory & 0x80), start, length, load: word(attributes),
      track: Math.floor(start / sectorsPerTrack), sector: start % sectorsPerTrack });
  }
  return { title: (text(0, 8) + text(0x100, 4)).trimEnd(), option: (options >> 4) & 3, files };
}
