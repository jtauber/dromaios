import { generateWordExecution } from "./word-execution.ts";
import type { WordExecution, WordInstructionModule } from "./word-execution.ts";
import { generateSegmentedExecution } from "./segmented-execution.ts";
import type { SegmentedExecution } from "./segmented-execution.ts";
import type { Choice, Flag, InstructionDefinition, Latch, Statement, ValueSource } from "../model.ts";
import { checkStateEffects, usesMemory } from "./statements.ts";
import { chapterVectorEntries, generateVectorExecution } from "./vector-execution.ts";
import { chapterInterruptEntries } from "./interrupt-entries.ts";
import type { InterruptEntry } from "./interrupt-entries.ts";
import { generateDecodedExecution } from "./decoded-execution.ts";
import { chapterOfferTiming } from "./instruction-timing.ts";
import type { OfferTiming } from "./instruction-timing.ts";
import type { BusProfile } from "../../clocked-bus.ts";
import type { VectorEntry } from "./vector-execution.ts";
import { chapterPolling } from "./vector-polling.ts";
import type { ChapterPolling } from "./vector-polling.ts";
import type { OpcodeEntry } from "../../opcodes.ts";
import { chapterBody } from "./document.ts";
import type { ChapterTokens } from "./document.ts";

/** A flat byte bus with explicit fetch and retirement policies. */
export interface ExecutionBase {
  readonly mode: "byte";
  readonly memoryBits: number;
  readonly counter: string;
  readonly writeCounter: string;
  readonly word: "little" | "big";
  readonly opcodeAdvance: "dispatch" | "read" | "decode";
  readonly reset: string;
  readonly resetMemory: boolean;
  readonly retire?: string;
  readonly retireDeferral?: string;
}
export interface SuppliedExecution extends ExecutionBase {
  readonly interrupt: "supplied";
  readonly opcodeAdvance: "dispatch" | "read";
  readonly stopped: string;
  readonly acceptInterrupt: string;
  readonly interruptEnable?: string;
  readonly interruptDefer?: string;
  readonly callbackValidation: "offer" | "read";
  readonly interruptCounter: "preserve" | "advance";
}

export interface VectorExecution extends ExecutionBase {
  readonly interrupt: "vectors";
  readonly opcodeAdvance: "dispatch" | "read";
  readonly waiting?: { readonly field: string; readonly unless?: string };
  readonly entries: readonly VectorEntry[];
  readonly timing?: OfferTiming;
  readonly polling?: ChapterPolling;
  readonly prepare?: string;
  readonly bus?: BusProfile;
}
interface DecodedBase extends ExecutionBase {
  readonly opcodeAdvance: "decode";
  readonly stopped: string;
  readonly opcodeFetched: string;
  readonly holdOpcode?: string;
  readonly pendingIrq?: { readonly before: string; readonly after: string };
  readonly notifyReti?: true;
}
export type DecodedExecution = DecodedBase & ({ readonly interrupt: "external" } | {
  readonly interrupt: "entries";
  readonly entries: readonly InterruptEntry[];
  readonly timing?: { readonly halt: number; readonly offers: OfferTiming };
});
export type ChapterExecution = SuppliedExecution | VectorExecution | DecodedExecution | SegmentedExecution | WordExecution;

