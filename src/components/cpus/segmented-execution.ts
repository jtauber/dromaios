import type { ByteMemoryConnection } from "../memory/connection.ts";
import { checkUnsigned } from "../validation.ts";
import { executionBoundary } from "./execution-boundary.ts";
import type { HaltedStep, InstructionStep, StateTransition, WaitingStep } from "./execution-records.ts";
import type { InterruptDeferralContext, InterruptReportContext, InstructionTimingContext, RepeatContext, ByteInstructionContext } from "./instruction-context.ts";
import { recordMemory } from "./memory-access.ts";
import type { ByteMemory, MemoryAccess } from "./memory-access.ts";
import { recordPorts } from "./port-access.ts";
import type { BytePorts, PortAccess } from "./port-access.ts";

import { InstructionTimingUnavailable } from "./instruction-timing.ts";

type BoundaryContext = ByteInstructionContext & RepeatContext & BytePorts & InterruptDeferralContext & InterruptReportContext & InstructionTimingContext;
interface Delivery { readonly source: string; readonly vector: number }
export interface PrefixInputs {
  readonly overridden: number;
  readonly segmentOverride: number;
  readonly repeatMode: number;
  readonly continuing: boolean;
}

/** Only an unfinished repetition carries a timing continuation between boundaries. */
export interface SegmentedRepeat {
  readonly segment: number;
  readonly offset: number;
  readonly bytes: readonly number[];
}
export interface SegmentedResume {
  readonly repeat?: SegmentedRepeat;
}
export type SegmentPrefix = { readonly kind: "segment"; readonly read: () => number }
  | { readonly kind: "repeat"; readonly value: number } | { readonly kind: "ignore" };

export type SegmentedStep<S, A, F extends string, P extends Delivery> = (
  (InstructionStep<S, A> | HaltedStep<S, A> | WaitingStep<S, A>) & {
    readonly interrupt?: { readonly source: P["source"] | "software" | F; readonly vector: number };
  }
) | (StateTransition<S> & { readonly instruction: null; readonly outcome: "executed"; readonly interrupt: P })
  | (StateTransition<S, A> & { readonly instruction: null; readonly outcome: "executed"; readonly continuation: "wait"; readonly interrupt?: never });

/** Chapter-selected state operations; the runtime owns access recording and attempt-local captures. */
export interface SegmentedExecutionPolicy<Device, Fault extends string, Pending extends Delivery> {
  readonly timing?: { readonly prefix: number; readonly pending: number };
  readonly memoryBits: number;
  readonly segment: () => number;
  readonly baseShift: number;
  readonly counter: { pc: number };
  readonly recordAddress: () => number;
  readonly fetched: () => void;
  readonly prefixLimit: number;
  readonly prefixes: Readonly<Partial<Record<number, SegmentPrefix>>>;
  readonly handlers: Readonly<Partial<Record<number, {
    readonly timed?: boolean;
    readonly repeated: boolean;
    readonly execute: (inputs: PrefixInputs, context: BoundaryContext & Device) => "opcode" | "unsupported" | Fault | void;
  }>>>;
  readonly stopped: () => boolean;
  readonly waiting: () => boolean;
  readonly resume: (context: BoundaryContext & Device) => void;
  readonly reset: () => void;
  readonly sample: () => readonly boolean[];
  readonly retire: (intr: boolean, all: boolean, samples: readonly boolean[]) => void;
  readonly pending: {
    readonly delivery: Pending;
    readonly owed: () => boolean;
    readonly inhibited: () => boolean;
    readonly enter: (memory: ByteMemory) => void;
  };
  readonly faults: Readonly<Record<Fault, { readonly vector: number; readonly enter: (memory: ByteMemory) => void }>>;
}

