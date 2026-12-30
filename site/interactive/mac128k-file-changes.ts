import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { checkUnsigned } from "../../src/components/validation.js";
import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacCallStack, MacFrame } from "./mac128k-call-stack.js";
import { MacBlockWatches, type ReleasedBlock } from "./mac128k-blocks.js";
import { fileBlockOffset, stringAt } from "./mac128k-file-manager.js";
import type { createMacFileStops, MacFileIdentity } from "./mac128k-file-stops.js";
import { openFork, volumeFor, watchedMedium, workingMfs, type MacFileTransfer } from "./mac128k-file-transfers.js";
import { ramPointer, ramSignedWord } from "./mac128k-inspection.js";
import type { MacTrapCatalogue } from "./mac128k-toolbox.js";
import type { inspectMfs, MfsFork } from "./mfs.js";

type Volume = ReturnType<typeof inspectMfs>;
type Stops = ReturnType<typeof createMacFileStops>;
const operations = ["_Create", "_Write", "_SetEOF", "_Rename", "_Delete"] as const;
type Operation = typeof operations[number];
const forks = ["data", "resource"] as const;
interface Layout {
  name: string;
  directory: number;
  data: { length: number; blocks: number[] };
  resource: { length: number; blocks: number[] };
}
type Filename = Omit<MacFileIdentity, "number">;
interface Call {
  pc: number;
  block: number;
  vcb: number;
  map: number;
  fork?: typeof forks[number];
  reference?: number;
  newName?: string;
}
interface Existing extends Call {
  operation: Exclude<Operation, "_Create">;
  file: MacFileIdentity;
  before: Layout;
  freeBefore?: number[];
}
interface Creating extends Call {
  operation: "_Create";
  file: Filename;
}
type Entry = Existing | Creating;
export type MacFileChange = ((Existing & { after?: Layout })
  | (Creating & { file: MacFileIdentity; before?: never; after: Layout })) & {
  write?: { offset: number; count: number };
};
export interface MacChangesSnapshot {
  pending: (Entry & { frame: number })[];
  recent: MacFileChange[];
  released?: ReleasedBlock[];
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

function watched(stops: Stops, file: Filename & { number?: number }, newName?: string) {
  return stops.changes.some(point => point.drive === file.drive && point.created === file.created
    && point.volume === file.volume && (point.direction === "changes"
      ? point.number === file.number : point.name === file.name || point.name === newName));
}

/** Save the old chains before the ROM can free them or compact the directory. */
function begin(board: Mac128k, frame: MacFrame, catalogue: MacTrapCatalogue, stops: Stops, blocks: MacBlockWatches): Active | undefined {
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
  const identity = { drive, volume: volume.volume, created };
  const selected = operation === "_Rename" || operation === "_Create" ? [] : blocks.watches(identity);
  if (!selected.length && !stops.changes.some(point => point.drive === drive && point.volume === volume.volume
    && point.created === created && (point.direction === "filename" || !open || point.number === open.number))) return;
  const medium = watchedMedium(board, identity, vcb);
  const working = medium && workingMfs(board, medium, vcb, open);
  if (!medium || !working || working.name !== volume.volume || working.created !== created) return;
  const name = open ? undefined : stringAt(board, ramPointer(board, block + 18));
  const number = open?.number ?? working.files.find(file => file.name === name)?.number;
  const common = { pc: caller, block, vcb, map: ramPointer(board, vcb + 80), frame, medium };
  if (operation === "_Create") {
    if (!name || number !== undefined) return;
    const file = { ...identity, name };
    if (watched(stops, file)) return { ...common, operation, file };
    return;
  }
  if (!number) return;
  const before = layout(working, number);
  if (!before) return;
  const file = { ...identity, number, name: before.name };
  const newName = operation === "_Rename" ? stringAt(board, ramPointer(board, block + 28)) : undefined;
  const free = selected.filter(p => working.isFree(p.block)).map(p => p.block);
  if (!watched(stops, file, newName) && !free.length
    && !selected.some(p => forks.some(fork => before[fork].blocks.includes(p.block)))) return;
  return { ...common, file, operation, fork: open?.fork, reference, before, newName,
    ...(free.length && { freeBefore: free }) };
}

function finish(board: Mac128k, active: Active, blocks: MacBlockWatches, transfer?: MacFileTransfer): MacFileChange | undefined {
  const { frame, medium, ...entry } = active;
  const { vcb, fork, reference } = entry;
  if (watchedMedium(board, entry.file, vcb) !== medium) return;
  const open = reference === undefined ? undefined : openFork(board, reference);
  const volume = workingMfs(board, medium, vcb, open);
  if (!volume || volume.name !== entry.file.volume || volume.created !== entry.file.created) return;
  if (entry.operation !== "_Create" && fork && (open?.number !== entry.file.number || open.vcb !== vcb || open.fork !== fork)) return;
  const change = completedChange(entry, volume, medium, transfer);
  if (change) blocks.change(medium, change, volume);
  return change;
}

function completedChange(entry: Entry, volume: Volume, medium: Mac400kDisk, transfer?: MacFileTransfer): MacFileChange | undefined {
  if (entry.operation === "_Create") {
    const number = volume.files.find(file => file.name === entry.file.name)?.number;
    const after = number && layout(volume, number);
    if (number && after) return { ...entry, file: { ...entry.file, number }, after };
    return;
  }
  const { operation, file, before, fork, reference } = entry;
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
  if (operation === "_Rename") {
    if (after.name === before.name || (entry.newName && after.name !== entry.newName)) return;
    return { ...entry, after };
  }
  if (!fork || after.name !== before.name) return;
  const old = before[fork], next = after[fork];
  const changed = old.blocks.length !== next.blocks.length || old.blocks.some((block, i) => block !== next.blocks[i]);
  if (operation === "_SetEOF") return changed || old.length !== next.length ? { ...entry, after } : undefined;
  // A document can take hundreds of writes. Keep the first byte and allocation boundaries.
  if (transfer?.operation !== "_Write" || transfer.medium !== medium || transfer.reference !== reference
    || transfer.block !== entry.block || (transfer.start.offset !== 0 && !changed)) return;
  return { ...entry, after, write: { offset: transfer.start.offset, count: transfer.count } };
}

/** Only compare two observed owners when the history includes both sides of the handoff. */
export function previousOwner(history: readonly MacFileChange[], change: MacFileChange) {
  const { file, after } = change;
  if (!after) return;
  let acquired = false;
  for (const event of history.slice(history.indexOf(change))) {
    const other = event.file;
    if (other.drive !== file.drive || other.volume !== file.volume || other.created !== file.created) continue;
    if (acquired && event.before?.name === after.name) {
      if (other.number !== file.number && (event.operation === "_Delete" || event.operation === "_Rename")) return event;
      return;
    }
    if (other.number === file.number && event.after?.name === after.name
      && (event.operation === "_Create" || event.operation === "_Rename")) acquired = true;
  }
}

/** Follow either the same MFS number or the successive owners of a name. */
export class MacFileChanges {
  #pending: Active[] = [];
  #recent: MacFileChange[] = [];
  get recent(): readonly MacFileChange[] { return this.#recent; }
  hit?: MacFileChange;
  readonly blocks: MacBlockWatches;
  constructor(readonly stops: Stops) { this.blocks = new MacBlockWatches(stops); }

  observe(board: Mac128k, record: ReturnType<typeof stepMac128k>, stack: MacCallStack,
    catalogue: MacTrapCatalogue, transfer?: MacFileTransfer) {
    this.hit = undefined;
    if ((this.stops.changes.length || this.stops.blocks.length) && "exception" in record && record.exception?.source === "line-a") {
      const frame = stack.frames.at(-1);
      const entry = frame && begin(board, frame, catalogue, this.stops, this.blocks);
      if (entry) this.#pending.push(entry);
    }
    while (this.#pending.length && this.#pending.at(-1)!.frame.status !== "active") {
      const active = this.#pending.pop()!, { frame, file } = active;
      if (frame.status !== "returned" || (record.after.d0 & 0xffff) || ramSignedWord(board, active.block + 16) !== 0) continue;
      const change = finish(board, active, this.blocks, transfer);
      if (!change || (!this.blocks.hit && !watched(this.stops, file, active.newName))) continue;
      this.hit = change;
      this.#recent.unshift(change);
      if (this.#recent.length > 32) this.#recent.pop();
    }
  }

  snapshot(board: Mac128k, stack: MacCallStack): MacChangesSnapshot | undefined {
    const pending = this.#pending.filter(e => watchedMedium(board, e.file, e.vcb) === e.medium)
      .map(({ medium, frame, ...entry }) => ({ ...entry, frame: stack.frames.indexOf(frame) }));
    const released = this.blocks.snapshot(board);
    if (pending.length || this.#recent.length || released) {
      return { ...structuredClone({ pending, recent: this.#recent }), ...(released && { released }) };
    }
  }

  restore(board: Mac128k, stack: MacCallStack, catalogue: MacTrapCatalogue, saved: MacChangesSnapshot) {
    if (!Array.isArray(saved.pending) || saved.pending.length > stack.frames.length
      || !Array.isArray(saved.recent) || saved.recent.length > 32) throw new TypeError("Invalid MFS file history.");
    for (const change of saved.recent) {
      validateEntry(board, change);
      if (change.operation === "_Create") {
        checkUnsigned("Created file number", change.file.number, 0xffffffff);
        if (!change.file.number || change.before !== undefined || change.after?.name !== change.file.name) {
          throw new TypeError("Invalid MFS creation.");
        }
      }
      if ((change.operation === "_Delete") !== (change.after === undefined)
        || (change.operation === "_Write") !== (change.write !== undefined)) throw new TypeError("Invalid MFS result.");
      if (change.after) validateLayout(change.after);
      if (change.write) {
        checkUnsigned("Write offset", change.write.offset, Mac400kDisk.size);
        checkUnsigned("Write count", change.write.count, Mac400kDisk.size - change.write.offset);
      }
    }
    this.#recent = structuredClone(saved.recent);
    if (saved.released !== undefined) this.blocks.restore(board, saved.released);
    let last = -1;
    for (const entry of saved.pending) {
      validateEntry(board, entry);
      if (entry.operation === "_Create" && ("number" in entry.file || "before" in entry)) {
        throw new TypeError("A pending creation has no file yet.");
      }
      const frame = stack.frames[entry.frame], medium = watchedMedium(board, entry.file, entry.vcb);
      const call = frame?.call;
      const trap = call?.trapOpcode !== undefined && catalogue.files.get(call.trapOpcode);
      if (!frame || entry.frame <= last || !medium || call?.caller !== entry.pc || call.parameterBlock === undefined
        || !trap || trap.name !== entry.operation
        || fileBlockOffset(board, call.parameterBlock, [...trap.inputs, ...trap.outputs]) !== entry.block) {
        throw new TypeError("Invalid pending MFS change.");
      }
      last = entry.frame;
      if (watched(this.stops, entry.file, entry.newName) || this.blocks.watches(entry.file).length) {
        this.#pending.push({ ...structuredClone(entry), frame, medium });
      }
    }
  }
}

function validateEntry(board: Mac128k, entry: Entry) {
  const { file, operation, reference, fork } = entry;
  checkUnsigned("Volume creation date", file.created, 0xffffffff);
  checkUnsigned("File caller", entry.pc, 0xffffffff);
  checkUnsigned("File parameter block", entry.block, board.ram.size - 18);
  checkUnsigned("Volume record", entry.vcb, board.ram.size - 90);
  checkUnsigned("Volume map", entry.map, board.ram.size - 1);
  if (entry.operation !== "_Create") {
    checkUnsigned("MFS file number", entry.file.number, 0xffffffff);
    validateLayout(entry.before);
    if (entry.freeBefore !== undefined) {
      if (!Array.isArray(entry.freeBefore) || entry.freeBefore.length > 64) throw new TypeError("Invalid MFS block list.");
      for (const block of entry.freeBefore) {
        checkUnsigned("Free block", block, 801);
        if (block < 2 || forks.some(fork => entry.before[fork].blocks.includes(block))) throw new TypeError("Invalid free block.");
      }
    }
    if (!entry.file.number || file.name !== entry.before.name) throw new TypeError("Invalid MFS file identity.");
  }
  if (!operations.includes(operation) || typeof file.name !== "string" || !file.name || file.name.length > 255
    || (entry.newName !== undefined && (operation !== "_Rename" || typeof entry.newName !== "string" || entry.newName.length > 255))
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
