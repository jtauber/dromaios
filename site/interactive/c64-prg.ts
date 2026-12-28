import { sectorOffset, type D64 } from "../../src/machines/6502/commodore-1541/disk.js";
import { inspectD64, readC64File } from "./c64-files.js";

const bam = sectorOffset(18, 0), firstEntry = sectorOffset(18, 1) + 2;

// A multi-sector loader can identify a disk without decoding its payload.
export function firstProgramName(disk: D64) {
  const { files, image } = inspectD64(disk);
  if (image[firstEntry] === 0x82) return files[0]?.name;
}

// The guided SAVE examples start with a freshly formatted disk and
// create a single-block PRG in the first slot.
export function firstProgram(disk: D64) {
  const directory = inspectD64(disk);
  const { image, files } = directory;
  if (image[bam + 2] !== 0x41 || directory.warnings.length) return;
  const file = files[0];
  if (!file) {
    if (!image[firstEntry - 2] && image[firstEntry - 1] === 255 &&
        image[bam + 4 * 17] === 21 && (image[bam + 4 * 17 + 1]! & 1)) return { kind: "empty" } as const;
    return;
  }
  if (file.entryOffset !== firstEntry || file.type !== "PRG" || file.locked || file.issues.length) return;
  const entry = { name: file.name, ...file.first };
  if (!file.closed) return { ...entry, kind: "open" } as const;
  const { address } = file;
  if (address === undefined || file.blocks !== 1 || file.size <= 2 || address + file.size - 2 > 65536) return;
  return { ...entry, kind: "closed", address, payload: readC64File(directory, file).subarray(2) } as const;
}
