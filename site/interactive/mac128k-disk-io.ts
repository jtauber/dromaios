import { checkUnsigned } from "../../src/components/validation.js";
import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacDrive } from "../../src/machines/68000/mac-128k/floppy.js";
import type { MacCall, MacCallStack } from "./mac128k-call-stack.js";
import { MacCacheWrites, type CachedWrite } from "./mac128k-cache-writes.js";
import { MacFileCreations } from "./mac128k-file-creations.js";
import { MacFileChanges } from "./mac128k-file-changes.js";
import { macFileTransfer } from "./mac128k-file-manager.js";
import { MacFileTransfers } from "./mac128k-file-transfers.js";
import { MacSectorWrites } from "./mac128k-sector-writes.js";
import { createMacFileStops, type MacFileHit } from "./mac128k-file-stops.js";
import { mountedMacDisk, ramLong, ramPointer, ramSignedWord, ramWord } from "./mac128k-inspection.js";
import type { MacTrapCatalogue } from "./mac128k-toolbox.js";

type Boundary = ReturnType<typeof stepMac128k>;
export interface PendingDiskCall {
  readonly opcode: number;
  readonly caller: number;
  readonly pointer: number;
  readonly detached?: true;
}

/** Keep the enclosing file buffer distinct from the driver's sector buffer. */
function enclosingTransfer(board: Mac128k, stack: MacCallStack, catalogue: MacTrapCatalogue) {
  for (let i = stack.frames.length - 1; i >= 0; i--) {
    const { trapOpcode, parameterBlock, caller } = stack.frames[i]!.call;
    if (trapOpcode === undefined || parameterBlock === undefined) continue;
    const trap = catalogue.files.get(trapOpcode);
    if (!trap) continue;
    const file = macFileTransfer(board, trap, parameterBlock);
    if (!file || file.slots.has("ioCompletion")) return;
    return { caller, name: trap.name, block: file.block, buffer: file.buffer, requested: file.requested };
  }
}

interface VolumeFlush {
  readonly call: MacCall;
  status?: number;
}

function pendingRequest(board: Mac128k, stack: MacCallStack, catalogue: MacTrapCatalogue, call: PendingDiskCall) {
  const trap = catalogue.files.get(call.opcode);
  if (!trap || !(call.opcode & 0x0400)) return;
  const io = macFileTransfer(board, trap, call.pointer);
  if (!io) return;
  const { slots, block, buffer, requested } = io;
  // Only the Sony driver's absolute byte positions identify offsets in a disk image.
  const result = slots.get("ioResult"), actual = slots.get("ioActCount");
  const reference = slots.get("ioRefNum"), driveNumber = slots.get("ioVRefNum");
  const position = slots.get("ioPosOffset"), mode = slots.get("ioPosMode"), completion = slots.get("ioCompletion");
  if (result === undefined || actual === undefined || reference === undefined || driveNumber === undefined
    || position === undefined || mode === undefined || completion === undefined) return;
  if (ramSignedWord(board, reference) !== -5 || ramWord(board, result) !== 1 || ramWord(board, mode) !== 1) return;
  const number = ramWord(board, driveNumber);
  if (number !== 1 && number !== 2) return;
  const drive: MacDrive = number === 1 ? "internal" : "external";
  const medium = call.detached ? null : mountedMacDisk(board, drive);
  let flush: VolumeFlush | undefined;
  for (const outer of stack.frames) {
    if (outer.call.trapOpcode === 0xa013) flush = { call: outer.call };
  }
  return { call, name: trap.name, drive, medium, block, buffer, requested, result, actual, flush,
    lastWrite: medium?.lastWrite,
    callback: ramPointer(board, completion), offset: ramLong(board, position),
    file: enclosingTransfer(board, stack, catalogue) };
}

export type DiskRequest = NonNullable<ReturnType<typeof pendingRequest>>;
export interface DiskCompletion {
  readonly request: DiskRequest;
  readonly status: number;
  readonly count: number;
  readonly hits: readonly MacFileHit[];
  readonly flushed: readonly CachedWrite[];
  readonly instruction: Boundary["instruction"];
  readonly pc: number;
}