/** Reject native decoder/fault effects that cannot run in the byte dispatch context. */
export function checkByteExecution(steps: readonly Statement[], options: {
  readonly deferral?: boolean;
  readonly memoryOnly?: boolean;
  readonly decoded?: { readonly notifyReti?: true };
  readonly timing?: boolean;
  readonly sampleEdge?: boolean;
} = {}): void {
  const { deferral, memoryOnly, decoded, timing } = options;
  const family = steps;
  let edgeAvailable = options.sampleEdge;
  const check = (steps: readonly Statement[]): void => {
    for (const step of steps) switch (step.kind) {
      case "capture": case "read-register": case "read-element": case "read-flag": case "read-latch": case "test-choice":
      case "write-register": case "write-element": case "fill-array": case "write-latch": case "write-choice": case "update-flags": case "replace-flags":
      case "fetch-byte": case "fetch-word": case "read-memory": case "write-memory": case "exchange-flags": break;
      case "sample-edge":
        if (!edgeAvailable || steps !== family) throw new Error("A 'vector only' family must sample the edge once at top level.");
        edgeAvailable = false;
        break;
      case "report-clocks": case "add-clocks":
        if (!timing) throw new Error("Instruction clocks require a timing contract.");
        break;
      case "read-port": case "write-port":
        if (memoryOnly) throw new Error("Vector execution currently supports memory-only instructions.");
        break;
      case "defer-interrupt":
        if (!deferral || step.scope !== "irq") throw new Error("IRQ deferral needs a declared retirement destination.");
        break;
      case "notify-reti":
        if (!decoded?.notifyReti) throw new Error("Byte execution does not support notify-reti without a notification policy.");
        break;
      case "choose": check(step.yes.steps); check(step.no.steps); break;
      case "when": case "iterate": case "iterate-together": check(step.steps); break;
      case "dispatch": case "match":
        if (decoded) throw new Error("Decode-before-execution does not support operand rejection after committing the opcode.");
        for (const branch of step.cases) check(branch.steps); break;
      case "read-source": check(step.source.steps); break;
      case "perform": check(step.action.steps); break;
      default: throw new Error(`Byte execution does not support ${step.kind}.`);
    }
  };
  check(steps);
  if (edgeAvailable) throw new Error("A 'vector only' family must sample the edge once.");
}

