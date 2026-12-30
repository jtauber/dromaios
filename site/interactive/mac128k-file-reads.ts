import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { checkUnsigned } from "../../src/components/validation.js";
import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacCallStack, MacFrame } from "./mac128k-call-stack.js";
import type { DiskCompletion } from "./mac128k-disk-io.js";
import { macFileTransfer, macOpenFile } from "./mac128k-file-manager.js";
import type { createMacFileStops, MacFileByte } from "./mac128k-file-stops.js";
import { macRamOffset, mountedMacDisk, ramLong, ramPointer, ramSignedWord, ramText, ramWord } from "./mac128k-inspection.js";
import type { MacTrapCatalogue } from "./mac128k-toolbox.js";
import { inspectMfs } from "./mfs.js";

type Boundary = ReturnType<typeof stepMac128k>;
type Stops = ReturnType<typeof createMacFileStops>;

// Both a Sony read and a cache copy move a run of image bytes to RAM.
interface Transfer { readonly image: number; readonly address: number; readonly length: number }
interface Copy extends Transfer { readonly source: number; readonly caller: number }
export interface PendingFileRead {
  readonly frame: number;
  readonly cached?: number;
  readonly loads: readonly Transfer[];
  readonly copies: readonly Copy[];
  readonly detached?: true;
}

/** The original ROM keeps a sector tag immediately before the VCB's shared buffer. */
export function macFileCache(board: Mac128k, vcb: number) {
  if (!vcb || macRamOffset(board, vcb, 88) !== vcb || !ramWord(board, vcb + 72)) return;
  const buffer = macRamOffset(board, ramPointer(board, vcb + 84), 512);
  if (!buffer || buffer < 2) return;
  const tag = ramWord(board, buffer - 2);
  return { buffer, sector: tag & 0x7fff, dirty: !!(tag & 0x8000) };
}

function openFork(board: Mac128k, ref: number) {
  const file = macOpenFile(board, ref);
  if (!file?.volume) return;
  const vcb = macRamOffset(board, file.volume, 88);
  if (!vcb || ramWord(board, vcb + 8) !== 0xd2d7) return;
  const length = board.ram.read(vcb + 44);
  if (length > 27) return;
  const drive = ramWord(board, vcb + 72);
  const fork: MacFileByte["fork"] = board.ram.read(file.record + 4) & 2 ? "resource" : "data";
  return { vcb, record: file.record, number: file.number, fork, first: ramWord(board, file.record + 6),
    volume: ramText(board, vcb + 45, length), created: ramLong(board, vcb + 10),
    drive: drive === 1 ? "internal" as const : drive === 2 ? "external" as const : undefined };
}

function begin(board: Mac128k, frame: MacFrame, catalogue: MacTrapCatalogue) {
  const { trapOpcode, parameterBlock } = frame.call;
  if (trapOpcode !== 0xa002 || parameterBlock === undefined) return;
  const trap = catalogue.files.get(trapOpcode);
  const io = trap && macFileTransfer(board, trap, parameterBlock);
  if (!io || !io.buffer || !io.requested) return;
  const ref = io.slots.get("ioRefNum"), result = io.slots.get("ioResult");
  const actual = io.slots.get("ioActCount"), position = io.slots.get("ioPosOffset");
  if (ref === undefined || result === undefined || actual === undefined || position === undefined) return;
  const reference = ramSignedWord(board, ref), file = openFork(board, reference);
  if (!file) return;
  // An offline volume may ask for its disk during this very call.
  const medium = file.drive ? mountedMacDisk(board, file.drive) : undefined;
  return { frame, file, reference, medium, ref, result, actual, position,
    block: io.block, buffer: io.buffer, requested: io.requested,
    cached: file.drive ? macFileCache(board, file.vcb)?.sector : undefined,
    loads: [] as Transfer[], copies: [] as Copy[] };
}
type Active = NonNullable<ReturnType<typeof begin>>;