/** Validate the saved encoding without reading the bus. Live bytes are checked at the next fetch. */
function restoreRepeat(saved: SegmentedRepeat, limit: number, prefixes: Readonly<Partial<Record<number, SegmentPrefix>>>,
  handlers: Readonly<Partial<Record<number, { readonly repeated: boolean }>>>): SegmentedRepeat {
  if (!saved || typeof saved !== "object") throw new TypeError("Expected a segmented repetition.");
  const { segment, offset, bytes } = saved;
  checkUnsigned("Repeat segment", segment, 0xffff);
  checkUnsigned("Repeat offset", offset, 0xffff);
  if (!Array.isArray(bytes) || bytes.length < 2 || bytes.length > limit) throw new RangeError("Invalid repeat instruction length.");
  const encoding = [...bytes];
  for (const byte of encoding) checkUnsigned("Repeat instruction byte", byte, 0xff);
  let repeated = false;
  for (const byte of encoding.slice(0, -1)) {
    const prefix = prefixes[byte];
    if (!prefix) throw new RangeError("Invalid repeat prefix.");
    if (prefix.kind === "repeat") repeated = true;
  }
  if (!repeated || !handlers[encoding.at(-1)!]?.repeated) throw new RangeError("Expected a prefixed string instruction.");
  return { segment, offset, bytes: encoding };
}