/** Trap History records the return. The driver finishes later by replacing ioInProgress in RAM. */
export class MacDiskIO {
  #pending: DiskRequest[] = [];
  #recent: DiskCompletion[] = [];
  get pending(): readonly DiskRequest[] { return this.#pending; }
  get recent(): readonly DiskCompletion[] { return this.#recent; }
  completed?: DiskCompletion;

  readonly files: MacFileTransfers;
  readonly creations: MacFileCreations;
  readonly changes: MacFileChanges;
  readonly cache = new MacCacheWrites();
  readonly sectors = new MacSectorWrites();
  constructor(readonly fileStops = createMacFileStops()) {
    this.files = new MacFileTransfers(fileStops);
    this.creations = new MacFileCreations(fileStops);
    this.changes = new MacFileChanges(fileStops);
  }

  snapshot(board: Mac128k): PendingDiskCall[] {
    // A replacement in the same drive cannot inherit the original request on restore.
    return this.#pending.map(({ call, drive, medium }) => {
      return medium === mountedMacDisk(board, drive) ? { ...call } : { ...call, detached: true };
    });
  }

  restore(board: Mac128k, stack: MacCallStack, catalogue: MacTrapCatalogue, saved: readonly PendingDiskCall[]): void {
    if (!Array.isArray(saved)) throw new TypeError("Invalid pending Macintosh disk requests.");
    for (const { opcode, caller, pointer, detached } of saved) {
      checkUnsigned("Disk trap opcode", opcode, 0xffff);
      checkUnsigned("Disk caller", caller, 0xffffffff);
      checkUnsigned("Disk parameter block", pointer, 0xffffff);
      if (detached !== undefined && detached !== true) throw new TypeError("Invalid pending Macintosh disk identity.");
      const request = pendingRequest(board, stack, catalogue, { opcode, caller, pointer, ...(detached && { detached }) });
      if (!request || this.#pending.some(other => other.block === request.block)) {
        throw new TypeError("Invalid pending Macintosh disk request.");
      }
      this.#pending.push(request);
    }
  }

  observe(board: Mac128k, record: Boundary, stack: MacCallStack, catalogue: MacTrapCatalogue): void {
    this.completed = undefined;
    this.sectors.committed = undefined;
    this.creations.hit = undefined;
    this.changes.blocks.hit = undefined;
    for (let i = this.#pending.length - 1; i >= 0; i--) {
      const request = this.#pending[i]!;
      const field = request.medium?.lastWrite;
      if (field && field !== request.lastWrite) {
        request.lastWrite = field;
        this.sectors.record(board, request, field, record.before.physicalPc);
        this.changes.blocks.sector(board, request, field.sector, record.before.physicalPc);
        this.creations.sector(board, request, this.files, field.sector, record.before.physicalPc);
      }
      const status = ramSignedWord(board, request.result);
      if (status === 1) continue;
      this.#pending.splice(i, 1);
      const count = ramLong(board, request.actual);
      this.completed = { request, status, count, hits: this.fileStops.match(board, request, status, count),
        flushed: this.cache.complete(board, request, status, count),
        instruction: record.instruction, pc: record.before.physicalPc };
      this.#recent.unshift(this.completed);
      if (this.#recent.length > 32) this.#recent.pop();
    }
    this.files.observe(board, record, stack, catalogue, this.completed);
    this.changes.observe(board, record, stack, catalogue, this.files.completed);
    if (this.files.completed) this.cache.remember(board, this.files.completed);
    const call = stack.returnedTrap;
    if (call?.parameterBlock === undefined || call.trapOpcode === undefined) return;
    const trap = catalogue.files.get(call.trapOpcode);
    if (trap && !(record.after.d0 & 0xffff)) this.creations.returned(board, call, trap, this.files);
    if (call.trapOpcode === 0xa013) {
      for (const { request } of this.#recent) {
        if (request.flush?.call === call) request.flush.status = record.after.d0 << 16 >> 16;
      }
    }
    const request = pendingRequest(board, stack, catalogue, {
      pointer: call.parameterBlock, opcode: call.trapOpcode, caller: call.caller,
    });
    if (request && !this.#pending.some(other => other.block === request.block)) this.#pending.push(request);
  }
}
