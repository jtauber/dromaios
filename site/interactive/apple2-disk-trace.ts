import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import { dos33LogicalSectors, type Dos33SectorWrite } from "../../src/components/devices/dos33-disk.js";
import { disassemble6502, hex, type InstructionCatalogue } from "./6502-disassembly.js";
import type { createApple2Session } from "./apple2-session.js";
import type { Apple2MemoryChange } from "./apple2-inspection.js";
import { ultima5WriteBuffer } from "./apple2-disk-buffers.js";
import { apple2FileAt, describeFileStop, type Apple2FilePoint } from "./apple2-file-stops.js";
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
  if (address !== undefined) parts.push(`${driver ?? "DOS"} ${address >= 0xd000 ? "LC bank 1" : "RAM"} $${hex(address)}`);
  if (hit.pending) parts.push("T/S link pending in RAM");
  return parts.join(" · ");
}

/** Mount-scoped histories, browser-scoped stop preferences. Delivery is after the CPU instruction. */
export function createApple2DiskTrace() {
  const rwts = createDos33ReadTrace(), writes: Write[] = [];
  let medium: ReturnType<Machine["disk"]["inspectMedium"]> = null, detach: (() => void) | undefined;
  let points: readonly Apple2FilePoint[] = [], sequence = 0, pending: Write | undefined;
  let field: Dos33ObservedField | undefined, hit: Apple2FileHit | undefined;

  function clearWrites() { writes.length = 0; sequence = 0; }
  function interrupt(restored = false) {
    hit = pending = field = undefined;
    rwts.interrupt(restored);
  }
  function match(machine: Machine, record: Cpu6502StepRecord, direction: Apple2FilePoint["direction"], transfer: Transfer) {
    if (!medium || !points.length) return;
    const index = transfer.track * 16 + transfer.sector;
    for (const point of points) {
      if (!point.enabled || point.direction !== direction) continue;
      const byte = point.offset & 255, buffer = transfer.buffer;
      const file = apple2FileAt(medium.snapshot(), index, byte,
        direction === "write" && transfer.driver === "DOS" && buffer !== undefined ? { machine, buffer } : undefined);
      if (file?.name !== point.name || file.offset !== point.offset) continue;
      return { point, index, byte, record, number: transfer.number, value: transfer.bytes[byte]!,
        pending: !!file.pending, driver: transfer.driver, address: buffer === undefined ? undefined : buffer + byte };
    }
  }
  return {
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
        const dos = dos33WriteBuffer(machine, write), buffer = dos ?? ultima5WriteBuffer(machine, write);
        const driver = dos !== undefined ? "DOS" : buffer !== undefined ? "Ultima V" : undefined;
        pending = { number: ++sequence, write, buffer, driver };
        writes.push(pending);
        if (writes.length > 64) writes.shift();
      });
      return true;
    },
    verified(data: Dos33ObservedField): void { field = data; },
    observe(machine: Machine, record: Cpu6502StepRecord, changes?: readonly Apple2MemoryChange[]) {
      const read = rwts.observe(machine, record, changes);
      hit = undefined;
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
