/** DOS-order sector numbers below are indices into a 35 × 16 × 256-byte image. */
export const vtoc = 17 * 16;
export const sectorLabel = (index: number) => `T${Math.floor(index / 16)} S${index % 16}`;
const word = (bytes: readonly number[], at: number) => bytes[at]! + 256 * bytes[at + 1]!;

function pointer(bytes: readonly number[], at: number): number | undefined {
  const track = bytes[at]!, sector = bytes[at + 1]!;
  if (track === 0) return undefined;
  if (track >= 35 || sector >= 16) throw new Error(`Sector pointer T${track} S${sector} is outside the disk.`);
  return track * 16 + sector;
}

/** Catalogue and T/S list sectors both keep the next link at +$01. */
function* chain(bytes: readonly number[], first: number | undefined): Generator<number> {
  const visited = new Set<number>();
  for (let index = first; index !== undefined; index = pointer(bytes, index * 256 + 1)) {
    if (visited.has(index)) throw new Error(`Sector chain loops at ${sectorLabel(index)}.`);
    visited.add(index); yield index;
  }
}

export interface Dos33File {
  readonly name: string;
  readonly type: string;
  readonly locked: boolean;
  readonly count: number;
  readonly entry: number; // Absolute byte offset of the catalogue entry.
}
const types: Readonly<Record<number, string>> = { 0: "T", 1: "I", 2: "A", 4: "B", 8: "S", 16: "R", 32: "AA", 64: "BB" };

export function dos33Catalogue(bytes: readonly number[]) {
  const base = vtoc * 256;
  if (bytes.length !== 35 * 16 * 256 || bytes[base + 0x34] !== 35 || bytes[base + 0x35] !== 16 || word(bytes, base + 0x36) !== 256) {
    throw new Error("No standard 35-track DOS 3.3 volume table was found.");
  }
  const files: Dos33File[] = [], sectors: number[] = [];
  const volume = { number: bytes[base + 6]!, files, sectors };
  for (const index of chain(bytes, pointer(bytes, base + 1))) {
    sectors.push(index);
    for (let offset = 0x0b; offset < 256; offset += 35) {
      const entry = index * 256 + offset;
      if (bytes[entry] === 0) return volume; // First unused slot ends the catalogue.
      if (bytes[entry] === 0xff) continue; // Deleted file.
      const flags = bytes[entry + 2]!;
      const name = bytes.slice(entry + 3, entry + 33).map(byte => {
        const char = byte & 0x7f;
        return char >= 0x20 && char < 0x7f ? String.fromCharCode(char) : "·";
      }).join("").trimEnd();
      files.push({ entry, name, type: types[flags & 0x7f] ?? "?", locked: Boolean(flags & 0x80), count: word(bytes, entry + 33) });
    }
  }
  return volume;
}

export interface Dos33FileSector {
  readonly index: number;
  readonly label: string;
  readonly detail: string;
  readonly fileSector?: number;
  readonly listStart?: number;
}

/** Both BASIC file types prefix their tokenized program with a little-endian length. */
export function dos33BasicLength(image: readonly number[], sector: number): number {
  return word(image, sector * 256);
}

/** The first four bytes of file sector zero are little-endian load address and payload length. */
export function dos33BinaryHeader(image: readonly number[], sector: number) {
  const base = sector * 256;
  return { address: word(image, base), length: word(image, base + 2) };
}

