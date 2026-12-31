import type { createApple2Session } from "./apple2-session.js";
import type { MliCall, OpenFile } from "./apple2-mli.js";
import { mliFields } from "./apple2-mli-parameters.js";
import { matchesProdosBuffer, prodosBufferFilled, prodosDelivery, validProdosFill,
  type ProdosDelivery, type ProdosFill, type ProdosReadTrace } from "./apple2-prodos-read.js";
import { splitBytes } from "./byte-ranges.js";
import { prodosFileLocation, prodosImageByte, type ProdosCatalogue, type ProdosFile } from "./prodos-catalogue.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];

/**
 * The ProDOS 2.4.3 open file table in Language Card bank 1 can be ahead
 * of the directory. Check each 32-byte record against the observed OPEN
 * and its directory slot before using the live mark or pending pointers.
 */
function openRecord(machine: Machine, volume: ProdosCatalogue, open: OpenFile) {
  if (open.ref < 1 || open.ref > 8 || open.buffer + 1024 > 0xc000) return;
  const file = volume.fileAtPath(open.path);
  if (!file || file.kind > 2) return;
  const record = 0xd800 + (open.ref - 1) * 32;
  const byte = (offset: number) => machine.bank1.read(record - 0xd000 + offset);
  const word = (offset: number) => byte(offset) | byte(offset + 1) << 8;
  const triple = (offset: number) => word(offset) | byte(offset + 2) << 16;
  if (byte(0) !== open.ref || byte(1) !== 0x60 || word(4) !== file.entryBlock ||
      4 + (byte(6) - 1) * 39 !== file.entryOffset) return;
  const kind = byte(7), key = word(12), data = word(16), mark = triple(18), eof = triple(21);
  if (!key || key >= volume.total || mark > eof || eof > 256 * 512) return;
  return { file, record, key, data, mark, eof, buffer: open.buffer, indexBlock: word(14), kind };
}

// While promoting a seedling, ProDOS writes the first index before
// changing the record's storage type. The key and index already agree.
export function writingProdosIndex(machine: Machine, volume: ProdosCatalogue, open: OpenFile, block: number) {
  const record = openRecord(machine, volume, open);
  if (!record || record.key !== block || record.indexBlock !== block) return false;
  const { file, kind } = record;
  if (file.kind === 2) return kind === 2 && file.key === block;
  const index = open.buffer + 512;
  return (kind === 1 || kind === 2) && !volume.owners.has(block) &&
    machine.ram.read(index) + 256 * machine.ram.read(index + 256) === file.key;
}

export function prodosOpenFile(machine: Machine, volume: ProdosCatalogue, open: OpenFile) {
  const record = openRecord(machine, volume, open);
  if (!record) return;
  const { kind, indexBlock, ...state } = record;
  const { key, file, data, eof } = state;
  if (kind === 1 && file.kind === 1 && key === file.key) return { ...state, index: undefined, blocks: [key] };

  // During promotion the original seedling becomes pointer zero. The low
  // and high pointer bytes are in separate pages in the OPEN buffer.
  const reserved = (block: number) => block < 2 || block >= volume.total || block === volume.bitmap || volume.root.includes(block);
  if (kind !== 2 || indexBlock !== key || reserved(key) || key === data) return;
  const index = open.buffer + 512;
  const blocks: number[] = [];
  const seen = new Set([key]);
  for (let i = 0; i * 512 < eof; i++) {
    const block = machine.ram.read(index + i) | machine.ram.read(index + 256 + i) << 8;
    blocks.push(block);
    if (!block) continue; // Unallocated or sparse.
    const owner = volume.owners.get(block);
    if (reserved(block) || seen.has(block) || owner && ("conflict" in owner || owner.file !== file ||
        owner.allocation.role !== "Data" || owner.allocation.offset !== i * 512)) return;
    seen.add(block);
  }
  if (file.kind === 1 ? blocks[0] !== file.key || volume.owners.has(key) : key !== file.key) return;
  return { ...state, index, blocks };
}

type LiveFile = NonNullable<ReturnType<typeof prodosOpenFile>>;

/** The driver has already been checked against the sector and its 256 bytes. */
export function pendingProdosByte(machine: Machine, volume: ProdosCatalogue, open: OpenFile, block: number, byte: number) {
  const live = prodosOpenFile(machine, volume, open);
  if (!live || !block || live.data !== block || live.eof !== open.eof) return;
  const offset = live.blocks.indexOf(block) * 512 + byte;
  if (offset >= 0 && offset < live.eof) return { name: open.path, offset, pending: true };
}

