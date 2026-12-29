import { discCapacity, sectorSize, sectorsPerTrack } from "../../src/machines/6502/bbc-micro/drive.js";
import { splitBytes } from "./byte-ranges.js";

/** A read-only view of the two catalogue sectors. DFS owns all changes to the disc. */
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

export type DfsCatalogue = NonNullable<ReturnType<typeof dfsCatalogue>>;
export type DfsFile = DfsCatalogue["files"][number];
export const maximumDfsOffset = discCapacity - 2 * sectorSize - 1;

export function dfsPosition(imageOffset: number) {
  const block = Math.floor(imageOffset / sectorSize);
  return { track: Math.floor(block / sectorsPerTrack), sector: block % sectorsPerTrack,
    sectorOffset: imageOffset % sectorSize, imageOffset };
}

/** DFS allocates contiguous sectors. The final sector can extend past EOF. */
export function dfsRange(file: DfsFile, offset: number, length: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1) return [];
  const spans = splitBytes(offset, Math.min(file.length - offset, length), sectorSize);
  return Array.from(spans, span => ({ ...span, ...dfsPosition(file.start * sectorSize + span.offset) }));
}

export function dfsName(name: string) {
  if (/^[!-~]\.[!-~]{1,7}$/.test(name)) return name.toUpperCase();
}

/** Only link a sector with one owner and a directory-qualified name with one entry. */
export function dfsFileAt(catalogue: DfsCatalogue, imageOffset: number) {
  if (!Number.isInteger(imageOffset) || imageOffset < 2 * sectorSize || imageOffset >= discCapacity) return;
  const block = Math.floor(imageOffset / sectorSize);
  const owners = catalogue.files.filter(f => block >= f.start && block < f.start + Math.ceil(f.length / sectorSize));
  const file = owners[0];
  if (!file || owners.length !== 1) return;
  const offset = imageOffset - file.start * sectorSize, name = dfsName(file.name);
  if (offset >= file.length || !name || catalogue.files.some(f => f !== file && dfsName(f.name) === name)) return;
  return { file, name, offset };
}
