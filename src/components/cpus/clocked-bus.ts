import type { ByteMemoryConnection } from "../memory/connection.ts";
import { executionBoundary } from "./execution-boundary.ts";
import type { InstructionStep } from "./execution-records.ts";
import type { MemoryAccess } from "./memory-access.ts";
import type { DeclinedVector, SampledExecution, VectorExecution } from "./vector-execution.ts";
import type { VectorSampler } from "./vector-polling.ts";

export type BusCycle = MemoryAccess | { readonly kind: "wait"; readonly address: number };

export interface ClockedByteConnection extends ByteMemoryConnection {
  /** Called before a read, including each retry. A write never consults RDY. */
  ready?(address: number): boolean;
  /** End of a board period, including holds and internal port transfers. */
  tick?(cycle: BusCycle): void;
  portInput?(): number;
  /** Publish the two register latches on attachment, reset and each register write. */
  portChanged?(direction: number, data: number): void;
  /** The external data bus is undriven on writes to the processor's own registers. */
  portWrite?(address: number): void;
}

export interface BusProfile {
  readonly direction: number;
  readonly data: number;
  readonly pins: number;
  readonly resetDirection: number;
  readonly resetData: number;
}

/** One successful transfer per core clock. A held read advances the board alone. */
export function clockedBus(board: ClockedByteConnection, state: { ddr: number; port: number }, profile: BusProfile) {
  const boundary = executionBoundary("Clocked CPU transitions must not be reentrant.");
  const drive = () => board.portChanged?.(state.ddr, state.port);
  drive();
  let cycles: BusCycle[], transfers: number[];
  function tick(cycle: BusCycle) {
    cycles.push(cycle);
    if (cycle.kind !== "wait") transfers.push(cycles.length);
    board.tick?.(cycle);
  }
  function read(address: number) {
    if (address === profile.direction) return state.ddr;
    if (address === profile.data) {
      const inputs = (board.portInput?.() ?? profile.pins) & profile.pins;
      return (state.port & state.ddr) | (inputs & ~state.ddr);
    }
    return board.read(address);
  }
  const memory: ByteMemoryConnection = {
    size: board.size,
    read(address) {
      while (board.ready && !board.ready(address)) tick({ kind: "wait", address });
      const value = read(address);
      tick({ kind: "read", address, value });
      return value;
    },
    write(address, value) {
      if (address === profile.direction || address === profile.data) {
        board.portWrite?.(address);
        if (address === profile.direction) state.ddr = value;
        else state.port = value;
        drive();
      } else board.write(address, value);
      tick({ kind: "write", address, value });
    },
  };
  function measure<T extends object>(run: () => T): T & {
    readonly cycles: readonly BusCycle[];
    readonly clocks: number;
    readonly waits: number;
  } {
    return boundary(() => {
      cycles = [];
      transfers = [];
      const record = run();
      if ("clocks" in record && record.clocks !== transfers.length) {
        throw new Error(`Expected ${record.clocks} bus transfers, observed ${transfers.length}.`);
      }
      return { ...record, cycles, clocks: cycles.length, waits: cycles.length - transfers.length };
    });
  }
  return {
    memory,
    reset() {
      state.ddr = profile.resetDirection;
      state.port = profile.resetData;
      drive();
    },
    connect<S, Source extends string, D extends DeclinedVector<Source>>(
      core: VectorExecution<S, Source, D, InstructionStep<S>> & SampledExecution<S, Source, InstructionStep<S>>,
    ) {
      return {
        get pendingInterrupt() { return core.pendingInterrupt; },
        reset: () => measure(core.reset),
        step: () => measure(core.step),
        stepTimed: () => measure(core.stepTimed),
        stepSampled(sample: VectorSampler<Source>) {
          if (typeof sample !== "function") throw new TypeError("Expected an interrupt sampler.");
          return measure(() => core.stepSampled(clock => {
            const period = transfers[clock - 1];
            if (period === undefined) throw new RangeError("Cannot sample a bus clock before it completes.");
            // A held following read stretches the poll up to the last wait.
            // A live vector decision can only see transfers already made.
            const next = transfers[clock];
            return sample(next === undefined ? period : next - 1);
          }));
        },
        interrupt: (source: Source) => measure(() => core.interrupt(source)),
        interruptTimed: (source: Source) => measure(() => core.interruptTimed(source)),
      };
    },
  };
}