/** Resolve chapter references and reject policies that the shared runtime cannot faithfully execute. */
export function chapterExecution(header: ChapterTokens, lines: readonly ChapterTokens[], symbols: {
  readonly families: ReadonlyMap<string, readonly OpcodeEntry<InstructionDefinition>[]>;
  readonly views: ReadonlyMap<string, ValueSource>;
  readonly actions: ReadonlyMap<string, InstructionDefinition>;
  readonly latches: ReadonlyMap<string, Latch>;
  readonly flags: ReadonlyMap<string, Flag>;
  readonly choices: ReadonlyMap<string, Choice>;
}): ChapterExecution {
  const fields = new Map<string, ChapterTokens>();
  let polls: readonly ChapterTokens[] | undefined;
  let vectorLines: readonly ChapterTokens[] | undefined, entryLines: readonly ChapterTokens[] | undefined;
  let external = false;
  for (let index = 0; index < lines.length; index++) {
    const tokens = lines[index]!, kind = tokens.word();
    if (fields.has(kind)) tokens.fail(`Duplicate execution field ${kind}.`);
    fields.set(kind, tokens);
    if (kind === "poll") {
      tokens.expect("before"); tokens.expect("last"); tokens.expect("{"); tokens.end();
      const { body, end } = chapterBody(lines, index);
      polls = body; index = end; continue;
    }
    if (kind === "interrupt") {
      if (tokens.take("external")) { tokens.end(); external = true; continue; }
      const entries = tokens.take("entries"), vectors = !entries && tokens.take("vectors"); tokens.expect("{"); tokens.end();
      const { body, end } = chapterBody(lines, index); index = end;
      if (entries) { entryLines = body; continue; }
      if (vectors) { vectorLines = body; continue; }
      for (const entry of body) {
        const field = `interrupt.${entry.word()}`;
        if (fields.has(field)) entry.fail(`Duplicate execution field ${field}.`);
        fields.set(field, entry);
      }
    }
  }
  const required = (name: string): ChapterTokens => {
    const tokens = fields.get(name) ?? header.fail(`Execution needs ${name}.`);
    fields.delete(name); return tokens;
  };
  const choice = <T extends string>(tokens: ChapterTokens, choices: readonly T[]): T => {
    const text = tokens.word();
    return choices.find(value => value === text) ?? tokens.fail(`Expected ${choices.join(" or ")}.`);
  };
  const action = (tokens: ChapterTokens, input?: number, memory = false): string => {
    const name = tokens.word(), definition = symbols.actions.get(name) ?? tokens.fail(`Unknown state action ${name}.`);
    const widths = Object.values(definition.inputs ?? {});
    if (input === undefined ? widths.length !== 0 : widths.length !== 1 || widths[0] !== input) {
      tokens.fail(input === undefined ? "Execution actions must have no inputs." : `Execution actions require one ${input}-bit input.`);
    }
    tokens.checked(() => checkStateEffects(definition.steps, memory ? "data-memory" : "state", false));
    return name;
  };
  const memory = required("memory"), memoryBits = memory.number(); memory.end();
  if (!Number.isInteger(memoryBits) || memoryBits < 1 || memoryBits > 16) memory.fail("Flat byte execution needs a memory width from 1 to 16 bits.");
  const pc = required("counter"), counter = pc.word();
  const view = symbols.views.get(counter) ?? pc.fail(`Unknown state view ${counter}.`);
  if (view.type === "flag" || view.type > memoryBits) pc.fail("The counter view must fit the memory address width.");
  pc.expect("write"); const writeCounter = action(pc, 16); pc.end();
  const stop = required("stopped");
  let stopped: string | undefined, stoppedUnless: string | undefined;
  if (stop.take("choice")) {
    const selected = stop.lookup(symbols.choices); stopped = selected.field;
    stop.expect("unless"); stoppedUnless = stop.quoted();
    if (!selected.values.includes(stoppedUnless)) stop.fail(`Unknown choice value ${stoppedUnless}.`);
  } else stopped = stop.take("none") ? undefined : stop.lookup(symbols.latches).field;
  const waiting = stop.take("as");
  if (waiting) {
    stop.expect("waiting");
    if (stopped === undefined) stop.fail("A waiting outcome requires a stopped latch or choice.");
  }
  stop.end();
  const order = required("word"), word = choice(order, ["little", "big"]); order.end();
  const opcode = required("opcode"); opcode.expect("advance"); opcode.expect("on");
  const opcodeAdvance = choice(opcode, ["dispatch", "read", "decode"]);
  let opcodeFetched: string | undefined;
  if (opcodeAdvance === "decode") { opcode.expect("with"); opcode.expect("action"); opcodeFetched = action(opcode, 8); }
  const holdOpcode = opcodeAdvance === "decode" && opcode.take("unless") ? opcode.lookup(symbols.latches).field : undefined;
  opcode.end();
  const operand = required("operand"); operand.expect("advance"); operand.expect("after"); operand.expect("read"); operand.end();
  const failure = required("failure"); failure.expect("retain"); failure.end();
  const resetAt = required("reset"); resetAt.expect("action"); const reset = action(resetAt, undefined, vectorLines !== undefined); resetAt.end();
  const resetMemory = usesMemory(symbols.actions.get(reset)!.steps);
  const retireAt = required("retire");
  let retire: string | undefined, retireDeferral: string | undefined;
  if (retireAt.take("irq")) {
    retireAt.expect("into"); retireDeferral = retireAt.lookup(symbols.latches).field;
    if (retireAt.take("then")) { retireAt.expect("action"); retire = action(retireAt); }
  } else if (!retireAt.take("none")) { retireAt.expect("action"); retire = action(retireAt); }
  retireAt.end();
  required("interrupt");
  const common = { mode: "byte" as const, memoryBits, counter, writeCounter, word, opcodeAdvance, reset, resetMemory,
    ...(retire === undefined ? {} : { retire }), ...(retireDeferral === undefined ? {} : { retireDeferral }) };
  if (external || entryLines !== undefined) {
    if (opcodeAdvance !== "decode" || opcodeFetched === undefined) return opcode.fail("Named interrupt entry requires decode-before-execution with a fetch action.");
    if (stopped === undefined || stoppedUnless !== undefined || waiting) return stop.fail("Decode-before-execution requires a stopped latch.");
    let notifyReti: true | undefined;
    if (fields.has("notify")) {
      const notify = required("notify"); notify.expect("reti"); notify.expect("after"); notify.expect("retire"); notify.end();
      notifyReti = true;
    }
    let pendingIrq;
    if (fields.has("pending")) {
      const pending = required("pending");
      pending.expect("irq");
      pending.expect("before");
      const before = action(pending);
      pending.expect("after");
      const after = action(pending);
      pending.end();
      pendingIrq = { before, after };
    }
    const entries = entryLines && chapterInterruptEntries(header, entryLines, symbols);
    let timing;
    if (entries && fields.has("timing")) {
      const tokens = required("timing");
      tokens.expect("halt");
      const halt = tokens.number();
      if (!Number.isInteger(halt) || halt < 1 || halt > 65535) tokens.fail("HALT clocks must be a positive 16-bit integer.");
      timing = { halt, offers: chapterOfferTiming(tokens, entries, symbols.views) };
    }
    for (const [name, tokens] of fields) tokens.fail(`Unknown execution field ${name}.`);
    const decoded = { ...common, opcodeAdvance, stopped, opcodeFetched,
      ...(holdOpcode ? { holdOpcode } : {}), ...(pendingIrq ? { pendingIrq } : {}), ...(notifyReti ? { notifyReti } : {}) };
    return entries === undefined ? { ...decoded, interrupt: "external" }
      : { ...decoded, interrupt: "entries", entries, ...(timing ? { timing } : {}) };
  }
  if (opcodeAdvance === "decode") return opcode.fail("Decode-before-execution currently requires named interrupt entries or external entry.");
  if (retire !== undefined && retireDeferral !== undefined) retireAt.fail("Combined retirement currently requires decode-before-execution.");
  if (vectorLines !== undefined) {
    if (stopped !== undefined && !waiting) stop.fail("Vector execution requires stopped none or a latch or choice declared as waiting.");
    if (retire !== undefined || retireDeferral !== undefined) retireAt.fail("Vector execution currently requires retire none.");
    const entries = chapterVectorEntries(header, vectorLines, symbols);
    let prepare;
    if (fields.has("prepare")) {
      const field = required("prepare"); field.expect("action");
      prepare = action(field, undefined, true); field.end();
      if (!usesMemory(symbols.actions.get(prepare)!.steps)) field.fail("Interrupt preparation requires memory.");
    }
    const timing = fields.has("timing") ? chapterOfferTiming(required("timing"), entries, symbols.views) : undefined;
    let polling;
    if (polls) {
      const poll = required("poll");
      if (!timing || waiting) return poll.fail("Polling requires a timing contract and stopped none.");
      polling = chapterPolling(poll, polls, entries, timing, symbols.families);
    }
    for (const [name, tokens] of fields) tokens.fail(`Unknown execution field ${name}.`);
    const waitingPolicy = waiting && stopped !== undefined
      ? { field: stopped, ...(stoppedUnless === undefined ? {} : { unless: stoppedUnless }) } : undefined;
    return { ...common, opcodeAdvance, interrupt: "vectors", entries, ...(prepare ? { prepare } : {}), ...(timing ? { timing } : {}),
      ...(polling ? { polling } : {}), ...(waitingPolicy === undefined ? {} : { waiting: waitingPolicy }) };
  }
  if (waiting || stoppedUnless !== undefined) stop.fail("A waiting outcome requires vector interrupts.");
  const stoppedLatch = stopped ?? stop.fail("Supplied-instruction execution requires a stopped latch or choice.");
  const accept = required("interrupt.accept");
  let interruptEnable: string | undefined, interruptDefer: string | undefined;
  if (accept.take("when")) {
    interruptEnable = accept.lookup(symbols.latches).field;
    if (accept.take("unless")) interruptDefer = accept.lookup(symbols.latches).field;
  } else accept.expect("always");
  accept.expect("with");
  const acceptInterrupt = action(accept); accept.end();
  const bytes = required("interrupt.bytes"); bytes.expect("acknowledge"); bytes.end();
  let callbackValidation: "offer" | "read" = "offer";
  if (fields.has("interrupt.callback")) {
    const callback = required("interrupt.callback"); callback.expect("validate"); callback.expect("on");
    callbackValidation = choice(callback, ["offer", "read"]); callback.end();
  }
  const advance = required("interrupt.counter"), interruptCounter = choice(advance, ["preserve", "advance"]); advance.end();
  const unknown = required("interrupt.unknown"); unknown.expect("retain"); unknown.end();
  for (const [name, tokens] of fields) tokens.fail(`Unknown execution field ${name}.`);
  return { ...common, opcodeAdvance, interrupt: "supplied", stopped: stoppedLatch,
    ...(interruptEnable === undefined ? {} : { interruptEnable }), ...(interruptDefer === undefined ? {} : { interruptDefer }),
    acceptInterrupt, interruptCounter, callbackValidation };
}

