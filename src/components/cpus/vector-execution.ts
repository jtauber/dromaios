import type { ByteMemoryConnection } from "../memory/connection.ts";
import { readWordBE, readWordLE } from "./binary.ts";
import { executeByteInstruction } from "./execute-byte-instruction.ts";
import { executionBoundary } from "./execution-boundary.ts";
import type { InstructionStep, StateTransition, WaitingStep } from "./execution-records.ts";
import type { InstructionTimingContext, VectorSamplingContext, WordInstructionContext } from "./instruction-context.ts";
import { InstructionClocks, InstructionTimingUnavailable, interruptClocks } from "./instruction-timing.ts";
import { recordMemory } from "./memory-access.ts";
import type { ByteMemory } from "./memory-access.ts";
import { vectorPolling } from "./vector-polling.ts";
import type { VectorPolling, VectorSampler } from "./vector-polling.ts";

/** A declined entry can leave execution stopped or resume it without taking the interrupt. */
export interface DeclinedVector<Source extends string> {
  readonly source: Source;
  readonly outcome: "ignored" | "resumed";
  readonly reason: string;
}

/** Named entries preserve the chapter's source, outcome, and reason discriminants. */
export type VectorInterrupt<Snapshot, Source extends string, Declined extends DeclinedVector<Source>> = StateTransition<Snapshot> & {
  readonly instruction: null;
} & ({ readonly source: Source; readonly outcome: "accepted" }
  | Declined);

interface VectorExecutionPolicy<Source extends string, Declined extends DeclinedVector<Source>> {
  readonly counter: { pc: number };
  readonly word: "little" | "big";
  readonly opcodeAdvance: "dispatch" | "read";
  readonly waiting?: () => boolean;
  readonly reset: (memory: ByteMemory) => void;
  readonly handlers: Readonly<Partial<Record<number, (context: WordInstructionContext & InstructionTimingContext & VectorSamplingContext) => void>>>;
  readonly timing?: Readonly<Record<Source, number | (() => number)>>;
  readonly polling?: VectorPolling<Source>;
  readonly prepare?: (memory: ByteMemory) => void;
  readonly entries: Readonly<Record<Source, (memory: ByteMemory) => void>>;
  readonly decline?: (source: Source) => Declined | undefined;
}

export interface VectorExecution<Snapshot, Source extends string, Declined extends DeclinedVector<Source>, Step> {
  reset(): StateTransition<Snapshot>;
  step(): Step;
  stepTimed(): Step & { readonly clocks: number };
  interrupt(source: Source): VectorInterrupt<Snapshot, Source, Declined>;
  interruptTimed(source: Source): VectorInterrupt<Snapshot, Source, Declined> & { readonly clocks: number };
}

type Accepted<Snapshot, Source extends string> = VectorInterrupt<Snapshot, Source, never>;
export interface SampledExecution<Snapshot, Source extends string, Step> {
  readonly pendingInterrupt: Source | undefined;
  stepSampled(sample: VectorSampler<Source>): (Step | Accepted<Snapshot, Source>) & { readonly clocks: number };
}

/** A sampled step executes one instruction or takes the interrupt selected by the previous one. */
export function vectorExecution<Snapshot, Source extends string, Declined extends DeclinedVector<Source> = never>(cpu: string, ram: ByteMemoryConnection,
  snapshot: () => Snapshot, policy: VectorExecutionPolicy<Source, Declined> & { readonly waiting?: never; readonly polling: VectorPolling<Source> },
  pending?: Source): VectorExecution<Snapshot, Source, Declined, InstructionStep<Snapshot>> &
    SampledExecution<Snapshot, Source, InstructionStep<Snapshot>>;
/** A waiting policy adds waiting records; models without one always attempt an opcode. */
export function vectorExecution<Snapshot, Source extends string, Declined extends DeclinedVector<Source> = never>(cpu: string, ram: ByteMemoryConnection,
  snapshot: () => Snapshot, policy: VectorExecutionPolicy<Source, Declined> & { readonly waiting: () => boolean }):
  VectorExecution<Snapshot, Source, Declined, InstructionStep<Snapshot> | WaitingStep<Snapshot>>;
export function vectorExecution<Snapshot, Source extends string, Declined extends DeclinedVector<Source> = never>(cpu: string, ram: ByteMemoryConnection,
  snapshot: () => Snapshot, policy: VectorExecutionPolicy<Source, Declined> & { readonly waiting?: never }):
  VectorExecution<Snapshot, Source, Declined, InstructionStep<Snapshot>>;
