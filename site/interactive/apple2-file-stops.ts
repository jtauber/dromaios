import type { createApple2Session } from "./apple2-session.js";
import type { OpenFile } from "./apple2-mli.js";
import { pendingProdosByte } from "./apple2-prodos-transfer.js";
import { hex } from "./6502-disassembly.js";
import { dos33Catalogue, dos33FileByteLookup, dos33HeaderSize, type Dos33File } from "./dos33-catalogue.js";
import { prodosCatalogue, prodosPosition, type ProdosCatalogue } from "./prodos-catalogue.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];
type Image = readonly number[];
export type Apple2FileByte = { readonly name: string; readonly offset: number };
export type Apple2FileStop = Apple2FileByte & { readonly direction: "read" | "sector" | "write" | "field" | "bload" };
export type Apple2FilePoint = Apple2FileStop & { readonly enabled: boolean };

export function fileByte(name: string, offset: number): Apple2FileByte | undefined {
  const prodos = name.startsWith("/");
  if (!Number.isInteger(offset) || offset < 0 || offset > (prodos ? 0xfffffe : 0xffffff)) return;
  if (prodos ? !/^\/[A-Z][A-Z0-9.]{0,14}(?:\/[A-Z][A-Z0-9.]{0,14})+$/.test(name)
    : !/^[ -~]{1,30}$/.test(name) || name.trimEnd() !== name) return;
  return { name, offset };
}

export function describeFileStop(point: Apple2FileStop): string {
  const action = point.direction === "bload" ? "BLOAD" : point.direction === "sector" ? "ProDOS sector" : point.direction;
  return `${action} ${point.name} +$${hex(point.offset, 2)}`;
}

export function possibleBloadByte({ name, offset }: Apple2FileByte) {
  return !name.startsWith("/") && offset >= 4 && offset < 4 + 0xffff;
}

export function decodeFileStops(saved: string | null): Apple2FilePoint[] {
  try {
    const points = JSON.parse(saved ?? "[]");
    return Array.isArray(points) ? points.filter(p => p && typeof p.name === "string" && fileByte(p.name, p.offset)
      && (["read", "write", "field"].includes(p.direction) || p.direction === "bload" && possibleBloadByte(p)
        || p.direction === "sector" && p.name.startsWith("/"))
      && typeof p.enabled === "boolean") : [];
  } catch { return []; }
}

// DOS 3.3 writes a new data sector before flushing its T/S list. Require
// the file manager's current list and buffer, the catalogue's first list
// and the actual transfer to agree. No pre-checkpoint history is needed.
function pendingByte(machine: Machine, image: Image, files: readonly Dos33File[], index: number, byte: number, buffer: number) {
  const { ram } = machine;
  const word = (at: number) => ram.read(at) | ram.read(at + 1) << 8;
  const sector = (at: number) => ram.read(at) * 16 + ram.read(at + 1);
  const list = word(0xb5c9);
  if (buffer !== word(0xb5cb) || list + 256 > 0xc000 || !(ram.read(0xb5d5) & 0x40)
      || ram.read(0xb5d7) >= 16 || ram.read(0xb5d4) >= 16
      || sector(0xb5d6) !== index || sector(0xb5d1) !== sector(0xb5d3)) return;
  const owners = files.filter(({ entry }) => image[entry] === ram.read(0xb5d1) && image[entry + 1] === ram.read(0xb5d2));
  if (owners.length !== 1) return;
  const file = owners[0]!, stored = sector(0xb5d1) * 256;
  if (!image[file.entry] || image[file.entry + 1]! >= 16 || stored >= image.length || word(list + 5) !== 0) return;
  for (let i = 0; i < 122; i++) {
    const pair = 12 + i * 2;
    if (ram.read(list + pair) !== index >> 4 || ram.read(list + pair + 1) !== (index & 15)) continue;
    if (image[stored + pair] !== 0 || image[stored + pair + 1] !== 0) return;
    const offset = i * 256 + byte, header = dos33HeaderSize(file);
    if (header) {
      const first = sector(list + 12) * 256;
      if (!ram.read(list + 12) || first >= image.length || ram.read(list + 13) >= 16) return;
      const length = image[first + header - 2]! | image[first + header - 1]! << 8;
      if (offset >= header + length) return;
    }
    return fileByte(file.name, offset);
  }
}

interface Directory {
  readonly volume?: ProdosCatalogue;
  readonly catalogue?: ReturnType<typeof dos33Catalogue>;
  readonly lookup?: ReturnType<typeof dos33FileByteLookup>;
  readonly notice?: string;
}
const directories = new WeakMap<Image, Directory>();

/** The inspector and debugger share one directory per immutable disk snapshot. */
export function apple2Directory(image: Image): Directory {
  const cached = directories.get(image);
  if (cached) return cached;
  let directory: Directory;
  try {
    const volume = prodosCatalogue(image);
    if (volume) directory = { volume };
    else {
      const catalogue = dos33Catalogue(image);
      directory = { catalogue, lookup: dos33FileByteLookup(image, catalogue.files) };
    }
  } catch (error) { directory = { notice: (error as Error).message }; }
  directories.set(image, directory);
  return directory;
}

/** Resolve against the image at this transfer, never a sector remembered from a previous mount. */
export function apple2FileAt(image: Image, index: number, byte: number, write?: { machine: Machine; buffer: number; flushing?: OpenFile }):
    (Apple2FileByte & { pending?: boolean }) | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= 560 || !Number.isInteger(byte) || byte < 0 || byte > 255) return;
  const disk = apple2Directory(image);
  if (disk.volume) {
    const { block, offset } = prodosPosition(index, byte);
    const owner = disk.volume.owners.get(block);
    if (!owner && write?.flushing) {
      return pendingProdosByte(write.machine, disk.volume, write.flushing, block, offset);
    }
    if (!owner || "conflict" in owner || owner.allocation.role !== "Data") return;
    const at = owner.allocation.offset + offset;
    const { path, size } = owner.file;
    if (disk.volume.fileAtPath(path) !== owner.file) return;
    if (at < size) return fileByte(path, at);
    // WRITE or CLOSE can write a seedling before its directory EOF. Require the
    // observed reference, block owner, source buffer and logical length.
    const flushing = write?.flushing;
    if (flushing?.path === path && at < (flushing.eof ?? 0)) return { name: path, offset: at, pending: true };
    return;
  }
  if (!disk.catalogue || !disk.lookup) return;
  const { files } = disk.catalogue, matches = disk.lookup(index, byte);
  if (matches.length > 1 || matches[0]?.padding) return;
  const match = matches[0];
  const result = match ? fileByte(match.name, match.fileOffset)
    : write && pendingByte(write.machine, image, files, index, byte, write.buffer);
  if (result && files.filter(file => file.name === result.name).length === 1) {
    return { ...result, pending: !match };
  }
}