function observeCopy(board: Mac128k, read: Active, { a0, a1, d0, physicalPc }: Boundary["before"]) {
  const cache = macFileCache(board, read.file.vcb);
  if (!cache || cache.sector >= Mac400kDisk.size / 512 || !d0 || d0 > 512) return;
  const source = macRamOffset(board, a0, d0, false), address = macRamOffset(board, a1, d0, false);
  const buffer = macRamOffset(board, read.buffer, 1, false);
  if (source === undefined || address === undefined || buffer === undefined
    || source < cache.buffer || source + d0 > cache.buffer + 512
    || address < buffer || address + d0 > buffer + read.requested) return;
  read.copies.push({ source, address, length: d0, image: cache.sector * 512 + source - cache.buffer, caller: physicalPc });
}

function covers(run: Transfer, image: number, address: number, length: number) {
  const delta = image - run.image;
  return delta >= 0 && delta + length <= run.length && run.address + delta === address;
}

function stillOpen(board: Mac128k, read: Active) {
  const { file, reference } = read;
  if (ramSignedWord(board, read.ref) !== reference) return;
  const current = openFork(board, reference);
  if (current && current.record === file.record && current.number === file.number
    && current.vcb === file.vcb && current.created === file.created && current.volume === file.volume
    && current.fork === file.fork && current.first === file.first) return current;
}

function finish(board: Mac128k, read: Active, stops: Stops) {
  const { file, reference, block, requested, frame } = read;
  const status = ramSignedWord(board, read.result), count = ramLong(board, read.actual);
  // eofErr may still have delivered the last bytes. The returned mark is exclusive.
  const end = ramLong(board, read.position), offset = end - count;
  if ((status !== 0 && status !== -39) || !count || count > requested || offset < 0) return;
  const current = stillOpen(board, read), buffer = macRamOffset(board, read.buffer, count, false);
  if (!current?.drive || !buffer || ramLong(board, file.record + 16) !== end) return;
  const drive = current.drive, medium = mountedMacDisk(board, drive);
  if (!medium || (read.medium !== undefined && read.medium !== medium)) return;
  let volume: ReturnType<typeof inspectMfs>;
  try { volume = inspectMfs(medium.snapshot()); }
  catch { return; }
  const entry = volume.files.find(e => e.number === file.number);
  if (!entry || volume.created !== file.created || volume.name !== file.volume
    || entry[file.fork].firstBlock !== file.first || entry[file.fork].length < end
    || volume.files.some(e => e !== entry && (e.number === entry.number || e.name === entry.name))) return;
  const start = { drive, volume: file.volume, created: file.created, number: file.number, name: entry.name, fork: file.fork, offset };
  let spans;
  try { spans = volume.locate(entry[file.fork], offset, count).spans; }
  catch { return; }
  if (spans.some(span => volume.conflicts.has(span.block))) return;
  const ranges = spans.map(({ forkOffset, sector, imageOffset, bytes }) => {
    const address = buffer + forkOffset - offset, length = bytes.length;
    const copy = read.copies.find(c => covers(c, imageOffset, address, length));
    const source = copy && copy.source + imageOffset - copy.image;
    const loaded = read.loads.some(load => covers(load, imageOffset, source ?? address, length));
    const path = loaded ? (copy ? "Cache refill" : "Direct read")
      : copy && read.cached === sector ? "Cache hit" : "Source unconfirmed";
    return { forkOffset, sector, imageOffset, address, length, path, source, caller: copy?.caller };
  });
  const preview = Array.from({ length: Math.min(count, 32) }, (_, i) => board.ram.read(buffer + i));
  return { start, medium, reference, record: file.record, vcb: file.vcb, block, buffer, requested, status, count,
    caller: frame.call.caller, returnPc: frame.call.returnPc, ranges, preview,
    hits: stops.matchRead(board, volume, start, buffer, count) };
}
export type MacFileRead = NonNullable<ReturnType<typeof finish>>;

