import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { checkUnsigned } from "../../src/components/validation.js";
import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacCallStack, MacFrame } from "./mac128k-call-stack.js";
import { fileBlockOffset, stringAt } from "./mac128k-file-manager.js";
import type { createMacFileStops, MacFileIdentity } from "./mac128k-file-stops.js";
import { openFork, volumeFor, watchedMedium, workingMfs, type MacFileTransfer } from "./mac128k-file-transfers.js";
import { ramPointer, ramSignedWord } from "./mac128k-inspection.js";
import type { MacTrapCatalogue } from "./mac128k-toolbox.js";
import type { inspectMfs, MfsFork } from "./mfs.js";

type Volume = ReturnType<typeof inspectMfs>;
type Stops = ReturnType<typeof createMacFileStops>;
const operations = ["_Write", "_SetEOF", "_Rename", "_Delete"] as const;
type Operation = typeof operations[number];
const forks = ["data", "resource"] as const;
interface Layout {
  name: string;
  directory: number;
  data: { length: number; blocks: number[] };
  resource: { length: number; blocks: number[] };
}
interface Entry {
  file: MacFileIdentity;
  operation: Operation;
  pc: number;
  block: number;
  vcb: number;
  map: number;
  fork?: typeof forks[number];
  reference?: number;
  before: Layout;
}
export interface MacFileChange extends Entry {
  after?: Layout;
  write?: { offset: number; count: number };
}
export interface MacChangesSnapshot {
  pending: (Entry & { frame: number })[];
  recent: MacFileChange[];
}
type Active = Entry & { frame: MacFrame; medium: Mac400kDisk };

function layout(volume: Volume, number: number): Layout | undefined {
  const matches = volume.files.filter(file => file.number === number);
  const file = matches[0];
  if (!file || matches.length !== 1 || volume.files.some(other => other !== file && other.name === file.name)) return;
  function read(fork: MfsFork) {
    const { blocks } = volume.locate(fork, 0, 1);
    if (blocks.some(block => volume.conflicts.has(block))) throw new Error("Ambiguous allocation.");
    return { length: fork.length, blocks };
  }
  try {
    return { name: file.name, directory: file.directoryOffset, data: read(file.data), resource: read(file.resource) };
  } catch { return; }
}

function watched(stops: Stops, file: MacFileIdentity) {
  return stops.changes.some(point => point.drive === file.drive && point.created === file.created
    && point.volume === file.volume && point.number === file.number);
}

/** Save the old chains before the ROM can free them or compact the directory. */
function begin(board: Mac128k, frame: MacFrame, catalogue: MacTrapCatalogue, stops: Stops): Active | undefined {
  const { caller, parameterBlock, trapOpcode } = frame.call;
  if (parameterBlock === undefined || trapOpcode === undefined) return;
  const trap = catalogue.files.get(trapOpcode);
  const operation = operations.find(name => name === trap?.name);
  if (!trap || !operation) return;
  const block = fileBlockOffset(board, parameterBlock, [...trap.inputs, ...trap.outputs]);
  if (block === undefined) return;
  const reference = operation === "_Write" || operation === "_SetEOF" ? ramSignedWord(board, block + 24) : undefined;
  const open = reference === undefined ? undefined : openFork(board, reference);
  const volume = reference === undefined ? volumeFor(board, ramSignedWord(board, block + 22)) : open;
  if (!volume?.drive) return;
  const { vcb, drive, created } = volume;
  const candidates = stops.changes.filter(point => point.drive === drive && point.volume === volume.volume
    && point.created === created && (!open || point.number === open.number));
  if (!candidates.length) return;
  const medium = watchedMedium(board, candidates[0]!, vcb);
  const working = medium && workingMfs(board, medium, vcb, open);
  if (!medium || !working || working.name !== volume.volume || working.created !== created) return;
  const name = open ? undefined : stringAt(board, ramPointer(board, block + 18));
  const number = open?.number ?? working.files.find(file => file.name === name)?.number;
  if (!number || !candidates.some(point => point.number === number)) return;
  const before = layout(working, number);
  if (!before) return;
  const file = { drive, volume: volume.volume, created, number, name: before.name };
  return { file, operation, pc: caller, block, vcb, map: ramPointer(board, vcb + 80), fork: open?.fork,
    reference, before, frame, medium };
}

function finish(board: Mac128k, active: Active, transfer?: MacFileTransfer): MacFileChange | undefined {
  const { frame, medium, ...entry } = active;
  const { operation, file, vcb, before, fork, reference } = entry;
  if (watchedMedium(board, file, vcb) !== medium) return;
  const open = reference === undefined ? undefined : openFork(board, reference);
  if (fork && (open?.number !== file.number || open.vcb !== vcb || open.fork !== fork)) return;
  const volume = workingMfs(board, medium, vcb, open);
  if (!volume || volume.name !== file.volume || volume.created !== file.created) return;
  const after = layout(volume, file.number);
  if (operation === "_Delete") {
    if (volume.files.some(other => other.number === file.number || other.name === before.name)) return;
  } else if (!after) return;
  // A shorter chain alone doesn't prove the blocks are free. Check each packed map link.
  for (const kind of forks) {
    const retained = new Set(after?.[kind].blocks);
    if (before[kind].blocks.some(block => !retained.has(block) && !volume.isFree(block))) return;
  }
  if (!after) return entry;
  if (operation === "_Rename") return after.name !== before.name ? { ...entry, after } : undefined;
  if (!fork || after.name !== before.name) return;
  const old = before[fork], next = after[fork];
  const changed = old.blocks.length !== next.blocks.length || old.blocks.some((block, i) => block !== next.blocks[i]);
  if (operation === "_SetEOF") return changed || old.length !== next.length ? { ...entry, after } : undefined;
  // A document can take hundreds of writes. Keep the first byte and allocation boundaries.
  if (transfer?.operation !== "_Write" || transfer.medium !== medium || transfer.reference !== reference
    || transfer.block !== entry.block || (transfer.start.offset !== 0 && !changed)) return;
  return { ...entry, after, write: { offset: transfer.start.offset, count: transfer.count } };
}