interface TransferRange {
  offset: number; address: number; length: number;
  block?: number; pending?: boolean; sparse?: boolean; index?: number; indexRam?: number;
}

/** Split a transfer at file block boundaries, never at caller page boundaries. */
export function prodosTransferRanges(call: MliCall, file?: ProdosFile, live?: LiveFile) {
  const { count, actual, buffer } = mliFields(call);
  const rows: TransferRange[] = [];
  if (!count || buffer === undefined || call.result?.error || !call.path) return rows;
  // READ can ask for more bytes than exist (for example the SYS launcher).
  const limit = !call.result && call.command === 0xca ? live?.eof ?? file?.size : undefined;
  const bytes = Math.min(actual ?? count, (limit ?? Infinity) - call.mark);
  // A write can extend the published file within its last block.
  for (const { offset, length } of splitBytes(call.mark, bytes, 512, file?.size)) {
    const number = Math.floor(offset / 512);
    const address = buffer + offset - call.mark;
    const committed = file && !file.warning && prodosFileLocation(file, offset);
    if (committed) {
      rows.push({ offset, address, length, block: committed.block, index: file.kind === 2 ? file.key : undefined });
    } else {
      const block = live && offset < live.eof && live.blocks[number];
      if (block) rows.push({ offset, address, length, block, pending: true, indexRam: live?.index });
      else if (file && !file.warning && file.kind === 2 && offset < file.size) {
        rows.push({ offset, address, length, sparse: true, index: file.key });
      } else rows.push({ offset, address, length });
    }
  }
  return rows;
}

export interface ProdosAllocation {
  storage: string; key: number; size: number;
  open?: { key: number; mark: number; eof: number; index?: number };
  cache?: { previous?: ProdosFill; fill?: ProdosFill; zeroed?: true };
  ranges: (TransferRange & {
    disk?: number[];
    buffer?: { address: number; bytes: number[] };
    delivery?: ProdosDelivery;
  })[];
}

export function prodosCacheSource(allocation: ProdosAllocation, range: ProdosAllocation["ranges"][number]) {
  const previous = allocation.cache?.previous;
  if (previous && range.delivery?.kind === "cache" && range.block === previous.block &&
      range.delivery.source === previous.buffer + range.offset % 512) return previous;
}

/** Only the data half of the 1 KiB OPEN buffer is a candidate. The file
 * record can still name the old block after a seek into a sparse hole. */
function cacheChange(machine: Machine, image: readonly number[], call: MliCall, live: LiveFile,
  trace: ProdosReadTrace, previous?: ProdosFill): ProdosAllocation["cache"] {
  const { buffer, data, blocks, mark } = live;
  const { command, pc } = call;
  if (call.result?.error || buffer !== trace.buffer) return;
  if (data && blocks.includes(data) && prodosBufferFilled(trace, data) && matchesProdosBuffer(machine, image, buffer, data)) {
    return { previous, fill: { command, pc, buffer, block: data, ticks: machine.clock.ticks } };
  }
  if (!previous) return;
  if (command === 0xce && blocks[Math.floor(mark / 512)] === 0) {
    for (let i = 0; i < 512; i++) if (machine.ram.read(buffer + i) !== 0) return;
    return { previous, zeroed: true };
  }
  return { previous };
}

/** A block pointer says where bytes belong. Only a separate look at the
 * medium and the resident data block tells us which bytes each holds. */
export function prodosDiskSample(image: readonly number[], block: number, offset: number, length: number) {
  return Array.from({ length: Math.min(length, 8) }, (_, i) => image[prodosImageByte(block, offset + i)]!);
}

export function prodosBufferAddress(live: LiveFile | undefined, block: number, offset: number) {
  if (!live || live.blocks[Math.floor(live.mark / 512)] === 0) return;
  if (live.data === block && live.blocks[Math.floor(offset / 512)] === block) return live.buffer + offset % 512;
}

