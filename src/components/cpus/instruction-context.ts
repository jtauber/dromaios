import type { ByteMemory } from "./memory-access.ts";

/** Byte operands fetched from the instruction stream, plus separate data-memory access. */
export interface ByteInstructionContext extends ByteMemory {
  readonly fetchByte: () => number;
}

/** Request recognition inhibition at successful retirement, without changing stored latches now. */
export interface InterruptDeferralContext<Scope extends "irq" | "intr" | "all" = "intr" | "all"> {
  readonly deferInterrupt: (scope: Scope) => void;
}

/** Adds a 16-bit operand fetch in the CPU's byte order. */
export interface WordInstructionContext extends ByteInstructionContext {
  readonly fetchWord: () => number;
}

/** Record a RETI request now; notify the device only after successful retirement. */
export interface RetiNotificationContext {
  readonly notifyReti: () => void;
}

/** Report completed software delivery; the definition has already performed all vector and frame effects. */
export interface InterruptReportContext {
  readonly reportInterrupt: (vector: number) => void;
}

/** Request another element at the original segmented instruction address. */
export interface RepeatContext {
  readonly repeatInstruction: () => void;
}

/** Declare a base cost or add a path's cost; ordinary execution needs no timing consumer. */
export interface InstructionTimingContext {
  readonly reportClocks?: (clocks: number | undefined, additional?: boolean) => void;
}

/** A software interrupt can consult the edge latch while selecting its vector. */
export interface VectorSamplingContext {
  readonly sampleEdge?: () => boolean;
}
