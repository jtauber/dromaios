import { comment, stateAliases, snapshotInterface } from "./interface-shapes.ts";
import { generateWordInterface } from "./word-interface.ts";
import type { StateFields } from "../../state.ts";
import { checkStateEffects } from "./statements.ts";
import type { InstructionDefinition, ValueSource, ValueType } from "../model.ts";
import type { ChapterReset } from "./reset.ts";
import type { ChapterExecution } from "./execution.ts";
import type { ChapterTokens } from "./document.ts";

/** Public names and derived snapshot fields; storage and execution are declared separately. */
export interface ChapterInterface {
  readonly name: string;
  readonly description: string;
  readonly inputs?: readonly string[];
  readonly banks?: readonly { readonly field: string; readonly name: string; readonly snapshot: string }[];
  readonly snapshots: readonly { readonly field: string; readonly view: string; readonly description: string; readonly type: ValueType }[];
}

export function chapterInterface(header: ChapterTokens, lines: readonly ChapterTokens[], state: StateFields,
  views: ReadonlyMap<string, ValueSource>, actions?: ReadonlyMap<string, InstructionDefinition>): ChapterInterface {
  const name = header.word(), description = header.quoted(); header.expect("{"); header.end();
  if (!/^Cpu[A-Z0-9][A-Za-z0-9]*$/.test(name)) header.fail("Public class names must start with Cpu followed by an uppercase letter or digit.");
  const fields = new Set(Object.keys(state));
  const inputs: string[] = [];
  const snapshots: ChapterInterface["snapshots"][number][] = [], banks: NonNullable<ChapterInterface["banks"]>[number][] = [];
  for (const tokens of lines) {
    if (tokens.take("input")) {
      const name = tokens.word(); tokens.end();
      const action = actions?.get(name) ?? tokens.fail(`Expected an available byte CPU action for input ${name}.`);
      if (inputs.includes(name)) tokens.fail(`Duplicate input ${name}.`);
      if (Object.keys(action.inputs ?? {}).length) tokens.fail("A signal action must have no operands.");
      tokens.checked(() => checkStateEffects(action.steps, "state", false));
      inputs.push(name);
      continue;
    }
    if (tokens.take("bank")) {
      const alias = tokens.word(); tokens.expect("="); const field = tokens.word();
      tokens.expect("snapshot"); const snapshot = tokens.word(); tokens.end();
      if (state[field]?.kind !== "group") tokens.fail(`Bank alias requires a stored group, not ${field}.`);
      if (!/^[A-Z][A-Za-z0-9]*$/.test(alias) || !/^[A-Z][A-Za-z0-9]*$/.test(snapshot)) tokens.fail("Public bank aliases must start with an uppercase letter.");
      if (banks.some(bank => bank.field === field)) tokens.fail(`Duplicate bank alias for ${field}.`);
      banks.push({ field, name: alias, snapshot }); continue;
    }
    tokens.expect("snapshot"); const field = tokens.reference(); tokens.expect("=");
    const view = tokens.word(), source = views.get(view) ?? tokens.fail(`Unknown state view ${view}.`); tokens.end();
    if (field === "pc" && source.type === "flag") tokens.fail("The public PC must be numeric.");
    const [parent, child] = field.split(".");
    if (child !== undefined) {
      const group = state[parent!];
      if (group?.kind !== "group") tokens.fail(`Nested snapshot requires a stored group, not ${parent}.`);
      else if (Object.hasOwn(group.fields, child)) tokens.fail(`Duplicate or reserved snapshot field ${field}.`);
    }
    if (field.split(".").includes("__proto__") || fields.has(field)) tokens.fail(`Duplicate or reserved snapshot field ${field}.`);
    fields.add(field); snapshots.push({ field, view, description: source.name, type: source.type });
  }
  // Array/group aliases share the public namespace with standard record and state types.
  const types = new Set(["State", "StoredState", "Snapshot", "MemoryAccess", "Access", "Instruction", "StepRecord", "TimedStepRecord", "TimedInterruptRecord", "ResetRecord",
    "InterruptAccess", "InterruptInstruction", "InterruptRecord", "InterruptSource", "Connections", "Delivery", "Escape",
    "InterruptLevel", "InterruptVector", "MemoryFault", "AlignmentFault", "BusFault", "Exception",
    "ShortExceptionDelivery", "AddressErrorDelivery", "BusErrorDelivery", "MemoryErrorDelivery", "ExceptionDelivery"]);
  for (const alias of [...stateAliases(state).map(alias => alias.name), ...banks.flatMap(bank => [bank.name, bank.snapshot])]) {
    if (types.has(alias)) header.fail(`Public state alias ${name}${alias} conflicts with another type.`);
    types.add(alias);
  }
  return { name, description, snapshots, ...(inputs.length ? { inputs } : {}), ...(banks.length ? { banks } : {}) };
}

