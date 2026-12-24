import type { ByteMemoryConnection } from "../memory/connection.js";
import { readWordBE, readWordLE } from "./binary.ts";
import { executionBoundary } from "./execution-boundary.ts";
import type { ByteStep } from "./byte-execution.ts";
import type { StateTransition } from "./execution-records.ts";
import { InstructionClocks, InstructionTimingUnavailable } from "./instruction-timing.ts";
import type { InstructionTimingContext, InterruptDeferralContext, RetiNotificationContext, WordInstructionContext } from "./instruction-context.ts";
import { recordMemory } from "./memory-access.ts";
import type { MemoryAccess } from "./memory-access.ts";
import { recordPorts } from "./port-access.ts";
import type { BytePorts, PortAccess } from "./port-access.ts";

type InstructionContext = WordInstructionContext & InstructionTimingContext & BytePorts & InterruptDeferralContext<"irq"> & RetiNotificationContext;
type MemoryObserver = (access: MemoryAccess) => void;
type OpcodeHandler = (context: InstructionContext) => void;

/** Resolve the bus during IN, before the handler uses or stores the byte. */
type InputSample<Snapshot> = (port: number, value: number, before: Snapshot, bytes: readonly number[]) => number;

/** A decoder reads the entire encoding before the runtime commits its counter and fetch effects. */
export interface DecodedExecutionPolicy {
  readonly memoryBits: number;
  readonly counter: { pc: number };
  readonly stopped: () => boolean;
  readonly reset: () => void;
  readonly retire: (deferred: boolean) => void;
  readonly opcodeFetched: (count: number) => void;
  readonly holdOpcode?: () => boolean;
  readonly pendingIrq?: { readonly before: () => void; readonly after: () => void };
  readonly notifyReti?: () => void;
  readonly haltClocks?: number;
  readonly word: "little" | "big";
  readonly decode: (opcode: number, nextByte: (opcodeFetch?: boolean) => number) => {
    readonly handler: OpcodeHandler | undefined;
    readonly opcodeFetches: number;
  };
}

/** Full-encoding validation, live-counter operand reads, and retirement only after a completed body. */
export function decodedExecution<Snapshot>(cpu: string, ram: ByteMemoryConnection, ports: BytePorts | undefined,
  snapshot: () => Snapshot, policy: DecodedExecutionPolicy) {
  const atBoundary = executionBoundary(`${cpu} step, reset, and interrupt calls must not be reentrant.`);
  const addressMask = 2 ** policy.memoryBits - 1;
  const readWord = policy.word === "little" ? readWordLE : readWordBE;
  const execute = (handler: OpcodeHandler, context: WordInstructionContext & BytePorts & InstructionTimingContext): void => {
    let deferred = false, reti = false;
    handler({ ...context, deferInterrupt: () => { deferred = true; }, notifyReti: () => { reti = true; } });
    policy.retire(deferred);
    // Device notification observes the completed return and cannot undo its retirement.
    if (reti) policy.notifyReti?.();
  };
  const runStep = (timing?: InstructionClocks, sample?: InputSample<Snapshot>, irqPending = false, onAccess?: MemoryObserver): ByteStep<Snapshot> => {
    if (typeof irqPending !== "boolean") throw new TypeError("Pending IRQ must be Boolean.");
    const before = snapshot();
    const pending = irqPending ? policy.pendingIrq : undefined;
    pending?.before();
    if (policy.stopped()) {
      if (timing) {
        timing.clocks = policy.haltClocks!;
        policy.opcodeFetched(1);
      }
      return { before, after: snapshot(), instruction: null, accesses: [], outcome: "halted" };
    }
    const accesses: (MemoryAccess | PortAccess)[] = [];
    const record = (access: MemoryAccess | PortAccess): void => { accesses.push(access); };
    const { readByte, writeByte } = recordMemory(ram, onAccess ? access => {
      record(access);
      onAccess(access);
    } : record);
    const address = policy.counter.pc, bytes = [readByte(address)];
    const { readPort, writePort } = recordPorts(ports, record,
      sample && ((port, value) => sample(port, value, before, bytes)));
    // A held first fetch affects the next encoding byte as well as the operand cursor.
    const origin = policy.holdOpcode?.() ? address - 1 : address;
    const nextEncodingByte = (): number => {
      const byte = readByte((origin + bytes.length) & addressMask);
      bytes.push(byte);
      return byte;
    };
    const { handler, opcodeFetches } = policy.decode(bytes[0]!, nextEncodingByte);
    if (timing && !handler) throw new InstructionTimingUnavailable(cpu, address, bytes);
    if (handler) {
      policy.counter.pc = (origin + bytes.length) & addressMask;
      policy.opcodeFetched(opcodeFetches);
      const fetchByte = (): number => {
        const byte = readByte(policy.counter.pc);
        policy.counter.pc = (policy.counter.pc + 1) & addressMask;
        bytes.push(byte);
        return byte;
      };
      execute(handler, { fetchByte, fetchWord: () => readWord(fetchByte), readByte, writeByte, readPort, writePort,
        reportClocks: timing?.report });
      pending?.after();
    }
    const transition = { before, after: snapshot(), instruction: { address, bytes }, accesses };
    return handler
      ? { ...transition, outcome: policy.stopped() ? "halted" : "executed" }
      : { ...transition, outcome: "unsupported", reason: "opcode" };
  };
  const timed = (sample?: InputSample<Snapshot>, irqPending = false, onAccess?: MemoryObserver) => atBoundary(() => {
    if (!policy.haltClocks) throw new Error(`${cpu} has no instruction timing contract.`);
    const timing = new InstructionClocks(), record = runStep(timing, sample, irqPending, onAccess);
    return { ...record, clocks: timing.clocks } as const;
  });
  return {
    // External interrupt entry shares the guard, decoder, fetch effects, and retirement.
    atBoundary, decode: policy.decode, opcodeFetched: policy.opcodeFetched, execute,
    reset: (): StateTransition<Snapshot> => atBoundary(() => {
      const before = snapshot();
      policy.reset();
      return { before, after: snapshot(), accesses: [] };
    }),
    step: (irqPending = false) => atBoundary(() => runStep(undefined, undefined, irqPending)),
    stepTimed: (sample?: InputSample<Snapshot>) => timed(sample),
    stepTimedWithIrq: (irqPending = false, onAccess?: MemoryObserver) => timed(undefined, irqPending, onAccess),
  };
}
