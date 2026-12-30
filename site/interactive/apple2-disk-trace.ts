import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import { dos33LogicalSectors, type Dos33SectorWrite } from "../../src/components/devices/dos33-disk.js";
import { disassemble6502, hex, type InstructionCatalogue } from "./6502-disassembly.js";
import type { createApple2Session } from "./apple2-session.js";
import { apple2RamRegions, type Apple2MemoryChange } from "./apple2-inspection.js";
import { createApple2Mli, mliFields, type MliCall } from "./apple2-mli.js";
import { prodosFileLocation, prodosPosition, prodosSparsePointer } from "./prodos-catalogue.js";
import { prodosOpenFile } from "./apple2-prodos-transfer.js";
import { prodosWriteBuffer, ultima5WriteBuffer } from "./apple2-disk-buffers.js";
import { apple2Directory, apple2FileAt, describeFileStop, type Apple2FilePoint } from "./apple2-file-stops.js";
import { sectorLabel } from "./dos33-catalogue.js";
import { createDos33ReadTrace, dos33WriteBuffer } from "./dos33-reads.js";
import { createBloadTrace, type BloadStore } from "./dos33-bload.js";
import type { Dos33ObservedField } from "./dos33-stream.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];
type Write = { number: number; write: Dos33SectorWrite; buffer?: number; driver?: string };
type Transfer = Dos33SectorWrite & { number?: number; buffer?: number; driver?: string };
export type Apple2FileHit = {
  readonly point: Apple2FilePoint;
  readonly value: number;
  readonly address?: number;
  readonly pending: boolean;
  readonly number?: number;
  readonly record: Cpu6502StepRecord;
  readonly driver?: string;
  readonly bload?: BloadStore;
} & ({ readonly index: number; readonly byte: number; readonly sparsePointer?: undefined }
  | { readonly index?: undefined; readonly byte?: undefined; readonly sparsePointer: number });

export function describeFileHit(hit: Apple2FileHit, instructions: InstructionCatalogue) {
  const { point, index, byte, value, address, record, driver } = hit;
  const pc = record.before.pc;
  const parts = [`${describeFileStop(point)} = $${hex(value, 2)}`,
    `$${hex(pc)} ${disassemble6502(pc, record.instruction.bytes, instructions)} → $${hex(record.after.pc)}`];
  if (index === undefined) parts.push("Sparse · zero supplied by ProDOS · no data sector");
  else {
    parts.push(`${sectorLabel(index)} P${dos33LogicalSectors.indexOf(index & 15)} +$${hex(byte, 2)}`);
    const image = hex(index * 256 + byte, 5);
    if (driver === "ProDOS") {
      const { block, offset } = prodosPosition(index, byte);
      parts.push(`block ${block} · .po $${hex(block * 512 + offset, 5)} · DOS order $${image}`);
    } else parts.push(`image $${image}`);
  }
  if (hit.bload) {
    const { header, base, buffer, sourcePc, address, bank } = hit.bload;
    parts.push(`Header $${hex(header)} · loaded at $${hex(base)}`);
    const source = buffer === undefined ? "RWTS direct" : `$${hex(sourcePc!)} read $${hex(buffer)}`;
    const target = apple2RamRegions.find(r => r.part === (bank ?? "ram"))!;
    parts.push(`${source} → ${target.label} $${hex(address)}`);
  } else if (address !== undefined) parts.push(`${driver ?? "DOS"} ${address >= 0xd000 ? "LC bank 1" : "RAM"} $${hex(address)}`);
  if (hit.pending) parts.push(driver === "ProDOS" ? "Directory EOF pending" : "T/S link pending in RAM");
  return parts.join(" · ");
}

