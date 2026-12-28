import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import { dos33LogicalSectors, type Dos33SectorWrite } from "../../src/components/devices/dos33-disk.js";
import { disassemble6502, hex, type InstructionCatalogue } from "./6502-disassembly.js";
import type { createApple2Session } from "./apple2-session.js";
import type { Apple2MemoryChange } from "./apple2-inspection.js";
import { createApple2Mli, mliFields, type MliCall } from "./apple2-mli.js";
import { prodosFileLocation, prodosPosition } from "./prodos-catalogue.js";
import { prodosWriteBuffer, ultima5WriteBuffer } from "./apple2-disk-buffers.js";
import { apple2Directory, apple2FileAt, describeFileStop, type Apple2FilePoint } from "./apple2-file-stops.js";
import { sectorLabel } from "./dos33-catalogue.js";
import { createDos33ReadTrace, dos33WriteBuffer } from "./dos33-reads.js";
import type { Dos33ObservedField } from "./dos33-stream.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];
type Write = { number: number; write: Dos33SectorWrite; buffer?: number; driver?: string };
type Transfer = Dos33SectorWrite & { number?: number; buffer?: number; driver?: string };
export interface Apple2FileHit {
  readonly point: Apple2FilePoint;
  readonly index: number;
  readonly byte: number;
  readonly value: number;
  readonly address?: number;
  readonly pending: boolean;
  readonly number?: number;
  readonly record: Cpu6502StepRecord;
  readonly driver?: string;
}

export function describeFileHit(hit: Apple2FileHit, instructions: InstructionCatalogue) {
  const { point, index, byte, value, address, record, driver } = hit;
  const pc = record.before.pc;
  const parts = [`${describeFileStop(point)} = $${hex(value, 2)}`,
    `$${hex(pc)} ${disassemble6502(pc, record.instruction.bytes, instructions)} → $${hex(record.after.pc)}`,
    `${sectorLabel(index)} P${dos33LogicalSectors.indexOf(index & 15)} +$${hex(byte, 2)}`,
    `image $${hex(index * 256 + byte, 5)}`];
  if (driver === "ProDOS") {
    const { block, offset } = prodosPosition(index, byte);
    parts[3] = `block ${block} · .po $${hex(block * 512 + offset, 5)} · DOS order $${hex(index * 256 + byte, 5)}`;
  }
  if (address !== undefined) parts.push(`${driver ?? "DOS"} ${address >= 0xd000 ? "LC bank 1" : "RAM"} $${hex(address)}`);
  if (hit.pending) parts.push(driver === "ProDOS" ? "Directory EOF pending" : "T/S link pending in RAM");
  return parts.join(" · ");
}

/** Mount-scoped histories, browser-scoped stop preferences. Delivery is after the CPU instruction. */
export function createApple2DiskTrace() {
  const mli = createApple2Mli();
  const rwts = createDos33ReadTrace(), writes: Write[] = [];
  let medium: ReturnType<Machine["disk"]["inspectMedium"]> = null, detach: (() => void) | undefined;
  let points: readonly Apple2FilePoint[] = [], sequence = 0, pending: Write | undefined;
  let field: Dos33ObservedField | undefined, hit: Apple2FileHit | undefined;

  function clearWrites() { writes.length = 0; sequence = 0; }
  function interrupt(restored = false) {
    hit = pending = field = undefined;
    rwts.interrupt(restored); mli.reset();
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
    const { actual, buffer } = mliFields(call);
    if (!actual || buffer === undefined) return;
    for (const point of points) {
      if (!point.enabled || point.direction !== "read" || point.name !== call.path) continue;
      const delta = point.offset - call.mark;
      if (delta < 0 || delta >= actual || buffer + delta >= 0xc000) continue;
      const image = medium.snapshot(), file = apple2Directory(image).volume?.files.find(item => item.path === point.name);
      const location = file && prodosFileLocation(file, point.offset);
      if (!location || apple2FileAt(image, location.sector, location.byte)?.name !== point.name) continue;
      const address = buffer + delta;
      return { point, index: location.sector, byte: location.byte, value: machine.ram.read(address),
        record, pending: false, driver: "ProDOS", address };
    }
  }
  return {
    mli,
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
    observe(machine: Machine, record: Cpu6502StepRecord, changes?: readonly Apple2MemoryChange[]) {
      const read = rwts.observe(machine, record, changes), call = mli.observe(machine, record);
      hit = call && delivered(machine, record, call);
      if (pending) {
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
