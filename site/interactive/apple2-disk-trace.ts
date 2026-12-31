import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import { dos33LogicalSectors, type Dos33SectorWrite } from "../../src/components/devices/dos33-disk.js";
import { disassemble6502, hex, type InstructionCatalogue } from "./6502-disassembly.js";
import type { createApple2Session } from "./apple2-session.js";
import { apple2RamRegions, type Apple2MemoryChange } from "./apple2-inspection.js";
import { createApple2Mli, type MliCall } from "./apple2-mli.js";
import { prodosImageByte, prodosPosition } from "./prodos-catalogue.js";
import { describeProdosDelivery, describeProdosFill, type ProdosDelivery, type ProdosFill } from "./apple2-prodos-read.js";
import { prodosCacheSource } from "./apple2-prodos-transfer.js";
import { prodosWriteBuffer, ultima5WriteBuffer } from "./apple2-disk-buffers.js";
import { apple2FileAt, describeFileStop, type Apple2FilePoint } from "./apple2-file-stops.js";
import { sectorLabel } from "./dos33-catalogue.js";
import { createDos33ReadTrace, dos33WriteBuffer } from "./dos33-reads.js";
import { createBloadTrace, type BloadStore } from "./dos33-bload.js";
import type { Dos33ObservedField } from "./dos33-stream.js";
import type { ProdosWrite } from "./apple2-prodos-writes.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];
type Write = { number: number; write: Dos33SectorWrite; buffer?: number; driver?: string; prodos?: ProdosWrite };
type Transfer = Dos33SectorWrite & { number?: number; buffer?: number; driver?: string };
export type Apple2FileHit = {
  readonly point: Apple2FilePoint;
  readonly value: number;
  readonly address?: number;
  readonly pending: boolean;
  readonly number?: number;
  readonly record: Cpu6502StepRecord;
  readonly driver?: string;
  readonly delivery?: ProdosDelivery;
  readonly cacheSource?: ProdosFill;
  readonly bload?: BloadStore;
} & ({ readonly index: number; readonly byte: number; readonly sparsePointer?: undefined }
  | { readonly index?: undefined; readonly byte?: undefined; readonly sparsePointer: number });

export function describeFileHit(hit: Apple2FileHit, instructions: InstructionCatalogue) {
  const { point, index, byte, value, address, record, driver } = hit;
  const pc = record.before.pc;
  const parts = [`${describeFileStop(point)} = $${hex(value, 2)}`,
    `$${hex(pc)} ${disassemble6502(pc, record.instruction.bytes, instructions)} → $${hex(record.after.pc)}`];
  if (driver === "ProDOS" && point.direction === "read" && address !== undefined) {
    parts.push("MLI delivery");
    if (hit.delivery) parts.push(describeProdosDelivery(hit.delivery, address));
    if (hit.cacheSource) parts.push(`Filled by ${describeProdosFill(hit.cacheSource)}`);
  }
  if (index !== undefined) {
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
  let points: readonly Apple2FilePoint[] = [], sequence = 0;
  let pending: { row: Write; previous: readonly number[] } | undefined;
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
    if (!medium || !points.length || call.command !== 0xca || !call.result || call.result.error || !call.allocation) return;
    for (const point of points) {
      if (!point.enabled || point.direction !== "read" || point.name !== call.path) continue;
      const range = call.allocation.ranges.find(r => point.offset >= r.offset && point.offset < r.offset + r.length);
      if (!range) continue;
      const delta = point.offset - range.offset, address = range.address + delta;
      if (address >= 0xc000) continue;
      const value = machine.ram.read(address), source = range.delivery;
      const delivery = source && source.kind !== "zero" ? { ...source, source: source.source + delta } : source;
      const cacheSource = prodosCacheSource(call.allocation, range);
      const delivered = { point, value, record, pending: !!range.pending, driver: "ProDOS", address, delivery, cacheSource };
      if (range.block !== undefined) {
        const image = prodosImageByte(range.block, point.offset);
        return { ...delivered, index: image >> 8, byte: image & 255 };
      }
      if (range.index !== undefined && delivery?.kind === "zero") {
        return { ...delivered, sparsePointer: prodosImageByte(range.index, Math.floor(point.offset / 512)) };
      }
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
      detach = medium?.observeWrites((write, previous) => {
        bload.reset();
        const dos = dos33WriteBuffer(machine, write), prodos = prodosWriteBuffer(machine, write);
        const buffer = dos ?? prodos ?? ultima5WriteBuffer(machine, write);
        const driver = dos !== undefined ? "DOS" : prodos !== undefined ? "ProDOS" : buffer !== undefined ? "Ultima V" : undefined;
        const row = { number: ++sequence, write, buffer, driver };
        pending = { row, previous };
        writes.push(row);
        if (writes.length > 64) writes.shift();
      });
      return true;
    },
    verified(data: Dos33ObservedField): void { field = data; },
    observe(machine: Machine, record: Cpu6502StepRecord, physicalWrites?: readonly Apple2MemoryChange[]) {
      const read = rwts.observe(machine, record, physicalWrites), call = mli.observe(machine, record, read);
      const store = bload.observe(machine, record, rwts.request, read, physicalWrites);
      hit = call && delivered(machine, record, call);
      if (store) {
        const point = points.find(p => p.enabled && p.direction === "bload" && p.name === store.name && p.offset === store.offset);
        if (point) hit = { point, index: store.index, byte: store.byte, value: record.before.a, address: store.address,
          record, bload: store, pending: false };
      } else if (pending) {
        const { number, write, buffer, driver } = pending.row;
        if (driver === "ProDOS" && buffer !== undefined) {
          pending.row.prodos = mli.sectorWritten(machine, write, pending.previous, buffer);
        }
        hit = match(machine, record, "write", { ...write, number, buffer, driver });
      } else if (read) hit = match(machine, record, read.driver === "ProDOS" ? "sector" : "read", read);
      else if (field?.valid && field.bytes && field.sector !== undefined) {
        hit = match(machine, record, "field", { track: field.track, sector: field.sector, bytes: field.bytes });
      }
      pending = field = undefined;
      return hit;
    },
  };
}
export type Apple2DiskTrace = ReturnType<typeof createApple2DiskTrace>;