/** Bind validated references to generated functions; no processor-specific execution algorithm is emitted. */
export function generateChapterExecution(cpu: string, module: string, policy: ChapterExecution, modules: readonly WordInstructionModule[] = []): string {
  if (policy.mode === "word") return generateWordExecution(module, policy, modules);
  if (policy.mode === "segmented") return generateSegmentedExecution(cpu, module, policy, modules);
  if (policy.opcodeAdvance === "decode") return generateDecodedExecution(cpu, module, policy);
  if (policy.interrupt === "vectors") return generateVectorExecution(cpu, module, policy);
  const quoted = JSON.stringify, action = (name: string) => `actions[${quoted(name)}](state)`;
  let retirement = "() => {}";
  if (policy.retire !== undefined) retirement = `() => ${action(policy.retire)}`;
  if (policy.retireDeferral !== undefined) retirement = `deferred => { state[${quoted(policy.retireDeferral)}] = deferred; }`;
  const rejection = policy.interruptEnable === undefined ? "" :
    `    rejectInterrupt: () => !state[${quoted(policy.interruptEnable)}] ? "disabled"${policy.interruptDefer === undefined ? "" : ` : state[${quoted(policy.interruptDefer)}] ? "deferred"`} : undefined,\n`;
  return `// Generated from the chapter's execution contract. Do not edit.
import { byteExecution, checkByteMemory } from "../byte-execution.ts";
import { programCounter } from "../execute-byte-instruction.ts";
import { opcodeTable } from "../opcodes.ts";
import type { ByteMemoryConnection } from "../../memory/connection.ts";
import type { BytePorts } from "../port-access.ts";
import { opcodeEntries } from "./${module}.ts";
import { instructions as actions, sourceReaders } from "./${module}-state.ts";

export const checkMemory = (ram: ByteMemoryConnection): void => checkByteMemory(${quoted(cpu)}, ram, ${policy.memoryBits});

export function createExecution<Snapshot>(state: Parameters<typeof opcodeEntries>[0], ram: ByteMemoryConnection,
  snapshot: () => Snapshot, ports?: BytePorts) {
  const views = sourceReaders(state).views;
  return byteExecution(${quoted(cpu)}, ram, ports, snapshot, {
    counter: programCounter(views[${quoted(policy.counter)}], value => actions[${quoted(policy.writeCounter)}](state, value)),
    stopped: () => state[${quoted(policy.stopped)}],
    reset: () => ${action(policy.reset)},
    retire: ${retirement},
    acceptInterrupt: () => ${action(policy.acceptInterrupt)},
${rejection}    callbackValidation: ${quoted(policy.callbackValidation)},
    word: ${quoted(policy.word)}, opcodeAdvance: ${quoted(policy.opcodeAdvance)}, interruptCounter: ${quoted(policy.interruptCounter)},
    handlers: opcodeTable(opcodeEntries(state)),
  });
}
`;
}
