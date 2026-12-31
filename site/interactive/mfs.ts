import { splitBytes } from "./byte-ranges.js";

/** Read-only Macintosh File System inspection. All disk offsets exclude Sony sector tags. */
type DiskBytes = readonly number[] | Uint8Array;
const sectorSize = 512, mdb = 2 * sectorSize;
const macRoman = new TextDecoder("macintosh");

export interface MfsFork {
  readonly firstBlock: number;
  readonly length: number;
  readonly allocated: number;
}
interface MfsFile {
  readonly name: string;
  readonly number: number;
  readonly directoryOffset: number;
  readonly data: MfsFork;
  readonly resource: MfsFork;
}
interface MfsSpan {
  readonly forkOffset: number;
  readonly block: number;
  readonly sector: number;
  readonly sectorOffset: number;
  readonly imageOffset: number;
  readonly bytes: Uint8Array;
}
/** Provisional lengths and allocation come from the File Manager while a fork is open. */
interface OpenFork extends MfsFork {
  readonly number: number;
  readonly fork: "data" | "resource";
}
export function inspectMfs(image: DiskBytes, ...open: OpenFork[]) {
  const word = (at: number) => image[at]! * 256 + image[at + 1]!;
  const long = (at: number) => word(at) * 65536 + word(at + 2);
  const bytes = (at: number, length: number) => Uint8Array.from(image.slice(at, at + length));
  const name = (at: number) => macRoman.decode(bytes(at + 1, image[at]!));
  if (image.length < mdb + 64 || word(mdb) !== 0xd2d7) throw new Error("No MFS volume signature on this disk.");
  const directory = word(mdb + 14) * sectorSize, directoryEnd = directory + word(mdb + 16) * sectorSize;
  const blockCount = word(mdb + 18), blockSize = long(mdb + 20), firstSector = word(mdb + 28);
  const mapEnd = mdb + 64 + Math.ceil(3 * blockCount / 2);
  if (!blockCount || !blockSize || blockSize % sectorSize || directory < mapEnd || directoryEnd <= directory
    || directoryEnd > image.length || firstSector * sectorSize < mapEnd
    || firstSector * sectorSize + blockCount * blockSize > image.length || image[mdb + 36]! > 27) {
    throw new Error("Invalid MFS volume geometry or name.");
  }

  const fork = (at: number): MfsFork => ({ firstBlock: word(at), length: long(at + 2), allocated: long(at + 6) });
  const files: MfsFile[] = [];
  for (let sector = directory; sector < directoryEnd; sector += sectorSize) {
    const end = sector + sectorSize;
    for (let at = sector; at < end && (image[at]! & 0x80);) {
      // File records are word-aligned and never continue into the next directory sector.
      if (at + 51 > end || !image[at + 50] || at + 51 + image[at + 50]! > end) {
        throw new Error("Invalid MFS directory entry.");
      }
      const file = { name: name(at + 50), number: long(at + 18), directoryOffset: at,
        data: fork(at + 22), resource: fork(at + 32) };
      for (const fork of open) if (file.number === fork.number) file[fork.fork] = fork;
      files.push(file);
      at += (51 + image[at + 50]! + 1) & ~1;
    }
  }

  const mapIndex = (block: number) => Math.floor((block - 2) * 3 / 2);
  const blockStart = (block: number) => firstSector * sectorSize + (block - 2) * blockSize;
  const validBlock = (block: number) => Number.isInteger(block) && block >= 2 && block < blockCount + 2;
  function allocationLink(block: number) {
    const pair = word(mdb + 64 + mapIndex(block));
    return block % 2 === 0 ? pair >>> 4 : pair & 0xfff;
  }

  function isFree(block: number) {
    return validBlock(block) && !owners.has(block) && allocationLink(block) === 0;
  }

  function allocationChain(fork: MfsFork) {
    const blocks: number[] = [];
    if (fork.firstBlock !== 0) {
      const seen = new Set<number>();
      let block = fork.firstBlock;
      for (;;) {
        if (!validBlock(block) || seen.has(block)) return { blocks, error: "Invalid MFS allocation chain." };
        seen.add(block);
        blocks.push(block);
        block = allocationLink(block);
        if (block === 1) break;
      }
    }
    if (blocks.length * blockSize !== fork.allocated || fork.length > fork.allocated) {
      return { blocks, error: "Fork length and allocation chain disagree." };
    }
    return { blocks };
  }

  // A fork owns whole allocation blocks, including the padding beyond its EOF.
  // A damaged chain can contest a block but cannot establish a reverse link.
  type Claim = { file: MfsFile; fork: "data" | "resource"; index: number; error?: string };
  const owners = new Map<number, Claim>(), conflicts = new Map<number, string>();
  for (const file of files) {
    for (const fork of ["data", "resource"] as const) {
      const { blocks, error } = allocationChain(file[fork]);
      for (const [index, block] of blocks.entries()) {
        const owner = owners.get(block);
        if (!owner) owners.set(block, { file, fork, index, error });
        else conflicts.set(block, `Block ${block} is shared by ${owner.file.name} (${owner.fork}) and ${file.name} (${fork}).`);
      }
    }
  }

  function blockAt(imageOffset: number) {
    const position = imageOffset - firstSector * sectorSize;
    if (!Number.isInteger(imageOffset) || position < 0 || position >= blockCount * blockSize) return;
    return 2 + Math.floor(position / blockSize);
  }

  /** A block can still belong to a fork when every byte in it lies beyond EOF. */
  function allocation(block: number) {
    if (!validBlock(block)) return;
    const imageOffset = blockStart(block), link = allocationLink(block), claim = owners.get(block);
    const problem = conflicts.get(block) ?? claim?.error ?? (link && !claim ? "Allocated without a directory owner." : undefined);
    const offset = (claim?.index ?? 0) * blockSize;
    const owner = claim && !problem ? { file: claim.file, fork: claim.fork, offset,
      length: Math.max(0, Math.min(blockSize, claim.file[claim.fork].length - offset)) } : undefined;
    return { block, imageOffset, sector: imageOffset / sectorSize, mapIndex: mapIndex(block), link, owner, problem,
      bytes: () => bytes(imageOffset, blockSize) };
  }

  /** Resolve a driver byte through the allocation chain, excluding metadata and fork padding. */
  function fileAt(imageOffset: number) {
    const block = blockAt(imageOffset);
    if (block === undefined || conflicts.has(block)) return;
    const owner = owners.get(block);
    if (!owner || owner.error) return;
    const { file, fork, index } = owner;
    const offset = index * blockSize + imageOffset - blockStart(block);
    if (offset < file[fork].length) return { file, fork, offset };
  }

  function locate(fork: MfsFork, offset: number, count: number) {
    const { blocks, error } = allocationChain(fork), spans: MfsSpan[] = [];
    if (error) throw new Error(error);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= Math.max(1, fork.length)) {
      throw new RangeError("Offset is outside this fork.");
    }
    if (!Number.isSafeInteger(count) || count < 1) throw new RangeError("Choose a positive byte count.");
    for (const { offset: pos, length } of splitBytes(offset, Math.min(count, fork.length - offset), sectorSize)) {
      const block = blocks[Math.floor(pos / blockSize)]!;
      const imageOffset = blockStart(block) + pos % blockSize;
      const sectorOffset = imageOffset % sectorSize;
      spans.push({ forkOffset: pos, block, sector: Math.floor(imageOffset / sectorSize), sectorOffset,
        imageOffset, bytes: bytes(imageOffset, length) });
    }
    return { blocks, spans };
  }
  function readFork(fork: MfsFork): Uint8Array {
    const { spans } = locate(fork, 0, Math.max(1, fork.length));
    const result = new Uint8Array(fork.length);
    for (const span of spans) result.set(span.bytes, span.forkOffset);
    return result;
  }
  /** Follow the same allocation chain as the inspector. Leave the mounted image untouched. */
  function copyWithByte(fork: MfsFork, offset: number, value: number): Uint8Array {
    if (!Number.isInteger(value) || value < 0 || value > 255) throw new RangeError("Choose a byte from 0 to 255.");
    const [span] = locate(fork, offset, 1).spans;
    if (!span) throw new RangeError("Cannot select a byte in an empty fork.");
    const conflict = conflicts.get(span.block);
    if (conflict) throw new Error(conflict);
    const copy = Uint8Array.from(image);
    copy[span.imageOffset] = value;
    return copy;
  }
  return { name: name(mdb + 36), created: long(mdb + 2), files, blockCount, blockSize, firstSector, conflicts,
    directory, directoryEnd, mapEnd, nextFile: long(mdb + 30), freeBlocks: word(mdb + 34),
    blockAt, allocation, isFree, locate, fileAt, readFork, copyWithByte };
}

/** Match by name across volumes. Each fork has its own allocation chain and logical end. */
export function compareMfsForks(volume: ReturnType<typeof inspectMfs>, file: MfsFile, other: ReturnType<typeof inspectMfs>) {
  const copy = other.files.find(entry => entry.name === file.name);
  if (!copy) return;
  function compare(a: MfsFork, b: MfsFork) {
    const left = volume.readFork(a), right = other.readFork(b);
    const common = Math.min(left.length, right.length);
    let offset = 0;
    while (offset < common && left[offset] === right[offset]) offset++;
    return { length: left.length, otherLength: right.length,
      firstDifference: offset === left.length && offset === right.length ? undefined : offset };
  }
  return { number: copy.number, data: compare(file.data, copy.data), resource: compare(file.resource, copy.resource) };
}
