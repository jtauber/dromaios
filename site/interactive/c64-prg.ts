import { sectorOffset, type D64 } from "../../src/machines/6502/commodore-1541/disk.js";

// A multi-sector loader can identify a disk without decoding its payload.
export function firstProgramName(disk: D64) {
  const image = disk.exportD64(), directory = sectorOffset(18, 1);
  if (image[directory + 2] === 0x82) return entryName(image, directory);
}

function entryName(image: Uint8Array, directory: number) {
  return String.fromCharCode(...image.subarray(directory + 5, directory + 21)).split("\xa0")[0]!;
}

// The SAVE examples start with a freshly formatted disk. Inspect only
// completed sectors, even while the drive is replacing one of them.
export function firstProgram(disk: D64) {
  const image = disk.exportD64(), bam = sectorOffset(18, 0), directory = sectorOffset(18, 1);
  if (image[bam] !== 18 || image[bam + 1] !== 1 || image[bam + 2] !== 0x41) return;
  const type = image[directory + 2];
  if (!type && !image[directory] && image[directory + 1] === 255) {
    for (let i = 1; i < 8; i++) if (image[directory + 32 * i + 2]) return;
    if (image[bam + 4 * 17] === 21 && (image[bam + 4 * 17 + 1]! & 1)) return { kind: "empty" } as const;
  }
  if (type !== 2 && type !== 0x82) return;
  const name = entryName(image, directory);
  const track = image[directory + 3]!, sector = image[directory + 4]!;
  let offset;
  try { offset = sectorOffset(track, sector); } catch { return; }
  const entry = { name, track, sector };
  if (type === 2) return { ...entry, kind: "open" } as const;
  // A single-sector PRG ends with a zero link and the index of the last
  // used byte. The first two file bytes supply the load address.
  const last = image[offset + 1]!;
  if (image[directory + 30] !== 1 || image[directory + 31] || image[offset] || last < 4) return;
  const address = image[offset + 2]! | image[offset + 3]! << 8;
  const payload = image.subarray(offset + 4, offset + last + 1);
  if (address + payload.length > 65536) return;
  return { ...entry, kind: "closed", address, payload } as const;
}
