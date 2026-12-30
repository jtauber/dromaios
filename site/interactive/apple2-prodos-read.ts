import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import type { createApple2Session } from "./apple2-session.js";
import type { DosRead } from "./dos33-reads.js";
import { prodosSector } from "./prodos-catalogue.js";
import { hex } from "./6502-disassembly.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];
type Copy = { source: number; address: number; length: number; sectorCount: number };
export type ProdosDelivery = { kind: "sector" | "cache"; source: number } | { kind: "zero" };

export function describeProdosDelivery(delivery: ProdosDelivery, address: number) {
  if (delivery.kind === "zero") return "Sparse zero-fill · no data sector";
  const via = delivery.source === address ? "direct to caller" : `via $${hex(delivery.source)}`;
  return `${delivery.kind === "cache" ? "Cache hit" : "Sector read"} · ${via}`;
}

/** Evidence scoped to one READ. The rolling Disk panel can be cleared or
 * wrap before RTI. Keep only the sector destinations and contiguous copies. */
export interface ProdosReadTrace {
  buffer: number;
  cached?: number;
  sectors: { index: number; buffer: number }[];
  copies: Copy[];
  load?: { source: number; value: number };
}

// 16-bit request length, with room for partial blocks and index reads.
const limit = 512;

export function observeProdosRead(trace: ProdosReadTrace, machine: Machine, record: Cpu6502StepRecord, read?: DosRead) {
  if (read?.driver === "ProDOS" && trace.sectors.length < limit) {
    trace.sectors.push({ index: read.track * 16 + read.sector, buffer: read.buffer });
  }
  // ProDOS 2.4.3 copies a partial block with LDA ($4C),Y / STA ($4E),Y.
  // Require both accesses, including stores that leave a byte unchanged.
  const { pc } = record.before, load = trace.load;
  if (load) delete trace.load;
  if (pc !== 0xf0df && pc !== 0xf0e1 || !machine.language.ramRead()) return;
  const [opcode, operand] = record.instruction.bytes, access = record.accesses.at(-1)!;
  if (pc === 0xf0df && opcode === 0xb1 && operand === 0x4c && access.kind === "read" &&
      access.address >= trace.buffer && access.address < trace.buffer + 512) {
    trace.load = { source: access.address, value: access.value };
  } else if (load && pc === 0xf0e1 && opcode === 0x91 && operand === 0x4e && access.kind === "write" &&
      access.address < 0xc000 && access.value === load.value) {
    const last = trace.copies.at(-1);
    const sectorCount = trace.sectors.length;
    if (last && last.sectorCount === sectorCount && last.source + last.length === load.source &&
        last.address + last.length === access.address) last.length++;
    else if (trace.copies.length < limit) trace.copies.push({ source: load.source, address: access.address, length: 1, sectorCount });
  }
}

/** A seek or OPEN can fill the buffer *before* READ. A cache hit needs
 * a verified resident block and an observed copy into this caller. */
export function prodosDelivery(trace: ProdosReadTrace, block: number, offset: number, address: number, length: number):
    ProdosDelivery | undefined {
  const within = offset % 512;
  const from = trace.buffer + within;
  const copied = trace.copies.find(copy => {
    const delta = address - copy.address;
    return delta >= 0 && delta + length <= copy.length && copy.source + delta === from;
  });
  const source = copied ? from : address;
  // Another block may have replaced this one in the same buffer by RTI.
  const sectors = copied ? trace.sectors.slice(0, copied.sectorCount) : trace.sectors;
  if (copied && trace.cached === block && !sectors.some(s =>
    s.buffer < trace.buffer + 512 && s.buffer + 256 > trace.buffer)) return { kind: "cache", source };
  for (let half = within >> 8; half <= (within + length - 1) >> 8; half++) {
    const index = prodosSector(block, half);
    const buffer = source - within + half * 256;
    if (sectors.filter(s => s.buffer === buffer).at(-1)?.index !== index) return;
  }
  return { kind: "sector", source };
}

export function validProdosRead(trace: ProdosReadTrace) {
  const valid = (value: number, max: number) => Number.isInteger(value) && value >= 0 && value <= max;
  return !!trace && valid(trace.buffer, 0xbc00) &&
    (trace.cached === undefined || valid(trace.cached, 279) && trace.cached >= 2) &&
    Array.isArray(trace.sectors) && trace.sectors.length <= limit && trace.sectors.every(s =>
      s && valid(s.index, 559) && valid(s.buffer, 0xdf00) && (s.buffer <= 0xbf00 || s.buffer >= 0xd000)) &&
    Array.isArray(trace.copies) && trace.copies.length <= limit && trace.copies.every(c =>
      c && valid(c.length, 512) && c.length > 0 && valid(c.address, 0xc000 - c.length) &&
      valid(c.source, trace.buffer + 512 - c.length) && c.source >= trace.buffer && valid(c.sectorCount, trace.sectors.length)) &&
    (trace.load === undefined || !!trace.load && valid(trace.load.source, trace.buffer + 511) &&
      trace.load.source >= trace.buffer && valid(trace.load.value, 255));
}