/** Mount-scoped histories, browser-scoped stop preferences. Delivery is after the CPU instruction. */
export function createApple2DiskTrace() {
  const mli = createApple2Mli(), bload = createBloadTrace();
  const rwts = createDos33ReadTrace(), writes: Write[] = [];
  let medium: ReturnType<Machine["disk"]["inspectMedium"]> = null, detach: (() => void) | undefined;
  let points: readonly Apple2FilePoint[] = [], sequence = 0, pending: Write | undefined;
  let field: Dos33ObservedField | undefined, hit: Apple2FileHit | undefined;

  function clearWrites() { writes.length = 0; sequence = 0; }
  function interrupt(restored = false) {
    hit = pending = field = undefined;
    rwts.interrupt(restored); mli.reset(); bload.reset();
  }
  function match(machine: Machine, record: Cpu6502StepRecord, direction: Apple2FilePoint["direction"], transfer: Transfer) {
    if (!medium || !points.length) return;
    const index = transfer.track * 16 + transfer.sector;
    for (const point of points) {
      if (!point.enabled || point.direction !== direction) continue;
      const byte = point.offset & 255, buffer = transfer.buffer;
      const flushing = transfer.driver === "ProDOS" && buffer !== undefined
        ? mli.flushing(buffer - prodosPosition(index, 0).offset) : undefined;
      const file = apple2FileAt(medium.snapshot(), index, byte,
        direction === "write" && buffer !== undefined && (transfer.driver === "DOS" || flushing)
          ? { machine, buffer, flushing } : undefined);
      if (file?.name !== point.name || file.offset !== point.offset) continue;
      return { point, index, byte, record, number: transfer.number, value: transfer.bytes[byte]!,
        pending: !!file.pending, driver: transfer.driver, address: buffer === undefined ? undefined : buffer + byte };
    }
  }
  // A logical READ can be served entirely from ProDOS's cache. Attribute
  // only the returned range, never the unused tail of the caller's buffer.
  function delivered(machine: Machine, record: Cpu6502StepRecord, call: MliCall): Apple2FileHit | undefined {
    if (!medium || !points.length || call.command !== 0xca || !call.result || call.result.error) return;
    const { actual, buffer, ref } = mliFields(call);
    if (!actual || buffer === undefined) return;
    for (const point of points) {
      if (!point.enabled || point.direction !== "read" || point.name !== call.path) continue;
      const delta = point.offset - call.mark;
      if (delta < 0 || delta >= actual || buffer + delta >= 0xc000) continue;
      const image = medium.snapshot(), volume = apple2Directory(image).volume;
      const file = volume?.fileAtPath(point.name);
      if (!volume || !file) continue;
      const location = prodosFileLocation(file, point.offset);
      const address = buffer + delta, value = machine.ram.read(address);
      const delivered = { point, value, record, pending: false, driver: "ProDOS", address };
      if (location && apple2FileAt(image, location.sector, location.byte)?.name === point.name) {
        return { ...delivered, index: location.sector, byte: location.byte };
      }
      const sparsePointer = prodosSparsePointer(file, point.offset);
      if (sparsePointer === undefined || value !== 0) continue;
      // An unflushed allocation may already have filled a directory hole.
      const open = Array.from(mli.files).find(item => item.ref === ref);
      const live = open && prodosOpenFile(machine, volume, open);
      if (live?.blocks[Math.floor(point.offset / 512)] === 0) return { ...delivered, sparsePointer };
    }
  }
  return {
    mli, bload,
    get points() { return points; },
    setPoints(next: readonly Apple2FilePoint[]) { points = next; },
    get hit() { return hit; },
    get writes(): readonly Write[] { return writes; },
    get writeNumber() { return sequence; },
    rwts, clearWrites, interrupt,
    connect(machine: Machine, restored = false): boolean {
      const current = machine.disk.inspectMedium();
      if (medium === current && !restored) return false;
      detach?.(); medium = current; interrupt(restored); rwts.clear(); clearWrites();
      detach = medium?.observeWrites(write => {
        bload.reset();
        const dos = dos33WriteBuffer(machine, write), prodos = prodosWriteBuffer(machine, write);
        const buffer = dos ?? prodos ?? ultima5WriteBuffer(machine, write);
        const driver = dos !== undefined ? "DOS" : prodos !== undefined ? "ProDOS" : buffer !== undefined ? "Ultima V" : undefined;
        pending = { number: ++sequence, write, buffer, driver };
        writes.push(pending);
        if (writes.length > 64) writes.shift();
      });
      return true;
    },
    verified(data: Dos33ObservedField): void { field = data; },
    observe(machine: Machine, record: Cpu6502StepRecord, physicalWrites?: readonly Apple2MemoryChange[]) {
      const read = rwts.observe(machine, record, physicalWrites), call = mli.observe(machine, record);
      const store = bload.observe(machine, record, rwts.request, read, physicalWrites);
      hit = call && delivered(machine, record, call);
      if (store) {
        const point = points.find(p => p.enabled && p.direction === "bload" && p.name === store.name && p.offset === store.offset);
        if (point) hit = { point, index: store.index, byte: store.byte, value: record.before.a, address: store.address,
          record, bload: store, pending: false };
      } else if (pending) {
        const { number, write, buffer, driver } = pending;
        hit = match(machine, record, "write", { ...write, number, buffer, driver });
      } else if (read) hit = match(machine, record, "read", read);
      else if (field?.valid && field.bytes && field.sector !== undefined) {
        hit = match(machine, record, "field", { track: field.track, sector: field.sector, bytes: field.bytes });
      }
      pending = field = undefined;
      return hit;
    },
  };
}
export type Apple2DiskTrace = ReturnType<typeof createApple2DiskTrace>;
