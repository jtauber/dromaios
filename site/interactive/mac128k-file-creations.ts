import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { checkUnsigned } from "../../src/components/validation.js";
import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacCall } from "./mac128k-call-stack.js";
import type { DiskRequest } from "./mac128k-disk-io.js";
import { fileBlockOffset, type MacFileTrap } from "./mac128k-file-manager.js";
import { macFileLocation, type createMacFileStops, type MacCreationWatch } from "./mac128k-file-stops.js";
import { macFileCache, macFileVolume, openFork, workingMfs, type MacFileTransfers } from "./mac128k-file-transfers.js";
import { macRamOffset, mountedMacDisk, ramPointer, ramSignedWord, ramText, ramWord } from "./mac128k-inspection.js";
import { inspectMfs } from "./mfs.js";

type Stops = ReturnType<typeof createMacFileStops>;
const stages = ["_Create", "_Open", "_OpenRF", "Sector", "_Write", "_SetEOF", "_FlushVol", "_Close"] as const;
type Stage = typeof stages[number];

export interface MacCreation {
  readonly watch: MacCreationWatch;
  readonly number: number;
  readonly vcb: number;
  readonly directory: number;
  readonly cachedEntry?: number;
  readonly events: { stage: Stage; pc: number }[];
  reference?: number;
  record?: number;
  allocation?: { map: number; blocks: number[]; length: number };
  sample?: { image: number; source: number; bytes: number[] };
}
type Trace = MacCreation & { readonly medium: Mac400kDisk };