export function prodosAllocation(machine: Machine, image: readonly number[], volume: ProdosCatalogue,
  call: MliCall, open?: OpenFile, reading?: ProdosReadTrace): ProdosAllocation | undefined {
  const file = volume.fileAtPath(call.path);
  if (!file) return;
  const live = open && prodosOpenFile(machine, volume, open);
  const allocation: ProdosAllocation = { storage: file.storage, key: file.key, size: file.size, ranges: [] };
  if (live) {
    const { key, mark, eof, index } = live;
    allocation.open = { key, mark, eof, index };
    if (reading) allocation.cache = cacheChange(machine, image, call, live, reading, open?.fill);
  }
  for (const range of prodosTransferRanges(call, file, live)) {
    const { block, offset, length, address } = range;
    const row: ProdosAllocation["ranges"][number] = range;
    allocation.ranges.push(row);
    if (block === undefined) {
      if (range.sparse && call.command === 0xca && address + length <= 0xc000 &&
          live?.blocks[Math.floor(offset / 512)] === 0) {
        let i = 0;
        while (i < length && machine.ram.read(address + i) === 0) i++;
        if (i === length) row.delivery = { kind: "zero" };
      }
      continue;
    }
    row.disk = prodosDiskSample(image, block, offset, length);
    const buffer = prodosBufferAddress(live, block, offset);
    if (buffer !== undefined) {
      row.buffer = { address: buffer, bytes: row.disk.map((_, i) => machine.ram.read(buffer + i)) };
    }
    if (reading && address + length <= 0xc000) {
      const delivery = prodosDelivery(reading, block, offset, address, length);
      if (delivery) row.delivery = delivery;
    }
  }
  return allocation;
}

/** Validate saved evidence against the returned count and the old EOF.
 * The disk in the checkpoint may already have a different allocation. */
export function validProdosAllocation(call: MliCall, allocation: ProdosAllocation) {
  const valid = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;
  const block = (n: number) => valid(n, 279) && n >= 2;
  const index = (n: number) => valid(n, 0xbe00);
  if (!allocation || !call.path || !["Seedling", "Sapling", "Tree", "Directory"].includes(allocation.storage) ||
      !block(allocation.key) || !valid(allocation.size, 0xffffff) || !Array.isArray(allocation.ranges)) return false;
  const { open, ranges } = allocation;
  if (open !== undefined && (!open || !block(open.key) || !valid(open.eof, 256 * 512) || !valid(open.mark, open.eof) ||
      open.index !== undefined && !index(open.index))) return false;
  const cache = allocation.cache;
  if (cache !== undefined) {
    if (!cache || !open || !call.result || call.result.error || ![0xc8, 0xca, 0xce].includes(call.command)) return false;
    const { previous, fill, zeroed } = cache;
    if (previous !== undefined && (!validProdosFill(previous) || call.command === 0xc8)) return false;
    if (fill !== undefined && (!validProdosFill(fill) || fill.pc !== call.pc || fill.command !== call.command)) return false;
    if (previous && fill && (previous.buffer !== fill.buffer || previous.ticks >= fill.ticks)) return false;
    if (zeroed !== undefined && (zeroed !== true || call.command !== 0xce || fill)) return false;
    const base = (fill ?? previous)?.buffer;
    if (base === undefined || open.index !== undefined && open.index !== base + 512 ||
        call.command === 0xc8 && mliFields(call).buffer !== base) return false;
  }
  const { actual, buffer } = mliFields(call);
  let i = 0;
  for (const { offset, length } of splitBytes(call.mark, actual ?? 0, 512, allocation.size)) {
    const row = ranges[i++];
    const sample = (bytes?: number[]) => Array.isArray(bytes) && bytes.length === Math.min(length, 8) && bytes.every(b => valid(b, 255));
    if (!row || row.offset !== offset || row.length !== length || row.address !== buffer! + offset - call.mark ||
        row.index !== undefined && row.index !== allocation.key ||
        row.indexRam !== undefined && row.indexRam !== open?.index ||
        row.pending !== undefined && (row.pending !== true || !open || !row.block) ||
        row.sparse !== undefined && (row.sparse !== true || row.block !== undefined || !row.index || offset >= allocation.size)) return false;
    const { delivery } = row;
    if (delivery !== undefined && (!delivery || call.command !== 0xca || row.address + length > 0xc000 ||
        (delivery.kind === "zero" ? !row.sparse : !row.block || !["sector", "cache"].includes(delivery.kind) ||
          !valid(delivery.source, 0xc000 - length)))) return false;
    if (row.block === undefined) {
      if (row.disk !== undefined || row.buffer !== undefined) return false;
    } else if (!block(row.block) || !sample(row.disk) || row.buffer !== undefined &&
        (!open || !row.buffer || !valid(row.buffer.address, 0xc000 - length) || !sample(row.buffer.bytes))) return false;
  }
  return i === ranges.length;
}