/** Preserve evidence for active _Read calls independently of the visible histories. */
export class MacFileReads {
  #active: Active[] = [];
  #recent: MacFileRead[] = [];
  get pending(): Readonly<Active> | undefined { return this.#active.at(-1); }
  get recent(): readonly MacFileRead[] { return this.#recent; }
  completed?: MacFileRead;

  constructor(readonly stops: Stops) {}

  // After a disk prompt the System retries _Read with the original parameter
  // block. Its transfer belongs to the outer caller, which has yet to resume.
  #start(board: Mac128k, frame: MacFrame, catalogue: MacTrapCatalogue) {
    const read = begin(board, frame, catalogue);
    if (read && !this.#active.some(other => other.block === read.block)) return read;
  }

  observe(board: Mac128k, record: Boundary, stack: MacCallStack, catalogue: MacTrapCatalogue, done?: DiskCompletion) {
    this.completed = undefined;
    if ("exception" in record && record.exception?.source === "line-a") {
      const frame = stack.frames.at(-1);
      if (frame?.call.trapOpcode === 0xa002) {
        const read = this.#start(board, frame, catalogue);
        if (read) this.#active.push(read);
      } else if (frame?.call.trapOpcode === 0xa02e && this.#active.length) {
        observeCopy(board, this.#active.at(-1)!, record.before);
      }
    }
    const read = this.#active.at(-1);
    if (!read) return;
    if (done && done.request.call.opcode === 0xa402 && done.request.file?.block === read.block
      && done.status === 0 && done.count && done.count <= done.request.requested) {
      const { medium, drive, buffer, offset } = done.request;
      if (read.medium === undefined) read.medium = medium;
      const address = macRamOffset(board, buffer, done.count, false);
      if (medium && medium === read.medium && medium === mountedMacDisk(board, drive) && address !== undefined) {
        read.loads.push({ image: offset, address, length: done.count });
      }
    }
    while (this.#active.length && this.#active.at(-1)!.frame.status !== "active") {
      const finished = this.#active.pop()!;
      if (finished.frame.status !== "returned") continue;
      const result = finish(board, finished, this.stops);
      if (!result) continue;
      this.completed = result;
      this.#recent.unshift(result);
      if (this.#recent.length > 32) this.#recent.pop();
    }
  }

  snapshot(board: Mac128k, stack: MacCallStack): PendingFileRead[] {
    return this.#active.map(read => {
      const { frame, cached, loads, copies, medium } = read;
      const current = stillOpen(board, read);
      const detached = !current || (medium !== undefined && (!medium || !current.drive || medium !== mountedMacDisk(board, current.drive)));
      return { frame: stack.frames.indexOf(frame), cached, loads: [...loads], copies: [...copies], ...(detached && { detached }) };
    });
  }

  restore(board: Mac128k, stack: MacCallStack, catalogue: MacTrapCatalogue, saved?: readonly PendingFileRead[]) {
    if (saved !== undefined && (!Array.isArray(saved) || saved.length > stack.frames.length)) {
      throw new TypeError("Invalid pending Macintosh file reads.");
    }
    for (const [index, frame] of stack.frames.entries()) {
      const read = this.#start(board, frame, catalogue);
      if (!read) continue;
      const state = saved?.[this.#active.length];
      if (saved && !state) continue;
      read.cached = state?.cached;
      if (state) {
        if (state.frame !== index || !Array.isArray(state.loads) || !Array.isArray(state.copies)
          || state.loads.length > 800 || state.copies.length > 800 || (state.detached !== undefined && state.detached !== true)) {
          throw new TypeError("Invalid pending Macintosh file read.");
        }
        if (state.cached !== undefined) checkUnsigned("Cached Macintosh sector", state.cached, 0x7fff);
        if (state.detached) read.medium = null;
        for (const run of [...state.loads, ...state.copies]) {
          checkUnsigned("File transfer length", run.length, board.ram.size);
          if (!run.length) throw new RangeError("Empty file transfer.");
          checkUnsigned("File transfer offset", run.image, Mac400kDisk.size - run.length);
          checkUnsigned("File transfer address", run.address, board.ram.size - run.length);
        }
        for (const copy of state.copies) {
          checkUnsigned("Cache copy source", copy.source, board.ram.size - copy.length);
          checkUnsigned("Cache copy caller", copy.caller, 0xffffff);
        }
        read.loads = structuredClone(state.loads);
        read.copies = structuredClone(state.copies);
      }
      this.#active.push(read);
    }
    if (saved && saved.length !== this.#active.length) throw new TypeError("Missing Macintosh file read frame.");
  }
}
