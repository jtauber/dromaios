import { dos33LogicalSectors } from "../../src/components/devices/dos33-disk.js";

// A ProDOS block pairs consecutive sectors in the even-then-odd physical interleave.
// The lab mounts DOS-order images, so the two halves need separate translations.
const order = [0, 2, 4, 6, 8, 10, 12, 14, 1, 3, 5, 7, 9, 11, 13, 15].map(id => dos33LogicalSectors[id]!);
export function prodosSector(block: number, half: number): number {
  return Math.floor(block / 8) * 16 + order[(block % 8) * 2 + half]!;
}

export function prodosImageByte(block: number, offset: number) {
  return prodosSector(block, (offset >> 8) & 1) * 256 + (offset & 255);
}

export function prodosPosition(sector: number, byte: number) {
  const part = order.indexOf(sector % 16);
  return { block: Math.floor(sector / 16) * 8 + (part >> 1), offset: (part & 1) * 256 + byte };
}

type Bytes = ArrayLike<number>;
const word = (bytes: Bytes, at: number) => bytes[at]! + 256 * bytes[at + 1]!;
const name = (bytes: number[], at: number) => String.fromCharCode(...bytes.slice(at + 1, at + 1 + (bytes[at]! & 15)));
const storage: Record<number, string> = { 1: "Seedling", 2: "Sapling", 3: "Tree", 13: "Directory" };
const types: Record<number, string> = {
  0x00: "NON", 0x04: "TXT", 0x06: "BIN", 0x0f: "DIR", 0xf0: "CMD",
  0xfa: "INT", 0xfb: "IVR", 0xfc: "BAS", 0xfd: "VAR", 0xfe: "REL", 0xff: "SYS",
};

export type ProdosBlock = { block: number; role: "Directory" | "Master index" | "Index" | "Data"; offset: number };
type BlockOwner = { file: ProdosFile; allocation: ProdosBlock } | { conflict: Set<ProdosFile> };
export interface ProdosFile {
  path: string;
  entryBlock: number;
  entryOffset: number;
  kind: number;
  storage: string;
  type: string;
  aux: number;
  access: number;
  key: number;
  used: number;
  size: number;
  blocks: ProdosBlock[];
  warning?: string;
}

export function prodosFileLocation(file: ProdosFile, offset: number) {
  if (!Number.isInteger(offset) || offset < 0 || offset >= file.size) return undefined;
  const data = file.blocks.find(item => item.role === "Data" && item.offset === (offset & ~511));
  if (!data) return undefined; // A hole reads as zeros, but has no disk address.
  const sector = prodosSector(data.block, (offset >> 8) & 1), byte = offset & 255;
  return { block: data.block, sector, byte, image: sector * 256 + byte };
}

/** A sapling hole has a zero pointer to inspect, but no data sector. */
export function prodosSparsePointer(file: ProdosFile, offset: number) {
  if (file.kind !== 2 || file.warning || !Number.isInteger(offset) || offset < 0 ||
      offset >= file.size || prodosFileLocation(file, offset)) return;
  return prodosImageByte(file.key, Math.floor(offset / 512));
}

