import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { checkUnsigned } from "../../src/components/validation.js";
import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacCallStack, MacFrame } from "./mac128k-call-stack.js";
import type { DiskCompletion } from "./mac128k-disk-io.js";
import { macFileReferences, macFileTransfer, macOpenFile } from "./mac128k-file-manager.js";
import type { createMacFileStops, MacFileByte } from "./mac128k-file-stops.js";
import { macRamOffset, mountedMacDisk, ramLong, ramPointer, ramSignedWord, ramText, ramWord } from "./mac128k-inspection.js";
import type { MacTrapCatalogue } from "./mac128k-toolbox.js";
import { inspectMfs } from "./mfs.js";

type Boundary = ReturnType<typeof stepMac128k>;
type Stops = ReturnType<typeof createMacFileStops>;

// Each run pairs an image offset with the driver buffer or the target of _BlockMove.
interface Transfer { readonly image: number; readonly address: number; readonly length: number }
interface Copy extends Transfer { readonly source: number; readonly caller: number }
export interface PendingFileTransfer {
  readonly frame: number;
  readonly cached?: number;
  readonly sectors: readonly Transfer[];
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

/** The VCB continues to identify the shared sector buffer after a file closes. */
export function macFileVolume(board: Mac128k, pointer: number) {
  const vcb = macRamOffset(board, pointer, 88);
  if (!vcb || ramWord(board, vcb + 8) !== 0xd2d7) return;
  const length = board.ram.read(vcb + 44);
  if (length > 27) return;
  const drive = ramWord(board, vcb + 72);
  return { vcb, volume: ramText(board, vcb + 45, length), created: ramLong(board, vcb + 10),
    drive: drive === 1 ? "internal" as const : drive === 2 ? "external" as const : undefined };
}

/** A zero volume reference denotes the default. Negative references identify mounted volumes. */
export function volumeFor(board: Mac128k, ref: number) {
  const seen = new Set<number>();
  let vcb = ramPointer(board, ref ? 0x358 : 0x352);
  while (vcb && !seen.has(vcb)) {
    seen.add(vcb);
    const volume = macFileVolume(board, vcb);
    if (!volume) return;
    if (!ref || ramSignedWord(board, volume.vcb + (ref < 0 ? 78 : 72)) === ref) return volume;
    vcb = ramPointer(board, volume.vcb);
  }
}

export function watchedMedium(board: Mac128k, watch: Pick<MacFileByte, "drive" | "volume" | "created">, vcb: number) {
  const volume = macFileVolume(board, vcb);
  if (volume?.drive === watch.drive && volume.volume === watch.volume && volume.created === watch.created) {
    return mountedMacDisk(board, watch.drive);
  }
}

export function openFork(board: Mac128k, ref: number) {
  const file = macOpenFile(board, ref);
  if (!file?.volume) return;
  const volume = macFileVolume(board, file.volume);
  if (!volume) return;
  const fork: MacFileByte["fork"] = board.ram.read(file.record + 4) & 2 ? "resource" : "data";
  return { ...volume, record: file.record, number: file.number, fork, firstBlock: ramWord(board, file.record + 6),
    length: ramLong(board, file.record + 8), allocated: ramLong(board, file.record + 12) };
}

export function openVolumeForks(board: Mac128k, vcb: number) {
  const live = [];
  for (const ref of macFileReferences(board)) {
    const fork = openFork(board, ref);
    if (fork?.vcb === vcb) live.push(fork);
  }
  return live;
}

/** Inspect the ROM's working metadata without changing the mounted image or its sector tags. */
export function workingMfs(board: Mac128k, medium: Mac400kDisk, vcb: number, open?: NonNullable<ReturnType<typeof openFork>>) {
  // Finder opens both forks before writing either one. Their directory lengths
  // can both be zero even after the first fork has acquired several blocks.
  const live = open ? [open, ...openVolumeForks(board, vcb).filter(f => f.number === open.number && f.fork !== open.fork)] : [];
  return mfsWithOpenForks(board, medium, vcb, live);
}

export function mfsWithOpenForks(board: Mac128k, medium: Mac400kDisk, vcb: number, live: ReturnType<typeof openVolumeForks>) {
  if (!macFileVolume(board, vcb) || vcb + 90 > board.ram.size) return;
  const image = medium.exportImage();
  const word = (offset: number) => image[1024 + offset]! * 256 + image[1025 + offset]!;
  const directory = word(14), sectors = word(16), size = Math.ceil(word(18) * 3 / 2);
  const map = macRamOffset(board, ramPointer(board, vcb + 80), size);
  if (!map || !size || ramWord(board, vcb + 88) !== size || 1088 + size > directory * 512
    || directory + sectors > image.length / 512) return;
  const copy = (dest: number, source: number, count: number) => {
    for (let i = 0; i < count; i++) image[dest + i] = board.ram.read(source + i);
  };
  copy(1088, map, size);
  const cache = macFileCache(board, vcb);
  if (cache?.dirty && cache.sector >= directory && cache.sector < directory + sectors) {
    copy(cache.sector * 512, cache.buffer, 512);
  }
  try { return inspectMfs(image, ...live); }
  catch { return; }
}

function begin(board: Mac128k, frame: MacFrame, catalogue: MacTrapCatalogue) {
  const { trapOpcode, parameterBlock } = frame.call;
  if ((trapOpcode !== 0xa002 && trapOpcode !== 0xa003) || parameterBlock === undefined) return;
  const operation: "_Read" | "_Write" = trapOpcode === 0xa002 ? "_Read" : "_Write";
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
  return { operation, frame, file, reference, medium, ref, result, actual, position,
    block: io.block, buffer: io.buffer, requested: io.requested,
    cached: file.drive ? macFileCache(board, file.vcb)?.sector : undefined,
    sectors: [] as Transfer[], copies: [] as Copy[] };
}
type Active = NonNullable<ReturnType<typeof begin>>;

function observeCopy(board: Mac128k, io: Active, { a0, a1, d0, physicalPc }: Boundary["before"]) {
  const cache = macFileCache(board, io.file.vcb);
  if (!cache || cache.sector >= Mac400kDisk.size / 512 || !d0 || d0 > 512) return;
  const source = macRamOffset(board, a0, d0, false), address = macRamOffset(board, a1, d0, false);
  const buffer = macRamOffset(board, io.buffer, 1, false);
  if (source === undefined || address === undefined || buffer === undefined) return;
  const [cached, caller] = io.operation === "_Write" ? [address, source] : [source, address];
  if (cached < cache.buffer || cached + d0 > cache.buffer + 512
    || caller < buffer || caller + d0 > buffer + io.requested) return;
  io.copies.push({ source, address, length: d0, image: cache.sector * 512 + cached - cache.buffer, caller: physicalPc });
}

function covers(run: Transfer, image: number, address: number, length: number, base = run.address) {
  const delta = image - run.image;
  return delta >= 0 && delta + length <= run.length && base + delta === address;
}

function stillOpen(board: Mac128k, io: Active) {
  const { file, reference } = io;
  if (ramSignedWord(board, io.ref) !== reference) return;
  const current = openFork(board, reference);
  if (current && current.record === file.record && current.number === file.number
    && current.vcb === file.vcb && current.created === file.created && current.volume === file.volume
    && current.fork === file.fork && (current.firstBlock === file.firstBlock
      || (io.operation === "_Write" && !file.firstBlock && !file.allocated))) return current;
}

function finish(board: Mac128k, io: Active, stops: Stops) {
  const { operation, file, reference, block, requested, frame } = io;
  const writing = operation === "_Write";
  const status = ramSignedWord(board, io.result), count = ramLong(board, io.actual);
  // eofErr may still have delivered the last bytes. The returned mark is exclusive.
  const end = ramLong(board, io.position), offset = end - count;
  if ((status !== 0 && (writing || status !== -39)) || !count || count > requested || offset < 0) return;
  const current = stillOpen(board, io), buffer = macRamOffset(board, io.buffer, count, false);
  if (!current?.drive || !buffer || ramLong(board, file.record + 16) !== end) return;
  const drive = current.drive, medium = mountedMacDisk(board, drive);
  if (!medium || (io.medium !== undefined && io.medium !== medium)) return;
  let volume: ReturnType<typeof inspectMfs>;
  try { volume = inspectMfs(medium.snapshot()); }
  catch { return; }
  const onDisk = volume.files.find(e => e.number === file.number)?.[file.fork];
  const provisional = writing && (!onDisk || onDisk.length < end || onDisk.firstBlock !== current.firstBlock);
  if (provisional) {
    const working = workingMfs(board, medium, file.vcb, current);
    if (!working) return;
    volume = working;
  }
  const entry = volume.files.find(e => e.number === file.number);
  if (!entry || volume.created !== file.created || volume.name !== file.volume
    || entry[file.fork].firstBlock !== current.firstBlock || entry[file.fork].length < end
    || volume.files.some(e => e !== entry && (e.number === entry.number || e.name === entry.name))) return;
  const start = { drive, volume: file.volume, created: file.created, number: file.number, name: entry.name, fork: file.fork, offset };
  let spans;
  try { spans = volume.locate(entry[file.fork], offset, count).spans; }
  catch { return; }
  if (spans.some(span => volume.conflicts.has(span.block))) return;
  const cache = macFileCache(board, file.vcb);
  const ranges = spans.map(({ forkOffset, sector, imageOffset, bytes }) => {
    const address = buffer + forkOffset - offset, length = bytes.length;
    const copy = io.copies.find(c => covers(c, imageOffset, address, length, writing ? c.source : c.address));
    const cached = copy && (writing ? copy.address : copy.source) + imageOffset - copy.image;
    const transferred = io.sectors.some(run => covers(run, imageOffset, cached ?? address, length));
    const dirty = writing && cache?.dirty && cache.sector === sector && cached === cache.buffer + imageOffset % 512;
    let path: string;
    if (writing) path = dirty ? "Buffered write" : transferred ? "Sector written" : "Destination unconfirmed";
    else path = transferred ? (copy ? "Cache refill" : "Direct read")
      : copy && io.cached === sector ? "Cache hit" : "Source unconfirmed";
    return { forkOffset, sector, imageOffset, address, length, path, cached, caller: copy?.caller, dirty };
  });
  const preview = Array.from({ length: Math.min(count, 32) }, (_, i) => board.ram.read(buffer + i));
  return { operation, start, medium, reference, record: file.record, vcb: file.vcb, block, buffer, requested, status, count, provisional,
    caller: frame.call.caller, returnPc: frame.call.returnPc, ranges, preview,
    hits: stops.matchFile(board, volume, start, buffer, count, writing ? "file-write" : "file-read") };
}
export type MacFileTransfer = NonNullable<ReturnType<typeof finish>>;

/** Preserve evidence for active File Manager calls independently of the visible histories. */
export class MacFileTransfers {
  #active: Active[] = [];
  #recent: MacFileTransfer[] = [];
  get pending(): Readonly<Active> | undefined { return this.#active.at(-1); }
  get recent(): readonly MacFileTransfer[] { return this.#recent; }
  completed?: MacFileTransfer;

  constructor(readonly stops: Stops) {}

  // After a disk prompt the System retries _Read with the original parameter
  // block. Its transfer belongs to the outer caller, which has yet to resume.
  #start(board: Mac128k, frame: MacFrame, catalogue: MacTrapCatalogue) {
    const io = begin(board, frame, catalogue);
    if (io && !this.#active.some(other => other.block === io.block)) return io;
  }

  observe(board: Mac128k, record: Boundary, stack: MacCallStack, catalogue: MacTrapCatalogue, done?: DiskCompletion) {
    this.completed = undefined;
    if ("exception" in record && record.exception?.source === "line-a") {
      const frame = stack.frames.at(-1);
      if (frame?.call.trapOpcode === 0xa002 || frame?.call.trapOpcode === 0xa003) {
        const io = this.#start(board, frame, catalogue);
        if (io) this.#active.push(io);
      } else if (frame?.call.trapOpcode === 0xa02e && this.#active.length) {
        observeCopy(board, this.#active.at(-1)!, record.before);
      }
    }
    const io = this.#active.at(-1);
    if (!io) return;
    if (done && done.request.call.opcode === (io.operation === "_Read" ? 0xa402 : 0xa403) && done.request.file?.block === io.block
      && done.status === 0 && done.count && done.count <= done.request.requested) {
      const { medium, drive, buffer, offset } = done.request;
      if (io.medium === undefined) io.medium = medium;
      const address = macRamOffset(board, buffer, done.count, false);
      if (medium && medium === io.medium && medium === mountedMacDisk(board, drive) && address !== undefined) {
        io.sectors.push({ image: offset, address, length: done.count });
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

  snapshot(board: Mac128k, stack: MacCallStack): PendingFileTransfer[] {
    return this.#active.map(io => {
      const { frame, cached, sectors, copies, medium } = io;
      const current = stillOpen(board, io);
      const detached = !current || (medium !== undefined && (!medium || !current.drive || medium !== mountedMacDisk(board, current.drive)));
      return { frame: stack.frames.indexOf(frame), cached, sectors: [...sectors], copies: [...copies], ...(detached && { detached }) };
    });
  }

  restore(board: Mac128k, stack: MacCallStack, catalogue: MacTrapCatalogue, saved?: readonly PendingFileTransfer[]) {
    if (saved !== undefined && (!Array.isArray(saved) || saved.length > stack.frames.length)) {
      throw new TypeError("Invalid pending Macintosh file transfers.");
    }
    for (const [index, frame] of stack.frames.entries()) {
      const io = this.#start(board, frame, catalogue);
      if (!io) continue;
      const state = saved?.[this.#active.length];
      if (saved && !state) continue;
      io.cached = state?.cached;
      if (state) {
        if (state.frame !== index || !Array.isArray(state.sectors) || !Array.isArray(state.copies)
          || state.sectors.length > 800 || state.copies.length > 800 || (state.detached !== undefined && state.detached !== true)) {
          throw new TypeError("Invalid pending Macintosh file transfer.");
        }
        if (state.cached !== undefined) checkUnsigned("Cached Macintosh sector", state.cached, 0x7fff);
        if (state.detached) io.medium = null;
        for (const run of [...state.sectors, ...state.copies]) {
          checkUnsigned("File transfer length", run.length, board.ram.size);
          if (!run.length) throw new RangeError("Empty file transfer.");
          checkUnsigned("File transfer offset", run.image, Mac400kDisk.size - run.length);
          checkUnsigned("File transfer address", run.address, board.ram.size - run.length);
        }
        for (const copy of state.copies) {
          checkUnsigned("Cache copy source", copy.source, board.ram.size - copy.length);
          checkUnsigned("Cache copy caller", copy.caller, 0xffffff);
        }
        io.sectors = structuredClone(state.sectors);
        io.copies = structuredClone(state.copies);
      }
      this.#active.push(io);
    }
    if (saved && saved.length !== this.#active.length) throw new TypeError("Missing Macintosh file transfer frame.");
  }
}