/** Preserve mutable storage while accepting readonly caller arrays and detached readonly snapshots. */
export function generatePublicState(state: StateFields, api: ChapterInterface): string {
  const name = api.name, quoted = JSON.stringify;
  return `
export { state as ${name[0]!.toLowerCase() + name.slice(1)}StateDescription };
export type ${name}StoredState = StoredState;
export type ${name}State = { [Key in keyof StoredState]: StoredState[Key] extends readonly number[] ? Readonly<StoredState[Key]> : StoredState[Key] };
${[...stateAliases(state), ...(api.banks ?? [])].map(alias => `export type ${name}${alias.name} = StoredState[${quoted(alias.field)}];`).join("\n")}
`;
}

/** Emit the conventional public adapter, with every processor-specific choice supplied by the chapter. */
export function generateChapterInterface(module: string, state: StateFields, api: ChapterInterface, execution: ChapterExecution, reset?: ChapterReset): string {
  if (execution.interrupt === "external") throw new Error("A public interface requires chapter-owned interrupt entry.");
  if (execution.mode === "word") return generateWordInterface(module, state, api, execution, reset);
  const vectors = execution.interrupt === "vectors", segmented = execution.mode === "segmented";
  const sampled = vectors && execution.polling;
  const bus = vectors && execution.bus;
  const timed = "timing" in execution && execution.timing !== undefined;
  const connection = bus ? "ClockedByteConnection" : "ByteMemoryConnection";
  const stoppedStep = vectors ? execution.waiting === undefined ? undefined : "WaitingStep" : "HaltedStep";
  const name = api.name, schema = `${name[0]!.toLowerCase() + name.slice(1)}StateDescription`, quoted = JSON.stringify;
  const aliases = [...stateAliases(state), ...(api.banks ?? [])].map(alias => `${name}${alias.name}`);
  const named = execution.interrupt === "entries";
  const pending = execution.mode === "byte" && execution.opcodeAdvance === "decode" && execution.pendingIrq;
  const notification = execution.mode === "byte" && execution.opcodeAdvance === "decode" && execution.notifyReti;
  const sourceNames = vectors || named || segmented ? execution.entries.map(entry => quoted(entry.source)) : [];
  const interruptParameter = vectors ? `source: ${name}InterruptSource` : named || segmented ? `source: ${name}InterruptSource, acknowledge?: () => number` : "acknowledge: () => number";
  const interruptTypes = [
    ...(sourceNames.length ? [`export type ${name}InterruptSource = ${sourceNames.join(" | ")};`] : []),
    ...(segmented ? [`export type ${name}InterruptAccess = MemoryAccess | InterruptAcknowledge;`] : vectors ? [] : [`export type ${name}InterruptAccess = ${name}Access | InterruptAcknowledge;`, `export type ${name}InterruptInstruction = InterruptInstruction;`]),
  ].join("\n");
  const signatures = named || segmented ? execution.entries.map(entry => {
    const acknowledge = "vector" in entry ? entry.vector === "acknowledge" : entry.delivery.kind === "acknowledged";
    return `source: ${quoted(entry.source)}${acknowledge ? ", acknowledge: () => number" : ""}`;
  }) : [];
  function interruptMethod(method: "interrupt" | "interruptTimed") {
    const record = `${name}${method === "interruptTimed" ? "Timed" : ""}InterruptRecord`;
    // A union preserves the acknowledgement requirement through Parameters<> in clocked machines.
    if (method === "interruptTimed" && named) {
      const parameters = signatures.map(signature => `[${signature}]`).join(" | ");
      const args = execution.entries.some(entry => entry.delivery.kind === "acknowledged") ? "args[0], args[1]" : "args[0]";
      return `  ${method}(...args: ${parameters}): ${record} { return this.#execution.${method}(${args}); }`;
    }
    const args = vectors ? "source" : named || segmented ? "source, acknowledge" : "acknowledge";
    return [
      ...signatures.map(signature => `  ${method}(${signature}): ${record};`),
      `  ${method}(${interruptParameter}): ${record} { return this.#execution.${method}(${args}); }`,
    ].join("\n");
  }
  const initialState = segmented ? `${name}State & SegmentedResume` : sampled ? `${name}Snapshot` : vectors ? `ReadonlyState<${name}State>` : `${name}State`;
  const snapshot = snapshotInterface(api, state);
  return `// Generated from the chapter's public interface. Do not edit.
import { sourceReaders${api.inputs ? ", instructions" : ""} } from "./${module}-state.ts";
import { checkMemory, createExecution${segmented ? ", recordDevices" : ""} } from "./${module}-execution.ts";
import { ${schema} } from "../semantics/generated/state/${module}.ts";
import type { ${name}State, ${name}StoredState } from "../semantics/generated/state/${module}.ts";
${bus ? 'import type { ClockedByteConnection } from "../clocked-bus.ts";' : 'import type { ByteMemoryConnection } from "../../memory/connection.ts";'}
import type { FetchedInstruction${bus ? "" : ", StateTransition"}${segmented || bus ? "" : `, InstructionStep${stoppedStep ? `, ${stoppedStep}` : ""}`} } from "../execution-records.ts";
${vectors ? "" : `import type { ${segmented ? "" : "InterruptInstruction, "}InterruptAcknowledge } from "../interrupt-instruction.ts";`}
import type { MemoryAccess } from "../memory-access.ts";
${vectors ? "" : 'import type { BytePorts, PortAccess } from "../port-access.ts";'}
${segmented ? 'import type { CoprocessorConnections, CoprocessorAccess, CoprocessorEscape } from "../coprocessor-access.ts";\nimport type { SegmentedResume } from "../segmented-execution.ts";' : ""}
import { readState } from "../state.ts";
import type { ReadonlyState } from "../state.ts";

export { ${schema} } from "../semantics/generated/state/${module}.ts";
export type { ${[`${name}State`, `${name}StoredState`, ...aliases].join(", ")} } from "../semantics/generated/state/${module}.ts";

${snapshot.types}
export type ${name}Snapshot = ReadonlyState<${name}State> & ${segmented ? "SegmentedResume & " : ""}{
${snapshot.fields}${sampled ? `  readonly pendingInterrupt?: ${name}InterruptSource;` : ""}
};
export type ${name}MemoryAccess = MemoryAccess;
export type ${name}Access = MemoryAccess${vectors ? "" : " | PortAccess"}${segmented ? " | CoprocessorAccess" : ""};
${segmented ? `export interface ${name}Connections extends CoprocessorConnections { readonly ports?: BytePorts }
export type ${name}Escape = CoprocessorEscape;
export interface ${name}Delivery { readonly source: "software" | ${quoted(execution.pending.source)} | ${quoted(execution.fault.source)}; readonly vector: number }` : ""}
export type ${name}Instruction = FetchedInstruction;
export type ${name}StepRecord = ${segmented || bus ? `ReturnType<ReturnType<typeof createExecution<${name}Snapshot>>["step"]>` : `InstructionStep<${name}Snapshot, ${name}Access>${stoppedStep ? ` | ${stoppedStep}<${name}Snapshot, ${name}Access>` : ""}`};
export type ${name}ResetRecord = ${bus ? `ReturnType<ReturnType<typeof createExecution<${name}Snapshot>>["reset"]>` : `StateTransition<${name}Snapshot>`};
${timed ? `export type ${name}TimedStepRecord = ReturnType<ReturnType<typeof createExecution<${name}Snapshot>>["stepTimed"]>;
export type ${name}TimedInterruptRecord = ReturnType<ReturnType<typeof createExecution<${name}Snapshot>>["interruptTimed"]>;` : ""}
${interruptTypes}${sampled ? `
export type ${name}Sampler = Parameters<ReturnType<typeof createExecution<${name}Snapshot>>["stepSampled"]>[0];
export type ${name}SampledRecord = ReturnType<ReturnType<typeof createExecution<${name}Snapshot>>["stepSampled"]>;` : ""}
export type ${name}InterruptRecord = ReturnType<ReturnType<typeof createExecution<${name}Snapshot>>["interrupt"]>;

${comment(api.description)}
export class ${name} {
  readonly #state: ${name}StoredState;
  readonly #execution: ReturnType<typeof createExecution<${name}Snapshot>>;

  constructor(ram: ${connection}, initialState: ${initialState}${segmented ? `, connections?: ${name}Connections` : vectors ? "" : ", ports?: BytePorts"}${notification ? ", onReti?: () => void" : ""}) {
    checkMemory(ram);
    this.#state = readState(${schema}, initialState);
    this.#execution = createExecution(this.#state, ram, () => this.snapshot()${sampled ? ", initialState.pendingInterrupt" : segmented ? ", () => connections?.ports, record => recordDevices(connections, record), initialState.repeat" : vectors ? "" : ", ports"}${notification ? ", onReti" : ""});
  }

  snapshot(): ${name}Snapshot {
    const state = this.#state${api.snapshots.length ? ", views = sourceReaders(state).views" : ""};
${sampled ? `    const snapshot = ${snapshot.value}, pendingInterrupt = this.#execution.pendingInterrupt;
    return pendingInterrupt === undefined ? snapshot : { ...snapshot, pendingInterrupt };` : segmented ? `    const snapshot = ${snapshot.value}, repeat = this.#execution.repeat;
    return repeat === undefined ? snapshot : { ...snapshot, repeat };` : `    return ${snapshot.value};`}
  }

${api.inputs ? `  signal(input: ${api.inputs.map(value => quoted(value)).join(" | ")}): void {
    switch (input) {
${api.inputs.map(value => `      case ${quoted(value)}: instructions[${quoted(value)}](this.#state); return;`).join("\n")}
      default: throw new RangeError("Unknown CPU signal.");
    }
  }

` : ""}  reset(): ${name}ResetRecord { return this.#execution.reset(); }
  step(${pending ? "irqPending = false" : ""}): ${name}StepRecord { return this.#execution.step(${pending ? "irqPending" : ""}); }
${timed ? `  stepTimed(...args: Parameters<ReturnType<typeof createExecution<${name}Snapshot>>["stepTimed"]>): ${name}TimedStepRecord { return this.#execution.stepTimed(...args); }
${sampled ? `  stepSampled(sample: ${name}Sampler): ${name}SampledRecord { return this.#execution.stepSampled(sample); }\n` : ""}${interruptMethod("interruptTimed")}` : ""}
${interruptMethod("interrupt")}
}
`;
}
