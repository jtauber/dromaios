import type { BusCycle, ClockedByteConnection } from "../../../components/cpus/clocked-bus.ts";
import { Cpu6510, type Cpu6510Snapshot } from "../../../components/cpus/generated/6510-cpu.ts";

/** A drive stop can fall between any two bus periods of a 6510 instruction. */
export interface Interrupted6510 {
  readonly before: Cpu6510Snapshot;
  readonly cycles: readonly BusCycle[];
  readonly irq: readonly boolean[];
  readonly consumedNmi: number | null;
}

export const driveBoundary = Symbol("1541 instruction boundary");

// Rebuild the CPU's local instruction state from the bus transfers it has
// already made. No clock, device read, store or port change reaches the
// live board until the first new period. A detached replay checks a save.
export function resume6510(saved: Interrupted6510, live?: Required<ClockedByteConnection>) {
  let index = 0;
  const next = () => saved.cycles[index];
  function board() {
    if (!live) throw driveBoundary;
    return live;
  }
  return new Cpu6510({
    size: 65536,
    ready(address) {
      const cycle = next();
      return cycle ? cycle.kind !== "wait" : board().ready(address);
    },
    read(address) {
      const cycle = next();
      if (!cycle) return board().read(address);
      if (cycle.kind !== "read") throw new Error("Missing 6510 read.");
      return cycle.value;
    },
    portInput() {
      const cycle = next();
      if (!cycle) return board().portInput();
      if (cycle.kind !== "read") throw new Error("Missing 6510 port read.");
      return cycle.value;
    },
    write(address, value) { if (!next()) board().write(address, value); },
    portWrite(address) { if (!next()) board().portWrite(address); },
    portChanged(direction, data) { if (!next()) board().portChanged(direction, data); },
    tick(cycle) {
      const expected = next();
      if (!expected) return board().tick(cycle);
      if (cycle.kind !== expected.kind || cycle.address !== expected.address ||
          cycle.kind !== "wait" && (expected.kind === "wait" || cycle.value !== expected.value)) {
        throw new Error("Inconsistent 6510 bus history.");
      }
      index++;
    },
  }, saved.before);
}

export function checkInterrupted(saved: Interrupted6510, clock: number, current: Cpu6510Snapshot) {
  const { cycles, irq, consumedNmi } = saved;
  // Even a bad line with all sprite slots occupied fits within two lines.
  if (!Array.isArray(cycles) || !cycles.length || cycles.length > Math.min(126, clock - 6) ||
      !Array.isArray(irq) || irq.length !== cycles.length || irq.some(level => typeof level !== "boolean") ||
      cycles.some(c => !c || c.kind !== "wait" && (!Number.isInteger(c.value) || c.value < 0 || c.value > 255))) {
    throw new Error("Invalid suspended 6510 instruction.");
  }
  const cpu = resume6510(saved);
  let consumed = false;
  try {
    cpu.stepSampled(period => {
      const nmi = period === consumedNmi;
      consumed ||= nmi;
      return { irq: irq[period - 1]!, nmi };
    });
  } catch (error) {
    if (error !== driveBoundary) throw error;
    if (consumed === (consumedNmi !== null) && JSON.stringify(cpu.snapshot()) === JSON.stringify(current)) return;
  }
  throw new Error("Inconsistent suspended 6510 instruction.");
}
