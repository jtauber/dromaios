import { splitBytes } from "./byte-ranges.js";

type Read = (offset: number) => number;
export const cocoFat = (17 * 18 + 1) * 256, cocoDirectory = cocoFat + 256;
const granuleBytes = 9 * 256, granuleCount = 68;
export const maximumCocoFileOffset = granuleCount * granuleBytes - 1;

export interface CocoFile {
  name: string;
  entry: number;
  type: number;
  format: number;
  granules: number[];
  length: number;
  finalBytes: number;
  open: boolean;
  problem?: string;
}

/** Disk BASIC keeps the allocation chain in RAM while streaming a new file.
 * Only the prefix which has already reached the medium is inspectable. */
export interface CocoOpenFile {
  granules: number[];
  length: number;
}

export function cocoFileName(text: string) {
  const name = text.trim();
  if (/^[ -~]+$/.test(name) && /^[^.]{1,8}(?:\.[^.]{1,3})?$/.test(name)) return name.toUpperCase();
}

/** Track 17 contains no file data. Sectors on the controller start at one. */
export function cocoGranuleStart(granule: number) {
  return (granule + (granule >= 34 ? 2 : 0)) * granuleBytes;
}

export function cocoFiles(read: Read, open?: CocoOpenFile): CocoFile[] {
  const files: CocoFile[] = [];
  const text = (offset: number, length: number) =>
    String.fromCharCode(...Array.from({ length }, (_, i) => read(offset + i))).trimEnd();
  for (let entry = cocoDirectory; entry < cocoDirectory + 72 * 32; entry += 32) {
    if (read(entry) === 0xff) break;
    if (read(entry) === 0) continue;
    const base = text(entry, 8), ext = text(entry + 8, 3);
    const name = base + (ext ? "." + ext : ""), first = read(entry + 13);
    const file: CocoFile = { name, entry, type: read(entry + 11), format: read(entry + 12),
      granules: [], length: 0, finalBytes: read(entry + 14) * 256 + read(entry + 15), open: false };
    files.push(file);
    if (!base || cocoFileName(name) !== name.toUpperCase() || base.includes(".") || ext.includes(".")) {
      file.problem = "Invalid Disk BASIC name.";
    }
    if (!file.finalBytes && open && open.granules[0] === first) {
      file.open = true;
      file.granules = open.granules;
      file.length = open.length;
      continue;
    }
    let g = first;
    while (g < granuleCount && !file.granules.includes(g)) {
      file.granules.push(g);
      g = read(cocoFat + g);
    }
    const last = g - 0xc0;
    if (!file.granules.length || last < 0 || last > 9) file.problem = "Broken or cyclic allocation chain.";
    else if (!last && file.granules.length === 1 && !file.finalBytes) file.length = 0;
    else if (!last || !file.finalBytes || file.finalBytes > 256) file.problem = "Incomplete file or invalid final sector.";
    else file.length = (file.granules.length - 1) * granuleBytes + (last - 1) * 256 + file.finalBytes;
  }
  // An invalid entry still claims its known granules. Never attribute a
  // shared byte to whichever directory entry happens to come first.
  const names = new Map<string, CocoFile>(), owners = new Map<number, CocoFile>();
  for (const file of files) {
    const name = file.name.toUpperCase(), other = names.get(name);
    if (other) other.problem = file.problem = "Duplicate Disk BASIC name.";
    names.set(name, file);
    for (const g of file.granules) {
      const owner = owners.get(g);
      if (owner) owner.problem = file.problem = "Cross-linked granule.";
      owners.set(g, file);
    }
  }
  return files;
}

export function cocoFileRange(file: CocoFile, offset: number, length: number) {
  if (file.problem || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1) return [];
  return Array.from(splitBytes(offset, Math.min(file.length - offset, length), 256), span => {
    const granule = file.granules[Math.floor(span.offset / granuleBytes)]!;
    return { ...span, granule, imageOffset: cocoGranuleStart(granule) + span.offset % granuleBytes };
  });
}

export function cocoFileAt(files: readonly CocoFile[], imageOffset: number) {
  if (!Number.isInteger(imageOffset) || imageOffset < 0) return;
  const physical = Math.floor(imageOffset / granuleBytes);
  if (physical === 34 || physical === 35) return;
  const granule = physical >= 36 ? physical - 2 : physical;
  for (const file of files) {
    if (file.problem) continue;
    const part = file.granules.indexOf(granule);
    if (part < 0) continue;
    const offset = part * granuleBytes + imageOffset % granuleBytes;
    if (offset < file.length) return { file, offset };
  }
}

/** LOADM records carry their own addresses. These are unrelocated targets,
 * independent of the sector buffer used by the ROM and of live RAM contents. */
export function cocoBinary(file: CocoFile, read: Read) {
  if (file.problem || file.type !== 2 || file.format !== 0) return;
  const byte = (offset: number) => read(cocoGranuleStart(file.granules[Math.floor(offset / granuleBytes)]!) + offset % granuleBytes);
  const word = (offset: number) => byte(offset) * 256 + byte(offset + 1);
  const records = [];
  let at = 0;
  while (at + 5 <= file.length) {
    const marker = byte(at), size = word(at + 1), address = word(at + 3);
    at += 5;
    if (marker === 0xff && !size && at === file.length) return { records, exec: address };
    if (marker !== 0 || !size || address + size > 0x10000) return;
    records.push({ offset: at, length: size, address });
    at += size;
  }
  if (file.open && records.length) return { records, exec: undefined };
}