/** Follow the selected file's lists. A sparse slot consumes a file position but supplies no disk sector. */
export function dos33FileSectors(bytes: readonly number[], file: Dos33File): Dos33FileSector[] {
  const catalog = Math.floor(file.entry / 256), offset = file.entry % 256;
  const firstList = pointer(bytes, file.entry);
  if (firstList === undefined) throw new Error("The file has no track/sector list.");
  const result: Dos33FileSector[] = [{ index: catalog, label: "Catalogue entry", detail: `${file.name} starts at +$${offset.toString(16).toUpperCase()}. Its first two bytes point to the T/S list at ${sectorLabel(firstList)}.` }];
  for (const index of chain(bytes, firstList)) {
    const base = index * 256, first = word(bytes, base + 5);
    result.push({ index, listStart: first, label: "T/S list", detail: `The next list pointer is at +$01. Pairs from +$0C describe file sectors starting at ${first}.` });
    for (let at = 0x0c; at < 256; at += 2) {
      const data = pointer(bytes, base + at);
      if (data === undefined) continue;
      const n = first + (at - 0x0c) / 2;
      if (result.length > 35 * 16) throw new Error("The file references more sectors than fit on this disk.");
      let header = "";
      if (n === 0 && (file.type === "A" || file.type === "I")) {
        const language = file.type === "A" ? "Applesoft" : "Integer BASIC";
        header = ` The first word gives the ${language} length (${dos33BasicLength(bytes, data)} bytes).`;
      }
      if (file.type === "B" && n === 0) {
        const { address, length } = dos33BinaryHeader(bytes, data);
        header = ` The binary header gives load address $${address.toString(16).toUpperCase().padStart(4, "0")} and length ${length} bytes.`;
      }
      result.push({ index: data, fileSector: n, label: `File sector ${n}`,
        detail: `Referenced by ${sectorLabel(index)} at +$${at.toString(16).toUpperCase().padStart(2, "0")}.${header}` });
    }
  }
  return result;
}

export function dos33HeaderSize(file: Dos33File): number {
  return file.type === "B" ? 4 : file.type === "A" || file.type === "I" ? 2 : 0;
}

/** DOS counts the header in file offsets. Only BASIC and binary headers give an exact end. */
export function dos33FileLayout(image: readonly number[], file: Dos33File) {
  const sectors = dos33FileSectors(image, file);
  const header = dos33HeaderSize(file);
  const first = sectors.find(s => s.fileSector === 0);
  const length = first && header ? word(image, first.index * 256 + header - 2) : undefined;
  const allocatedEnd = 256 * Math.max(...sectors.map(s => (s.fileSector ?? -1) + 1));
  const end = length !== undefined ? header + length : header ? 0 : allocatedEnd;

  function locate(offset: number) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= end) return;
    const number = Math.floor(offset / 256);
    const lists = sectors.filter(s => s.listStart !== undefined && number >= s.listStart && number < s.listStart + 122);
    if (lists.length !== 1) return;
    const data = sectors.find(s => s.fileSector === number);
    if (data) return { sector: data, byte: offset % 256, hole: false };
    // The pair is the only evidence on disk for this unallocated position.
    const list = lists[0]!;
    return { sector: list, byte: 0x0c + 2 * (number - list.listStart!), hole: true };
  }
  return { sectors, header, end, locate };
}

/** Resolve a byte in the mounted image using the logical sector numbers in each file's T/S lists. */
export function dos33FileByteLookup(image: readonly number[], files: readonly Dos33File[]) {
  type Allocation = { file: Dos33File; fileSector: number; header: number; end: number };
  const allocations = new Map<number, Allocation[]>();
  for (const file of files) {
    let layout: ReturnType<typeof dos33FileLayout>;
    try { layout = dos33FileLayout(image, file); }
    catch { continue; } // A damaged file must not prevent inspection of the rest of the disk.
    const { sectors, header, end } = layout;
    for (const { index, fileSector } of sectors) {
      if (fileSector === undefined) continue;
      const owners = allocations.get(index) ?? [];
      owners.push({ file, fileSector, header, end });
      allocations.set(index, owners);
    }
  }
  return (index: number, offset: number) => (allocations.get(index) ?? []).map(({ file, fileSector, header, end }) => {
    const fileOffset = fileSector * 256 + offset, padding = fileOffset >= end;
    const payloadOffset = header && !padding && fileOffset >= header ? fileOffset - header : undefined;
    return { name: file.name, fileOffset, payloadOffset, padding };
  });
}
