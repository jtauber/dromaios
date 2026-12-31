import type { Dos33SectorWrite } from "../../src/components/devices/dos33-disk.js";
import { hex } from "./6502-disassembly.js";
import { apple2Directory } from "./apple2-file-stops.js";
import { validProdosBuffer } from "./apple2-disk-buffers.js";
import type { MliCall, OpenFile } from "./apple2-mli.js";
import type { ProdosLayout } from "./apple2-prodos-changes.js";
import { prodosOpenFile, writingProdosIndex } from "./apple2-prodos-transfer.js";
import type { createApple2Session } from "./apple2-session.js";
import { sectorLabel } from "./dos33-catalogue.js";
import { prodosPosition } from "./prodos-catalogue.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];
export const writeRoles = ["Index", "Bitmap", "Directory", "Data", "Unclassified"] as const;
type Role = typeof writeRoles[number];
export interface ProdosWrite {
  number: number; // Within this call, independent of the drive trace.
  ticks: number;
  index: number; // Sector in DOS order.
  role: Role;
  buffer: number;
  changed: number;
  sample: { offset: number; before: number; after: number }[];
}

export interface ProdosWriteStop {
  phase: "write";
  command?: number;
  path?: string;
  role?: Role;
  changedOnly?: boolean;
  // A replay stop distinguishes repeated writes of the same sector.
  number?: number;
  index?: number;
}

const sector = (n: number) => Number.isInteger(n) && n >= 0 && n < 560;
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const byte = (n: number) => Number.isInteger(n) && n >= 0 && n <= 255;
const sampleLimit = 8;
export const writeLimit = 64;

export function validWriteStop(stop: ProdosWriteStop) {
  return (stop.role === undefined || writeRoles.includes(stop.role)) &&
    (stop.changedOnly === undefined || typeof stop.changedOnly === "boolean") &&
    (stop.number === undefined ? stop.index === undefined : positive(stop.number) && sector(stop.index!));
}

export function validProdosWrites(writes: ProdosWrite[]) {
  return Array.isArray(writes) && writes.length > 0 && writes.length <= writeLimit && writes.every((w, i) => {
    if (!w || !positive(w.number) || !positive(w.ticks) || !sector(w.index) || !writeRoles.includes(w.role)) return false;
    return validProdosBuffer(w.buffer, prodosPosition(w.index, 0).offset) &&
      (!i || w.number === writes[i - 1]!.number + 1 && w.ticks > writes[i - 1]!.ticks) &&
      Number.isInteger(w.changed) && w.changed >= 0 && w.changed <= 256 &&
      Array.isArray(w.sample) && w.sample.length === Math.min(w.changed, sampleLimit) &&
      w.sample.every((s, j) => s && byte(s.offset) && byte(s.before) && byte(s.after) && s.before !== s.after &&
        (!j || w.sample[j - 1]!.offset < s.offset));
  });
}

// ProDOS 2.4.3 clears a seedling before writing its name or bitmap.
// Require a zeroed block and exactly one new reservation in the RAM bitmap.
function creatingSeedling({ bank1 }: Machine, call: MliCall, layout: ProdosLayout, block: number, base: number) {
  if (call.command !== 0xc0 || call.input[0] !== 7 || call.input[7] !== 1) return false;
  if (base !== 0xdc00 || layout.blocks[block] !== null) return false;
  for (let i = 0; i < 512; i++) if (bank1.read(0xc00 + i) !== 0) return false;
  return layout.blocks.every((owner, i) => {
    const free = !!(bank1.read(0xa00 + (i >> 3)) & (0x80 >> (i & 7)));
    return free === (owner === null && i !== block);
  });
}

// During DESTROY the index can already be unreadable by the time we see
// its second half. Use the directory and allocation at entry to the MLI.
function roleAt(machine: Machine, call: MliCall, layout: ProdosLayout | undefined, files: Iterable<OpenFile>,
  block: number, base: number): Role {
  if (!layout) return "Unclassified";
  if (block === layout.bitmap) return "Bitmap";
  if (layout.root?.includes(block) || layout.entries.some(e => e.entryBlock === block)) return "Directory";
  const owner = layout.blocks[block];
  if (owner && owner !== "reserved") return owner.role === "Master index" ? "Index" : owner.role;
  if (creatingSeedling(machine, call, layout, block, base)) return "Data";

  // A seedling promoted by WRITE may still have its old directory entry.
  // Check the open record and buffer before identifying an unpublished block.
  for (const file of files) {
    if (base !== file.buffer && base !== file.buffer + 512) continue;
    const image = machine.disk.inspectMedium()?.snapshot();
    const volume = image && apple2Directory(image).volume;
    if (!volume) continue;
    if (base === file.buffer + 512 && writingProdosIndex(machine, volume, file, block)) return "Index";
    const live = prodosOpenFile(machine, volume, file);
    if (live?.buffer === base && live.data === block && live.blocks.includes(block)) return "Data";
  }
  return "Unclassified";
}

export function captureProdosWrite(machine: Machine, call: MliCall, layout: ProdosLayout | undefined, files: Iterable<OpenFile>,
  write: Dos33SectorWrite, previous: readonly number[], buffer: number): ProdosWrite {
  const number = (call.writes?.at(-1)?.number ?? 0) + 1;
  const index = write.track * 16 + write.sector;
  const { block, offset } = prodosPosition(index, 0);
  const role = roleAt(machine, call, layout, files, block, buffer - offset);
  const sample: ProdosWrite["sample"] = [];
  let changed = 0;
  write.bytes.forEach((after, at) => {
    const before = previous[at]!;
    if (before === after) return;
    changed++;
    if (sample.length < sampleLimit) sample.push({ offset: at, before, after });
  });
  return { number, ticks: machine.clock.ticks, index, role, buffer, changed, sample };
}

export function matchesWrite(stop: ProdosWriteStop, write: ProdosWrite) {
  return (!stop.role || stop.role === write.role) && (!stop.changedOnly || write.changed > 0) &&
    (stop.number === undefined || stop.number === write.number && stop.index === write.index);
}

export function describeWrite(write: ProdosWrite) {
  const { block, offset } = prodosPosition(write.index, 0);
  const label = write.buffer >= 0xd000 ? "LC bank 1" : "RAM";
  return `#${write.number} · ${write.role} block ${block} +$${hex(offset, 3)} · ${sectorLabel(write.index)} · ${label} $${hex(write.buffer)}`;
}

export function describeDifferences(write: ProdosWrite) {
  if (!write.changed) return "Identical rewrite";
  const { offset } = prodosPosition(write.index, 0);
  const bytes = write.sample.map(s => `+$${hex(offset + s.offset, 3)} $${hex(s.before, 2)} → $${hex(s.after, 2)}`);
  if (write.changed > bytes.length) bytes.push(`… ${write.changed} changes`);
  return bytes.join(" · ");
}