/** Shared byte dispatch with memory-only reset and explicit, named external entry. */
export function vectorExecution<Snapshot, Source extends string, Declined extends DeclinedVector<Source> = never>(cpu: string, ram: ByteMemoryConnection,
  snapshot: () => Snapshot, policy: VectorExecutionPolicy<Source, Declined>, pending?: Source):
  VectorExecution<Snapshot, Source, Declined, InstructionStep<Snapshot> | WaitingStep<Snapshot>> &
  Partial<SampledExecution<Snapshot, Source, InstructionStep<Snapshot> | WaitingStep<Snapshot>>> {
  const atBoundary = executionBoundary(`${cpu} step, reset, and interrupt calls must not be reentrant.`);
  const readWord = policy.word === "little" ? readWordLE : readWordBE;
  const polling = policy.polling && vectorPolling(policy.polling, pending);
  const requireIdle = () => {
    if (polling?.pending !== undefined) throw new Error(`${cpu} has a pending interrupt. Use stepSampled or reset.`);
  };
  const runStep = (timing?: InstructionClocks, sample?: VectorSampler<Source>): InstructionStep<Snapshot> | WaitingStep<Snapshot> => {
    requireIdle();
    const before = snapshot();
    const masked = sample && policy.polling?.masked();
    if (policy.waiting?.()) return { before, after: snapshot(), instruction: null, accesses: [], outcome: "waiting" };
    const initialPc = policy.counter.pc;
    const { instruction, accesses, executed } = executeByteInstruction(policy.counter, ram, opcode => {
      const handler = policy.handlers[opcode];
      if (!timing) return handler;
      if (!handler) {
        policy.counter.pc = initialPc;
        throw new InstructionTimingUnavailable(cpu, initialPc, [opcode]);
      }
      if (sample && polling && policy.polling?.rules[opcode] === "vector only") {
        return context => handler({ ...context, reportClocks: timing.report, sampleEdge: () => polling.redirect(sample) });
      }
      return context => handler({ ...context, reportClocks: timing.report });
    }, readWord,
      undefined, { opcodeAdvance: policy.opcodeAdvance });
    if (timing && !executed) throw new InstructionTimingUnavailable(cpu, initialPc, instruction.bytes);
    if (sample && timing && masked !== undefined) polling?.poll(instruction.bytes[0]!, timing.clocks, masked, sample);
    const transition = { before, after: snapshot(), instruction, accesses };
    return executed ? { ...transition, outcome: policy.waiting?.() ? "waiting" : "executed" }
      : { ...transition, outcome: "unsupported", reason: "opcode" };
  };
  const enter = (source: Source, before: Snapshot, timing?: { clocks: number }, sample?: VectorSampler<Source>): Accepted<Snapshot, Source> => {
    const memory = recordMemory(ram);
    // A stalled entry can encounter a new edge while stacking the return address.
    policy.prepare?.(memory);
    if (sample && polling) source = polling.select(sample) ?? source;
    if (timing) timing.clocks = interruptClocks(requireTiming()[source]);
    polling?.clear();
    policy.entries[source](memory);
    return { before, after: snapshot(), instruction: null, accesses: memory.accesses, source, outcome: "accepted" };
  };
  const runInterrupt = (source: Source, timing?: { clocks: number }): VectorInterrupt<Snapshot, Source, Declined> => {
    requireIdle();
    if (typeof source !== "string" || !Object.hasOwn(policy.entries, source)) {
      throw new RangeError(`${cpu} interrupt source must be ${Object.keys(policy.entries).join(" or ")}.`);
    }
    const before = snapshot();
    const declined = policy.decline?.(source);
    if (declined) return { before, after: snapshot(), instruction: null, accesses: [], ...declined };
    return enter(source, before, timing);
  };
  const requireTiming = () => {
    if (!policy.timing) throw new Error(`${cpu} has no instruction timing contract.`);
    return policy.timing;
  };
  return {
    get pendingInterrupt() { return polling?.pending; },
    reset: (): StateTransition<Snapshot> => atBoundary(() => {
      const before = snapshot(), memory = recordMemory(ram);
      polling?.clear();
      policy.reset(memory);
      return { before, after: snapshot(), accesses: memory.accesses };
    }),
    step: () => atBoundary(() => runStep()),
    stepTimed: () => atBoundary(() => {
      requireTiming();
      const timing = new InstructionClocks(), record = runStep(timing);
      return { ...record, clocks: timing.clocks };
    }),
    stepSampled: (sample: VectorSampler<Source>) => atBoundary(() => {
      if (typeof sample !== "function") throw new TypeError("Expected an interrupt sampler.");
      const source = polling?.pending;
      const timing = new InstructionClocks();
      const record = source === undefined ? runStep(timing, sample) : enter(source, snapshot(), timing, sample);
      return { ...record, clocks: timing.clocks };
    }),
    interrupt: (source: Source) => atBoundary(() => runInterrupt(source)),
    interruptTimed: (source: Source) => atBoundary(() => {
      requireTiming();
      const timing = { clocks: 0 }, record = runInterrupt(source, timing);
      return { ...record, clocks: timing.clocks };
    }),
  };
}