/** A zero volume reference denotes the default. Negative references identify mounted volumes. */
function volumeFor(board: Mac128k, ref: number) {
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

function identity(board: Mac128k, watch: MacCreationWatch, vcb: number) {
  const volume = macFileVolume(board, vcb);
  if (volume?.drive === watch.drive && volume.volume === watch.volume && volume.created === watch.created) {
    return mountedMacDisk(board, watch.drive);
  }
}

function createdFile(board: Mac128k, watch: MacCreationWatch, block: number): Trace | undefined {
  const pointer = ramPointer(board, block + 18);
  const name = pointer && macRamOffset(board, pointer, watch.name.length + 1, false);
  if (!name || board.ram.read(name) !== watch.name.length || ramText(board, name + 1, watch.name.length) !== watch.name) return;
  const volume = volumeFor(board, ramSignedWord(board, block + 22));
  if (!volume) return;
  const { vcb } = volume, medium = identity(board, watch, vcb);
  if (!medium) return;
  const working = workingMfs(board, medium, vcb);
  if (!working || working.name !== watch.volume || working.created !== watch.created) return;
  const file = working.files.find(entry => entry.name === watch.name);
  if (!file?.number || working.files.some(other => other !== file && (other.number === file.number || other.name === file.name))) return;
  const directory = file.directoryOffset, cache = macFileCache(board, vcb);
  const cachedEntry = cache?.dirty && cache.sector === Math.floor(directory / 512) ? cache.buffer + directory % 512 : undefined;
  return { watch, medium, number: file.number, vcb, directory, cachedEntry, events: [] };
}

function allocation(board: Mac128k, trace: Trace, reference: number) {
  const { watch, number, medium, vcb } = trace;
  const open = openFork(board, reference);
  if (!open || open.number !== number || open.vcb !== vcb || open.fork !== watch.fork) return;
  const working = workingMfs(board, medium, vcb, open);
  const entry = working?.files.find(file => file.number === number);
  if (!working || !entry || entry.name !== watch.name) return;
  try {
    const { blocks } = working.locate(entry[watch.fork], 0, 1);
    if (blocks.some(block => working.conflicts.has(block))) return;
    trace.reference = reference;
    trace.record = open.record;
    trace.allocation = { map: ramPointer(board, vcb + 80), blocks, length: open.length };
    return working;
  } catch { return; }
}

/** Re-resolve the file number and fork. Quit can move the directory record. */
export function publishedFile(trace: MacCreation, medium: Mac400kDisk) {
  try {
    const volume = inspectMfs(medium.snapshot());
    const { watch, number, sample } = trace;
    const file = volume.files.find(file => file.number === number && file.name === watch.name);
    if (!file || volume.name !== watch.volume || volume.created !== watch.created) return;
    const fork = file[watch.fork];
    const verified = !!sample && watch.offset + sample.bytes.length <= fork.length
      && macFileLocation(volume, { ...watch, number }) === sample.image
      && sample.bytes.every((byte, i) => medium.snapshot()[sample.image + i] === byte);
    return { directory: file.directoryOffset, length: fork.length, verified };
  } catch { return; }
}

/** Follow successful creation by name, then by the file number and this exact mounted medium. */
export class MacFileCreations {
  #traces = new Map<string, Trace>();
  hit?: MacCreation;

  constructor(readonly stops: Stops) {}

  get latest() { return Array.from(this.#traces.values()).at(-1); }

  #record(trace: Trace, stage: Stage, pc: number) {
    const key = this.stops.key(trace.watch);
    if (stage === "_Create") {
      for (const id of this.#traces.keys()) {
        if (!this.stops.creations.some(point => this.stops.key(point) === id)) this.#traces.delete(id);
      }
    }
    trace.events.push({ stage, pc });
    if (trace.events.length > 32) trace.events.shift();
    this.#traces.delete(key);
    this.#traces.set(key, trace);
    this.hit = trace;
  }

  returned(board: Mac128k, call: MacCall, trap: MacFileTrap, files: MacFileTransfers) {
    if (!this.stops.creations.length || call.parameterBlock === undefined || !stages.some(stage => stage === trap.name)) return;
    const block = fileBlockOffset(board, call.parameterBlock, [...trap.inputs, ...trap.outputs]);
    if (block === undefined || ramSignedWord(board, block + 16) !== 0) return;
    for (const watch of this.stops.creations) {
      if (trap.name === "_Create") {
        const created = createdFile(board, watch, block);
        if (created) this.#record(created, "_Create", call.caller);
        continue;
      }
      const trace = this.#traces.get(this.stops.key(watch));
      if (!trace || identity(board, watch, trace.vcb) !== trace.medium) continue;
      if (trap.name === "_FlushVol") {
        if (trace.sample && !trace.events.some(event => event.stage === "_FlushVol")
          && volumeFor(board, ramSignedWord(board, block + 22))?.vcb === trace.vcb
          && publishedFile(trace, trace.medium)?.verified) this.#record(trace, "_FlushVol", call.caller);
        continue;
      }
      if (trace.events.at(-1)?.stage === "_Close") continue;
      const ref = ramSignedWord(board, block + 24);
      if (trap.name === "_Open" || trap.name === "_OpenRF") {
        if (allocation(board, trace, ref)) this.#record(trace, trap.name, call.caller);
      } else if (trace.reference === ref) {
        if (trap.name === "_Close") this.#record(trace, "_Close", call.caller);
        if (trap.name === "_SetEOF" && allocation(board, trace, ref)) this.#record(trace, "_SetEOF", call.caller);
        const file = files.completed;
        if (trap.name === "_Write" && file?.operation === "_Write" && file.start.number === trace.number
          && file.medium === trace.medium && watch.offset >= file.start.offset && watch.offset < file.start.offset + file.count
          && allocation(board, trace, ref)) this.#record(trace, "_Write", call.caller);
      }
    }
  }

  /** The disk accepts one field at a time, even during a multi-sector driver request. */
  sector(board: Mac128k, request: DiskRequest, files: MacFileTransfers, sector: number, pc: number) {
    const active = files.pending;
    if (active?.operation !== "_Write" || request.file?.block !== active.block || request.call.opcode !== 0xa403) return;
    for (const watch of this.stops.creations) {
      const trace = this.#traces.get(this.stops.key(watch));
      if (!trace || trace.events.at(-1)?.stage === "_Close" || trace.medium !== request.medium || trace.reference !== active.reference
        || trace.medium !== identity(board, watch, trace.vcb)) continue;
      const working = allocation(board, trace, active.reference);
      const image = working && macFileLocation(working, { ...watch, number: trace.number });
      if (image === undefined || Math.floor(image / 512) !== sector) continue;
      const delta = image - request.offset;
      const length = Math.min(8, trace.allocation!.length - watch.offset, 512 - image % 512, request.requested - delta);
      if (delta < 0 || length < 1) continue;
      const source = macRamOffset(board, request.buffer + delta, length, false);
      const buffer = macRamOffset(board, active.buffer, 1, false);
      if (source === undefined || buffer === undefined || source < buffer || source + length > buffer + active.requested) continue;
      const bytes = trace.medium.snapshot().slice(image, image + length);
      if (!bytes.every((byte, i) => board.ram.read(source + i) === byte)) continue;
      trace.sample = { image, source, bytes };
      this.#record(trace, "Sector", pc);
    }
  }

  snapshot(board: Mac128k): MacCreation[] {
    return Array.from(this.#traces.values()).filter(trace => identity(board, trace.watch, trace.vcb) === trace.medium)
      .map(({ medium, ...trace }) => structuredClone(trace));
  }

  restore(board: Mac128k, saved: readonly MacCreation[]) {
    if (!Array.isArray(saved) || saved.length > 64) throw new TypeError("Invalid Macintosh file creations.");
    for (const trace of saved) {
      const watch = this.stops.creations.find(point => this.stops.key(point) === this.stops.key(trace.watch));
      if (!watch) continue; // Restoring cannot arm a debugger stop.
      checkUnsigned("MFS file number", trace.number, 0xffffffff);
      checkUnsigned("MFS volume", trace.vcb, board.ram.size - 90);
      checkUnsigned("Directory offset", trace.directory, Mac400kDisk.size - 1);
      const medium = identity(board, watch, trace.vcb);
      if (!medium || !trace.number || !Array.isArray(trace.events) || !trace.events.length || trace.events.length > 32) {
        throw new TypeError("Invalid Macintosh creation history.");
      }
      for (const { stage, pc } of trace.events) {
        if (!stages.includes(stage)) throw new TypeError("Invalid Macintosh creation event.");
        checkUnsigned("Creation caller", pc, 0xffffffff);
      }
      if (trace.cachedEntry !== undefined) checkUnsigned("Cached directory entry", trace.cachedEntry, board.ram.size - 1);
      if (trace.reference !== undefined) checkUnsigned("Open file reference", trace.reference, 0x7fff);
      if (trace.record !== undefined) checkUnsigned("Open file record", trace.record, board.ram.size - 30);
      if (trace.allocation) {
        const { map, blocks, length } = trace.allocation;
        checkUnsigned("Allocation map", map, board.ram.size - 1);
        checkUnsigned("Fork length", length, Mac400kDisk.size);
        if (!Array.isArray(blocks) || blocks.length > 800) throw new TypeError("Invalid allocation chain.");
        for (const block of blocks) checkUnsigned("Allocation block", block, 801);
      }
      if (trace.sample) {
        const { image, source, bytes } = trace.sample;
        if (!Array.isArray(bytes) || !bytes.length || bytes.length > 8 || image % 512 + bytes.length > 512) {
          throw new TypeError("Invalid file sample.");
        }
        checkUnsigned("File offset", image, Mac400kDisk.size - bytes.length);
        checkUnsigned("File source", source, board.ram.size - bytes.length);
        for (const byte of bytes) checkUnsigned("File byte", byte, 255);
      }
      this.#traces.set(this.stops.key(watch), { ...structuredClone(trace), watch, medium });
    }
  }
}