/** A file number survives a rename, while another file with the same name has a different number. */
export class MacFileChanges {
  #pending: Active[] = [];
  #recent: MacFileChange[] = [];
  get recent(): readonly MacFileChange[] { return this.#recent; }
  hit?: MacFileChange;
  constructor(readonly stops: Stops) {}

  observe(board: Mac128k, record: ReturnType<typeof stepMac128k>, stack: MacCallStack,
    catalogue: MacTrapCatalogue, transfer?: MacFileTransfer) {
    this.hit = undefined;
    if (this.stops.changes.length && "exception" in record && record.exception?.source === "line-a") {
      const frame = stack.frames.at(-1);
      const entry = frame && begin(board, frame, catalogue, this.stops);
      if (entry) this.#pending.push(entry);
    }
    while (this.#pending.length && this.#pending.at(-1)!.frame.status !== "active") {
      const active = this.#pending.pop()!, { frame, file } = active;
      if (frame.status !== "returned" || (record.after.d0 & 0xffff) || !watched(this.stops, file)
        || ramSignedWord(board, active.block + 16) !== 0) continue;
      const change = finish(board, active, transfer);
      if (!change) continue;
      this.hit = change;
      this.#recent.unshift(change);
      if (this.#recent.length > 32) this.#recent.pop();
    }
  }

  snapshot(board: Mac128k, stack: MacCallStack): MacChangesSnapshot | undefined {
    const pending = this.#pending.filter(e => watchedMedium(board, e.file, e.vcb) === e.medium)
      .map(({ medium, frame, ...entry }) => ({ ...entry, frame: stack.frames.indexOf(frame) }));
    if (pending.length || this.#recent.length) return structuredClone({ pending, recent: this.#recent });
  }

  restore(board: Mac128k, stack: MacCallStack, catalogue: MacTrapCatalogue, saved: MacChangesSnapshot) {
    if (!Array.isArray(saved.pending) || saved.pending.length > stack.frames.length
      || !Array.isArray(saved.recent) || saved.recent.length > 32) throw new TypeError("Invalid MFS file history.");
    for (const change of saved.recent) {
      validateEntry(board, change);
      if ((change.operation === "_Delete") !== (change.after === undefined)
        || (change.operation === "_Write") !== (change.write !== undefined)) throw new TypeError("Invalid MFS result.");
      if (change.after) validateLayout(change.after);
      if (change.write) {
        checkUnsigned("Write offset", change.write.offset, Mac400kDisk.size);
        checkUnsigned("Write count", change.write.count, Mac400kDisk.size - change.write.offset);
      }
    }
    this.#recent = structuredClone(saved.recent);
    let last = -1;
    for (const entry of saved.pending) {
      validateEntry(board, entry);
      const frame = stack.frames[entry.frame], medium = watchedMedium(board, entry.file, entry.vcb);
      const call = frame?.call;
      const trap = call?.trapOpcode !== undefined && catalogue.files.get(call.trapOpcode);
      if (!frame || entry.frame <= last || !medium || call?.caller !== entry.pc || call.parameterBlock === undefined
        || !trap || trap.name !== entry.operation
        || fileBlockOffset(board, call.parameterBlock, [...trap.inputs, ...trap.outputs]) !== entry.block) {
        throw new TypeError("Invalid pending MFS change.");
      }
      last = entry.frame;
      if (watched(this.stops, entry.file)) this.#pending.push({ ...structuredClone(entry), frame, medium });
    }
  }
}

function validateEntry(board: Mac128k, entry: Entry) {
  const { file, operation, reference, fork } = entry;
  checkUnsigned("MFS file number", file.number, 0xffffffff);
  checkUnsigned("Volume creation date", file.created, 0xffffffff);
  checkUnsigned("File caller", entry.pc, 0xffffffff);
  checkUnsigned("File parameter block", entry.block, board.ram.size - 18);
  checkUnsigned("Volume record", entry.vcb, board.ram.size - 90);
  checkUnsigned("Volume map", entry.map, board.ram.size - 1);
  validateLayout(entry.before);
  if (!operations.includes(operation) || !file.number || file.name !== entry.before.name
    || !["internal", "external"].includes(file.drive) || typeof file.volume !== "string" || file.volume.length > 27) {
    throw new TypeError("Invalid MFS file change.");
  }
  if (operation === "_Write" || operation === "_SetEOF") {
    if (!fork || !forks.includes(fork)) throw new TypeError("Invalid MFS fork.");
    checkUnsigned("File reference", reference!, 0x7fff);
  } else if (fork !== undefined || reference !== undefined) throw new TypeError("Unexpected MFS fork.");
}

function validateLayout(value: Layout) {
  if (typeof value.name !== "string" || !value.name || value.name.length > 255) throw new TypeError("Invalid MFS name.");
  checkUnsigned("Directory offset", value.directory, Mac400kDisk.size - 1);
  for (const kind of forks) {
    const { length, blocks } = value[kind];
    checkUnsigned("MFS length", length, Mac400kDisk.size);
    if (!Array.isArray(blocks) || blocks.length > 800) throw new TypeError("Invalid MFS chain.");
    for (const block of blocks) checkUnsigned("MFS block", block, 801);
  }
}
