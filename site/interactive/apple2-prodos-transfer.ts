import type { createApple2Session } from "./apple2-session.js";
import { mliFields, type MliCall, type OpenFile } from "./apple2-mli.js";
import { prodosFileLocation, type ProdosCatalogue, type ProdosFile } from "./prodos-catalogue.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];

/**
 * The ProDOS 2.4.3 open file table in Language Card bank 1 can be ahead
 * of the directory. Check each 32-byte record against the observed OPEN
 * and its directory slot before using the live mark or pending pointers.
 */
export function prodosOpenFile(machine: Machine, volume: ProdosCatalogue, open: OpenFile) {
  if (open.ref < 1 || open.ref > 8 || open.buffer + 1024 > 0xc000) return;
  const matches = volume.files.filter(file => file.path === open.path);
  const file = matches[0];
  if (!file || matches.length !== 1 || file.warning || file.kind > 2) return;
  const record = 0xd800 + (open.ref - 1) * 32;
  const byte = (offset: number) => machine.bank1.read(record - 0xd000 + offset);
  const word = (offset: number) => byte(offset) | byte(offset + 1) << 8;
  const triple = (offset: number) => word(offset) | byte(offset + 2) << 16;
  if (byte(0) !== open.ref || byte(1) !== 0x60 || word(4) !== file.entryBlock ||
      4 + (byte(6) - 1) * 39 !== file.entryOffset) return;
  const kind = byte(7), key = word(12), data = word(16), mark = triple(18), eof = triple(21);
  if (!key || key >= volume.total || mark > eof || eof > 256 * 512) return;
  const state = { file, record, key, data, mark, eof };
  if (kind === 1 && file.kind === 1 && key === file.key) return { ...state, index: undefined, blocks: [key] };

  // During promotion the original seedling becomes pointer zero. The low
  // and high pointer bytes are in separate pages in the OPEN buffer.
  const reserved = (block: number) => block < 2 || block >= volume.total || block === volume.bitmap || volume.root.includes(block);
  if (kind !== 2 || word(14) !== key || reserved(key) || key === data) return;
  const index = open.buffer + 512;
  const blocks: number[] = [];
  const seen = new Set([key]);
  for (let i = 0; i * 512 < eof; i++) {
    const block = machine.ram.read(index + i) | machine.ram.read(index + 256 + i) << 8;
    blocks.push(block);
    if (!block) continue; // Unallocated or sparse.
    const owner = volume.owners.get(block);
    if (reserved(block) || seen.has(block) || owner && (owner.file !== file ||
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

/** Split a transfer at file block boundaries, never at caller page boundaries. */
export function prodosTransferRanges(call: MliCall, file?: ProdosFile, live?: LiveFile) {
  const { count, actual, buffer } = mliFields(call);
  const rows: { offset: number; address: number; length: number; block?: number; pending?: boolean; sparse?: boolean;
    index?: number; indexRam?: number }[] = [];
  if (!count || buffer === undefined || call.result?.error || !call.path) return rows;
  // READ can ask for more bytes than exist (for example the SYS launcher).
  const limit = !call.result && call.command === 0xca ? live?.eof ?? file?.size : undefined;
  const end = Math.min(call.mark + (actual ?? count), limit ?? Infinity);
  for (let offset = call.mark; offset < end;) {
    const number = Math.floor(offset / 512);
    const published = file && offset < file.size ? file.size : Infinity;
    const length = Math.min(end - offset, published - offset, 512 - (offset & 511));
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
    offset += length;
  }
  return rows;
}