/** Decode the committed 140 KiB image without consulting DOS 3.3's VTOC or the guest. */
export function prodosCatalogue(image: Bytes) {
  if (image.length !== 280 * 512) return undefined;
  function read(block: number): number[] {
    const low = prodosSector(block, 0) * 256, high = prodosSector(block, 1) * 256;
    return Array.from({ length: 512 }, (_, i) => image[(i < 256 ? low : high) + (i & 255)]!);
  }
  const header = read(2);
  if (header[4]! <= 0xf0 || header[35] !== 39 || header[36] !== 13) return undefined;
  const path = "/" + name(header, 4), total = word(header, 41), bitmap = word(header, 39);
  if (total !== 280 || bitmap < 3 || bitmap >= total) throw new Error("Invalid ProDOS volume size or bitmap block.");
  const bits = read(bitmap);
  const free = Array.from({ length: total }, (_, i) => !!(bits[i >> 3]! & (0x80 >> (i & 7))));
  const root: number[] = [], files: ProdosFile[] = [], warnings: string[] = [];
  const owners = new Map<number, BlockOwner>();
  const visited = new Set([0, 1, bitmap]);

  // Claim once across the whole volume. A corrupt back-link or reused index cannot
  // recurse forever or turn a small image into an unbounded allocation table.
  function claim(block: number, file?: ProdosFile): boolean {
    if (block >= total) throw new Error(`Block ${block} is outside the disk.`);
    // Keep a disputed block occupied. It cannot be a new, unflushed allocation.
    const owner = owners.get(block);
    if (owner && file) {
      const conflict = "conflict" in owner ? owner.conflict : new Set([owner.file]);
      conflict.add(file);
      owners.set(block, { conflict });
      file.warning = `Block ${block} is repeated.`;
      return false;
    }
    if (visited.has(block)) throw new Error(`Block ${block} is repeated or reserved.`);
    visited.add(block);
    if (free[block]) warnings.push(`Block ${block} is marked free but used by ${file?.path ?? path}.`);
    return true;
  }

  function directory(first: number, parent: string, folder?: ProdosFile): void {
    let previous = 0, count = 0, expected = 0;
    for (let block = first; block; ) {
      if (!claim(block, folder)) return;
      const bytes = read(block);
      if (word(bytes, 0) !== previous) throw new Error(`Bad directory link at block ${block}.`);
      if (!previous) {
        if (folder && (bytes[4]! >> 4 !== 14 || bytes[35] !== 39 || bytes[36] !== 13)) {
          throw new Error(`Invalid subdirectory header at block ${block}.`);
        }
        expected = word(bytes, 37);
      }
      if (folder) folder.blocks.push({ block, role: "Directory", offset: folder.blocks.length * 512 });
      else root.push(block);
      for (let at = previous ? 4 : 43; at + 39 <= 512; at += 39) {
        const kind = bytes[at]! >> 4, type = bytes[at + 16]!;
        if (!kind) continue;
        count++;
        const file: ProdosFile = {
          path: parent + "/" + name(bytes, at), entryBlock: block, entryOffset: at, kind,
          storage: storage[kind] ?? `Storage ${kind}`, type: types[type] ?? `$${type.toString(16).toUpperCase().padStart(2, "0")}`,
          access: bytes[at + 30]!, aux: word(bytes, at + 31), key: word(bytes, at + 17), used: word(bytes, at + 19),
          size: word(bytes, at + 21) + bytes[at + 23]! * 65536, blocks: [],
        };
        files.push(file);
      }
      previous = block;
      block = word(bytes, 2);
    }
    if (count !== expected) warnings.push(`${parent} lists ${count} entries, header says ${expected}.`);
  }

  function allocate(file: ProdosFile, block: number, level: number, offset: number): void {
    if (!block || !claim(block, file)) return;
    const role = level === 2 ? "Master index" : level === 1 ? "Index" : "Data";
    file.blocks.push({ block, role, offset });
    if (!level) return;
    const index = read(block), stride = level === 2 ? 256 * 512 : 512;
    for (let i = 0; i < 256 && offset + i * stride < file.size; i++) {
      // Split pointers: all 256 low bytes, then all 256 high bytes.
      allocate(file, index[i]! + 256 * index[i + 256]!, level - 1, offset + i * stride);
    }
  }

  directory(2, path);
  // Scan nested directories before following data pointers into their blocks.
  const inspect = (file: ProdosFile, action: () => void) => {
    try {
      if (!file.key) throw new Error("Missing key block.");
      action();
      if (!file.warning && file.blocks.length !== file.used) throw new Error(`Found ${file.blocks.length} blocks, entry says ${file.used}.`);
    } catch (error) {
      file.warning = (error as Error).message;
      warnings.push(`${file.path}: ${file.warning}`);
    }
    for (const allocation of file.blocks) owners.set(allocation.block, { file, allocation });
  };
  for (const file of files) {
    if (file.kind === 13) inspect(file, () => directory(file.key, file.path, file));
  }
  for (const file of files) {
    if (file.kind === 13) continue;
    inspect(file, () => {
      const level = file.kind - 1;
      if (level > 2) throw new Error("Unsupported ProDOS storage type.");
      if (file.size > 512 * 256 ** level) throw new Error("File length exceeds its storage type.");
      allocate(file, file.key, level, 0);
    });
  }
  // Report all claimants together, regardless of directory order.
  for (const [block, owner] of owners) {
    if (!("conflict" in owner)) continue;
    const message = `Block ${block} is repeated across ${Array.from(owner.conflict, file => file.path).join(", ")}.`;
    for (const file of owner.conflict) file.warning = message;
    warnings.push(message);
  }
  // A directory slot can still be inspected when its path is ambiguous.
  const paths = new Map<string, ProdosFile | undefined>();
  for (const file of files) paths.set(file.path, paths.has(file.path) || file.warning ? undefined : file);
  return { path, total, bitmap, free, root, files, owners, warnings, fileAtPath: (path: string) => paths.get(path) };
}
export type ProdosCatalogue = NonNullable<ReturnType<typeof prodosCatalogue>>;