/** Read-committed segmented fetching, replaceable prefixes, and one resumable body per boundary. */
export function segmentedExecution<S, Device, External, Fault extends string, Pending extends Delivery>(
  cpu: string, ram: ByteMemoryConnection, ports: () => BytePorts | undefined, snapshot: () => S,
  devices: (record: (access: External) => void) => Device, policy: SegmentedExecutionPolicy<Device, Fault, Pending>,
  initialRepeat?: SegmentedRepeat,
) {
  type Access = MemoryAccess | PortAccess | External;
  const atBoundary = executionBoundary(`${cpu} step, reset, and interrupt calls must not be reentrant.`);
  const addressMask = 2 ** policy.memoryBits - 1;
  type Step = SegmentedStep<S, Access, Fault, Pending>;
  let repeat = initialRepeat === undefined ? undefined
    : restoreRepeat(initialRepeat, policy.prefixLimit, policy.prefixes, policy.handlers);
  const endRepeat = () => { repeat = undefined; };
  const runStep = (timing?: { clocks: number }): Step => {
    const before = snapshot(), pending = policy.pending;
    if (pending.owed() && !pending.inhibited()) {
      if (timing) timing.clocks = policy.timing!.pending;
      endRepeat();
      const memory = recordMemory(ram); pending.enter(memory);
      return { before, after: snapshot(), instruction: null, accesses: memory.accesses,
        outcome: "executed", interrupt: { ...pending.delivery } };
    }
    if (policy.stopped()) return { before, after: snapshot(), instruction: null, accesses: [], outcome: "halted" };
    const startIP = policy.counter.pc, address = policy.recordAddress(), resuming = policy.waiting(), samples = policy.sample();
    const accesses: Access[] = [], bytes: number[] = [];
    const unavailable = (): never => {
      policy.counter.pc = startIP;
      throw new InstructionTimingUnavailable(cpu, address, bytes);
    };
    if (timing && resuming) unavailable();
    let prefixClocks = 0;
    let again = false;
    const record = (access: Access): void => { accesses.push(access); };
    const memory = recordMemory(ram, record);
    const fetchByte = (): number => {
      const byte = memory.readByte(((policy.segment() * 2 ** policy.baseShift) + policy.counter.pc) & addressMask);
      policy.fetched(); bytes.push(byte); return byte;
    };
    let intr = false, all = false;
    let interrupt: { readonly source: "software" | Fault; readonly vector: number } | undefined;
    const context = {
      readByte: memory.readByte, writeByte: memory.writeByte,
      ...recordPorts(ports(), record), ...devices(record),
      fetchByte,
      ...(timing ? { reportClocks: (clocks: number | undefined, additional = false): void => {
        if (clocks === undefined) return unavailable();
        if (!Number.isInteger(clocks) || clocks < (additional ? 0 : 1) || clocks > 65535) throw new RangeError("Instruction clocks must be a positive 16-bit integer; additions may be zero.");
        if (additional && timing.clocks === 0) throw new Error("Additional clocks require an initial instruction cost.");
        timing.clocks = (additional ? timing.clocks : prefixClocks) + clocks;
      } } : {}),
      repeatInstruction: () => { again = true; policy.counter.pc = startIP; },
      deferInterrupt: (scope: "intr" | "all"): void => { if (scope === "all") all = true; else intr = true; },
      reportInterrupt: (vector: number): void => { interrupt = { source: "software", vector }; },
    };
    let reason: "opcode" | "unsupported" | Fault | void = undefined;
    if (resuming) policy.resume(context);
    else {
      let overridden = 0, segmentOverride = 0, repeatMode = 0;
      reason = "unsupported";
      while (bytes.length < policy.prefixLimit) {
        const opcode = fetchByte(), prefix = policy.prefixes[opcode];
        if (prefix) {
          if (timing) prefixClocks += policy.timing!.prefix;
          if (prefix.kind === "segment") { overridden = 1; segmentOverride = prefix.read(); }
          if (prefix.kind === "repeat") repeatMode = prefix.value;
          continue;
        }
        const handler = policy.handlers[opcode];
        if (timing && (!handler?.timed || (repeatMode !== 0 && !handler.repeated))) unavailable();
        if (handler && (repeatMode === 0 || handler.repeated)) {
          // Refetch even on a continuation. A RAM edit can select an entirely new instruction.
          const continuing = repeatMode !== 0 && repeat !== undefined && repeat.segment === policy.segment()
            && repeat.offset === startIP && repeat.bytes.length === bytes.length
            && repeat.bytes.every((byte, i) => byte === bytes[i]);
          if (continuing) prefixClocks = 0;
          reason = handler.execute({ overridden, segmentOverride, repeatMode, continuing }, context);
        }
        break;
      }
    }
    const rejected = reason === "opcode" || reason === "unsupported";
    if (timing && (rejected || timing.clocks === 0)) unavailable();
    if (reason !== undefined && reason !== "unsupported" && reason !== "opcode") {
      const fault = policy.faults[reason]; fault.enter(memory);
      interrupt = { source: reason, vector: fault.vector };
    }
    if (rejected) policy.counter.pc = startIP;
    else {
      repeat = again ? { segment: policy.segment(), offset: startIP, bytes: [...bytes] } : undefined;
      policy.retire(intr, all, samples);
    }
    const transition = { before, after: snapshot(), accesses };
    const waiting = policy.waiting() && !pending.owed();
    if (resuming) return waiting
      ? { ...transition, instruction: null, outcome: "waiting" }
      : { ...transition, instruction: null, outcome: "executed", continuation: "wait" };
    const recordWithInstruction = { ...transition, instruction: { address, bytes } };
    if (rejected) return { ...recordWithInstruction, outcome: "unsupported", reason: "opcode" };
    if (interrupt) return { ...recordWithInstruction, outcome: "executed", interrupt };
    if (waiting) return { ...recordWithInstruction, outcome: "waiting" };
    return { ...recordWithInstruction, outcome: policy.stopped() && !pending.owed() ? "halted" : "executed" };
  };
  return {
    atBoundary, endRepeat,
    get repeat(): SegmentedRepeat | undefined {
      return repeat && { ...repeat, bytes: [...repeat.bytes] };
    },
    reset: (): StateTransition<S> => atBoundary(() => {
      const before = snapshot(); endRepeat(); policy.reset();
      return { before, after: snapshot(), accesses: [] };
    }),
    step: (): Step => atBoundary(() => runStep()),
    stepTimed: (): Step & { readonly clocks: number } => atBoundary(() => {
      if (!policy.timing) throw new Error(`${cpu} has no instruction timing contract.`);
      const timing = { clocks: 0 }, record = runStep(timing);
      return { ...record, clocks: timing.clocks };
    }),
  };
}
