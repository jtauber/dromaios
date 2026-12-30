import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { hex } from "./hex.js";
import { macRamOffset, ramLong, ramPointer, ramSignedWord, ramText, ramWord } from "./mac128k-inspection.js";
import type { TrapReading } from "./mac128k-toolbox.js";

interface FileField {
  readonly name: string;
  readonly offset: number;
  readonly size: 2 | 4;
  readonly representation: "code pointer" | "result word" | "string pointer" | "signed word" | "file reference"
    | "buffer pointer" | "byte count" | "position mode" | "signed offset";
}

export interface MacFileTrap {
  readonly name: string;
  readonly opcode: number;
  readonly inputs: readonly FileField[];
  readonly outputs: readonly FileField[];
}

export function stringAt(board: Mac128k, address: number): string | undefined {
  const start = macRamOffset(board, address, 1, false);
  if (start === undefined) return;
  const length = board.ram.read(start);
  if (start + 1 + length <= board.ram.size) return ramText(board, start + 1, length);
}

const recordSize = 30;
function fileTable(board: Mac128k) {
  const table = ramPointer(board, 0x34e);
  if (!table) return;
  const base = macRamOffset(board, table, 2);
  if (base === undefined) return;
  const size = ramWord(board, base);
  if (base + size <= board.ram.size) return { base, size };
}

export function* macFileReferences(board: Mac128k) {
  const table = fileTable(board);
  if (!table) return;
  for (let ref = 2; ref + recordSize <= table.size; ref += recordSize) {
    if (ramLong(board, table.base + ref)) yield ref;
  }
}

/** A file reference is a byte offset. Drivers use negative references and have no MFS record. */
export function macOpenFile(board: Mac128k, ref: number) {
  if (ref < 2 || (ref - 2) % recordSize) return;
  const table = fileTable(board);
  if (!table || ref + recordSize > table.size) return;
  const record = table.base + ref, number = ramLong(board, record);
  if (!number) return;
  const volume = ramPointer(board, record + 20);
  return { record, number, volume };
}

function fileReference(board: Mac128k, name: string, slot: number): TrapReading {
  const ref = ramSignedWord(board, slot);
  const open = macOpenFile(board, ref);
  if (!open) return { name, slot, value: ref < 0 ? `${ref} (driver)` : String(ref) };
  const { record, number, volume } = open;
  const title = volume && macRamOffset(board, volume, 45) !== undefined ? stringAt(board, volume + 44) : undefined;
  const file = title ? `file ${number} on ${title}` : `file ${number}`;
  return { name, slot, value: `${ref} (${file})`, target: record };
}

export function resultCode(value: number): string {
  return value === 0 ? "0 (noErr)" : value === 1 ? "1 (in progress)" : String(value);
}

function fieldAt(board: Mac128k, base: number, { name, offset, representation }: FileField): TrapReading {
  const slot = base + offset;
  switch (representation) {
    case "code pointer": {
      const address = ramPointer(board, slot);
      return address ? { name, slot, value: `$${hex(address, 6)}`, target: macRamOffset(board, address, 2) }
        : { name, slot, value: "NIL" };
    }
    case "result word": return { name, slot, value: resultCode(ramSignedWord(board, slot)) };
    case "signed word": return { name, slot, value: String(ramSignedWord(board, slot)) };
    case "file reference": return fileReference(board, name, slot);
    case "string pointer":
    case "buffer pointer": {
      const address = ramPointer(board, slot);
      if (!address) return { name, slot, value: "NIL" };
      const target = macRamOffset(board, address, 1, false);
      const pointer = `$${hex(address, 6)}`;
      if (target === undefined) return { name, slot, value: pointer + " (unavailable)" };
      if (representation === "buffer pointer") return { name, slot, value: pointer, target };
      const text = stringAt(board, address);
      return { name, slot, value: text === undefined ? pointer + " (unavailable)" : `“${text}”`, target };
    }
    case "byte count": return { name, slot, value: `${ramLong(board, slot)} bytes` };
    case "position mode": {
      const mode = ramWord(board, slot);
      const label = ["at mark", "from start", "from end", "relative to mark"][mode];
      return { name, slot, value: label ? `${mode} (${label})` : `$${hex(mode, 4)}` };
    }
    case "signed offset": {
      const value = ramLong(board, slot);
      return { name, slot, value: `${value | 0} ($${hex(value, 8)})` };
    }
  }
}

export function fileBlockOffset(board: Mac128k, pointer: number, fields: readonly FileField[]): number | undefined {
  const size = Math.max(...fields.map(field => field.offset + field.size));
  return pointer ? macRamOffset(board, pointer, size) : undefined;
}

export function macFileTransfer(board: Mac128k, trap: MacFileTrap, pointer: number) {
  const fields = [...trap.inputs, ...trap.outputs];
  const block = fileBlockOffset(board, pointer, fields);
  if (block === undefined) return;
  const slots = new Map(fields.map(field => [field.name, block + field.offset]));
  const buffer = slots.get("ioBuffer"), count = slots.get("ioReqCount");
  if (buffer === undefined || count === undefined) return;
  return { block, slots, buffer: ramPointer(board, buffer), requested: ramLong(board, count) };
}

function inspectBlock(board: Mac128k, address: number, fields: readonly FileField[]): TrapReading[] {
  const pointer = address & 0xffffff;
  const target = fileBlockOffset(board, pointer, fields);
  const value = pointer ? `$${hex(pointer, 6)}` : "NIL";
  if (target === undefined) return [{ name: "A0", value: pointer ? value + " (unavailable)" : value }];
  const readings: TrapReading[] = [{ name: "A0", value, target }];
  for (const field of fields) {
    readings.push(fieldAt(board, target, field));
    if (field.representation === "result word") {
      // Pending and failed requests can leave old values in the block. EOF can still deliver bytes.
      const status = ramSignedWord(board, target + field.offset);
      if (status !== 0 && status !== -39) break;
    }
  }
  return readings;
}

export function inspectFileRequest(board: Mac128k, trap: MacFileTrap, address: number): TrapReading[] {
  return inspectBlock(board, address, trap.inputs);
}

export function inspectFileResult(board: Mac128k, trap: MacFileTrap, address: number): TrapReading[] {
  const status = board.cpu.snapshot().d0 << 16 >> 16;
  return [{ name: trap.name + " D0.w", value: resultCode(status) }, ...inspectBlock(board, address, trap.outputs)];
}
