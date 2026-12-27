import { divide, iterate, reject, alignmentFault, capture, commitAddressUpdates, deferInterrupt, notifyReti, exchangeFlags, fetchByte, fetchWord, fillArray, flagValue, highByte, lowByte, replaceFlags, not, perform, readElement,
  readFlag, readLatch, readMemory, readProgramMemory, readPort, readRegister, readPendingRegister, stageRegister, readSource, sampleEdge, readTest, reportClocks, addClocks, repeatInstruction, reportInterrupt, sendEscape, resolveAddress, readNextAddress, selectTarget, resetDevices, updateFlags,
  testChoice, value, when, writeChoice, writeElement, writeLatch, writeMemory, writePort, writeRegister } from "../model.ts";
import type { Choice, CpuDeclaration, Flag, FlagGroup, FlagExpression, FlagPolicy, InstructionDefinition, Latch, Register, RegisterArray, Statement, ValueSource, ValueType } from "../model.ts";
import { statementValidator } from "../validate.ts";
import { chapterBody } from "./document.ts";
import type { ChapterTokens } from "./document.ts";
import { address, callArguments, definitionReference, expression, flagExpression, signedness, typedExpression, valueType } from "./expressions.ts";
import { chapterChoose } from "./choose.ts";
import { chapterMatch } from "./matches.ts";
import { chapterIteration } from "./iterations.ts";

export type ChapterOperand = { readonly name: string; readonly kind: "unsupported" } | { readonly name: string; readonly read: ValueSource } & (
  | { readonly kind: "view"; readonly write: InstructionDefinition }
  | { readonly kind: "memory"; readonly address: ValueSource }
  | { readonly kind: "register"; readonly register: Register }
  | { readonly kind: "pair"; readonly high: Register; readonly low: Register }
  | { readonly kind: "value" }
);
export interface ChapterCondition {
  readonly kind: "condition";
  readonly name: string;
  readonly flag: Flag;
  readonly set: boolean;
}
interface Symbols {
  readonly cpu: CpuDeclaration;
  readonly registers: ReadonlyMap<string, Register>;
  readonly arrays: ReadonlyMap<string, RegisterArray>;
  readonly latches: ReadonlyMap<string, Latch>;
  readonly choices: ReadonlyMap<string, Choice>;
  readonly flags: ReadonlyMap<string, Flag>;
  readonly flagGroups: ReadonlyMap<string, FlagGroup>;
  readonly policies: ReadonlyMap<string, FlagPolicy>;
  readonly actions: ReadonlyMap<string, InstructionDefinition>;
  readonly sources: ReadonlyMap<string, ValueSource>;
  readonly operands: ReadonlyMap<string, ChapterOperand>;
  readonly conditions: ReadonlyMap<string, ChapterCondition>;
  readonly catalogues: ReadonlyMap<string, readonly ChapterOperand[]>;
}

export type ActionCapability = "memory" | "boundary" | "staging" | "alignment";
type Effects = "view" | "state" | "data-memory" | ActionCapability | readonly ActionCapability[];
export interface StatementOptions {
  readonly inputs?: Readonly<Record<string, ValueType>>;
  readonly effects?: Effects;
}

/** Action capabilities are explicit and transitive; lifecycle hooks recheck their narrower contract. */
export function checkStateEffects(steps: readonly Statement[], effects: Effects, allowMatches = true): void {
  const permits = (capability: ActionCapability) => effects === capability || (effects === "data-memory" && capability === "memory") || (Array.isArray(effects) && effects.includes(capability));
  for (const step of steps) {
    switch (step.kind) {
      case "capture": case "read-register": case "read-element": case "read-flag": case "read-latch": case "test-choice": break;
      case "choose":
        checkStateEffects(step.yes.steps, effects, allowMatches); checkStateEffects(step.no.steps, effects, allowMatches); break;
      case "when": case "iterate": case "iterate-together": checkStateEffects(step.steps, effects, allowMatches); break;
      case "match": case "dispatch":
        if (effects === "view") throw new Error("Views may only read stored state; byte matches can reject.");
        if (!allowMatches) throw new Error("Execution actions cannot reject through byte matches.");
        step.cases.forEach(branch => checkStateEffects(branch.steps, effects, allowMatches)); break;
      case "read-source": checkStateEffects(step.source.steps, effects, allowMatches); break;
      case "perform": checkStateEffects(step.action.steps, effects, allowMatches); break;
      case "write-register": case "write-element": case "fill-array": case "write-latch": case "write-choice": case "update-flags": case "replace-flags": case "exchange-flags":
        if (effects !== "view") break;
        throw new Error("Views may only read stored state.");
      case "read-program-memory":
        if (effects === "data-memory") throw new Error("This execution binding does not supply program-space memory.");
        if (permits("memory")) break;
        throw new Error("Program-space reads need using memory; views only read stored state.");
      case "read-memory": case "write-memory":
        if (permits("memory")) break;
        throw new Error("Views and state actions cannot fetch instructions or access memory without using memory.");
      case "alignment-fault":
        if (permits("alignment")) break;
        throw new Error("Alignment fault returns need using alignment; views cannot return faults.");
      case "read-pending-register": case "stage-register":
        if (permits("staging")) break;
        throw new Error("Pending register reads and writes need using staging; views only read stored state.");
      case "read-test": case "send-escape": case "repeat-instruction": case "report-interrupt": case "defer-interrupt": case "notify-reti":
        if (permits("boundary")) break;
        throw new Error("Actions need using boundary for CPU boundaries; views cannot access CPU boundaries.");
      default: throw new Error("Views and actions cannot fetch instructions or access ports or CPU boundaries.");
    }
  }
}

/** Lower ordered effects, advancing completed statements while checking pending blocks in their enclosing scopes. */
export function chapterStatements(lines: readonly ChapterTokens[], symbols: Symbols, options: StatementOptions = {}): Statement[] {
  const { cpu, registers, arrays, latches, choices, flags, flagGroups, policies, actions, sources, operands, conditions } = symbols;
  // Compiler captures cannot collide with, or be referenced by, any authored name,
  // including later statements and nested blocks.
  const usedNames = new Set([...Object.keys(options.inputs ?? {}), ...lines.flatMap(tokens => tokens.source.text.match(/[A-Za-z][A-Za-z0-9_]*/g) ?? [])]);
  let nextTemporary = 0;
  const temporary = (prefix: string) => {
    let name: string;
    do { name = `${prefix}${nextTemporary++}`; } while (usedNames.has(name));
    return name;
  };
  function sourceRead(tokens: ChapterTokens, name: string) {
    const source = definitionReference(tokens, sources), args = tokens.next === "(" ? callArguments(tokens, source.inputs) : {};
    return readSource(name, source, Object.keys(args).length ? args : undefined);
  }
  function parse(lines: readonly ChapterTokens[], validate: (steps: readonly Statement[]) => void,
    selectedOperands: ReadonlyMap<string, ChapterOperand> = operands,
    complete = validate): Statement[] {
    const storedOperand = (tokens: ChapterTokens): Register => {
      const operand = tokens.lookup(selectedOperands);
      if (operand.kind !== "register") return tokens.fail("Staging requires a stored register operand.");
      return operand.register;
    };
    const result: Statement[] = [];
    for (let index = 0; index < lines.length; index++) {
      const tokens = lines[index]!;
      if (tokens.peek(1) === ":") {
        const name = tokens.reference(); tokens.expect(":");
        const type = valueType(tokens); tokens.expect("=");
        result.push(capture(name, typedExpression(tokens, type), type));
      } else if (tokens.next === "iterate" && tokens.peek(1) === "(") {
        const { body, end } = chapterBody(lines, index); index = end;
        result.push(chapterIteration(tokens, body, (body, check) => parse(body, check, selectedOperands),
          step => validate([...result, step])));
      } else if (tokens.take("match")) {
        const { body, end } = chapterBody(lines, index); index = end;
        result.push(chapterMatch(tokens, body, undefined, symbols.catalogues, selectedOperands,
          (body, selected, check) => parse(body, check, selected), step => validate([...result, step])));
      } else if (tokens.take("when")) {
        const captures: Statement[] = [];
        let predicate: FlagExpression;
        if (tokens.take("test")) {
          const selected = tokens.lookup(conditions), name = temporary("condition");
          captures.push(readFlag(name, selected.flag));
          predicate = selected.set ? flagValue(name) : not(flagValue(name));
        } else predicate = flagExpression(tokens);
        tokens.expect("{"); tokens.end();
        const { body, end } = chapterBody(lines, index); index = end;
        const prefix = [...result, ...captures];
        const check = (body: readonly Statement[]) => validate([...prefix, when(predicate, body)]);
        tokens.checked(() => check([]));
        const nested = parse(body, check, selectedOperands);
        result.push(...captures, when(predicate, nested));
      } else if (tokens.next === "exchange" && tokens.peek(1) !== "=") {
        tokens.expect("exchange");
        const left = tokens.lookup(flagGroups, true); tokens.expect(",");
        result.push(exchangeFlags(left, tokens.lookup(flagGroups, true)));
      } else if (tokens.take("perform")) {
        const action = tokens.lookup(actions);
        result.push(perform(action, callArguments(tokens, action.inputs)));
      } else if (tokens.next === "dummy" && tokens.peek(1) === "read") {
        tokens.expect("dummy"); tokens.expect("read");
        const reads: Statement[] = [];
        if (tokens.take("memory")) {
          tokens.expect("(");
          reads.push(readMemory(temporary("discard"), address(tokens)));
          tokens.expect(")");
        } else {
          const at = temporary("address");
          const location = tokens.take("source") ? sourceRead(tokens, at) : readRegister(at, tokens.lookup(registers, true));
          tokens.checked(() => checkStateEffects([location], "view"));
          reads.push(location, readMemory(temporary("discard"), value(at)));
        }
        const effects = tokens.take("when") ? [when(flagExpression(tokens), reads)] : reads;
        // Check both profiles. Only cycle-aware variants perform the discarded bus transfer.
        if (cpu.busCycles) result.push(...effects);
        else tokens.checked(() => validate([...result, ...effects]));
      } else if (tokens.take("reject")) {
        const failure = reject(tokens.quoted());
        result.push(tokens.take("if") ? when(flagExpression(tokens), [failure]) : failure);
      } else if (tokens.take("fault")) {
        tokens.expect("alignment"); const program = tokens.take("program"); const operation = tokens.word();
        if (operation !== "read" && operation !== "write" && operation !== "fetch") return tokens.fail("Expected a read, write, or fetch alignment fault.");
        tokens.expect("("); const address = expression(tokens); tokens.expect(")"); tokens.expect("if");
        result.push(when(flagExpression(tokens), [alignmentFault(operation, address, program || operation === "fetch" ? "program" : "data")]));
      } else if (tokens.next === "select" && tokens.peek(1) === "target") {
        tokens.expect("select"); tokens.expect("target"); tokens.expect("(");
        result.push(selectTarget(expression(tokens))); tokens.expect(")");
      } else if (tokens.next === "reset" && tokens.peek(1) === "devices") {
        tokens.expect("reset"); tokens.expect("devices"); result.push(resetDevices());
      } else if (tokens.next === "clocks" && tokens.peek(1) !== "=" && tokens.peek(1) !== ":") {
        tokens.expect("clocks"); const additional = tokens.take("+"); const clocks = expression(tokens);
        result.push(additional ? addClocks(clocks) : reportClocks(clocks, tokens.take("when") ? flagExpression(tokens) : undefined));
      } else if (tokens.take("defer")) {
        const scope = tokens.word();
        if (scope !== "irq" && scope !== "intr" && scope !== "all") return tokens.fail("Expected irq, intr, or all deferral scope.");
        result.push(deferInterrupt(scope));
      } else if (tokens.next === "notify" && tokens.peek(1) !== "=") {
        tokens.expect("notify"); tokens.expect("reti"); result.push(notifyReti());
      } else if (tokens.next === "repeat" && tokens.peek(1) === "instruction") {
        tokens.expect("repeat"); tokens.expect("instruction"); result.push(repeatInstruction());
      } else if (tokens.next === "report" && tokens.peek(1) !== "=") {
        tokens.expect("report"); tokens.expect("interrupt"); tokens.expect("("); result.push(reportInterrupt(expression(tokens))); tokens.expect(")");
      } else if (tokens.next === "send" && tokens.peek(1) !== "=") {
        tokens.expect("send"); tokens.expect("escape"); tokens.expect("("); const opcode = expression(tokens); tokens.expect(",");
        const modRM = expression(tokens); tokens.expect(")");
        if (tokens.take("with")) {
          tokens.expect("memory"); tokens.expect("("); const segment = expression(tokens); tokens.expect(","); const offset = expression(tokens); tokens.expect(",");
          const physical = address(tokens); tokens.expect(","); const contents = expression(tokens); tokens.expect(")");
          result.push(sendEscape({ opcode, modRM, memory: { segment, offset, address: physical, value: contents } }));
        } else result.push(sendEscape({ opcode, modRM }));
      } else if (tokens.take("commit")) {
        tokens.expect("addresses"); result.push(commitAddressUpdates());
      } else if (tokens.next === "stage" && tokens.peek(1) !== "=") {
        tokens.expect("stage");
        const register = tokens.take("operand") ? storedOperand(tokens) : tokens.lookup(registers, true);
        tokens.expect("<-"); result.push(stageRegister(register, expression(tokens)));
      } else if (tokens.next === "apply" || tokens.next === "replace") {
        const effect = tokens.word() === "apply" ? updateFlags : replaceFlags;
        const policy = definitionReference(tokens, policies);
        result.push(effect(policy, callArguments(tokens, policy.parameters)));
      } else if (tokens.take("operand")) {
        const operand = tokens.lookup(selectedOperands); tokens.expect("<-"); const contents = expression(tokens);
        if (operand.kind === "unsupported") return tokens.fail("Unsupported operands cannot be selected.");
        if (operand.kind === "view") result.push(perform(operand.write, { [Object.keys(operand.write.inputs!)[0]!]: contents }));
        if (operand.kind === "value") tokens.fail("A value-only operand cannot be written.");
        if (operand.kind === "register") result.push(writeRegister(operand.register, contents));
        if (operand.kind === "pair") result.push(writeRegister(operand.high, highByte(contents)), writeRegister(operand.low, lowByte(contents)));
        if (operand.kind === "memory") {
          const address = temporary("destinationAddress");
          result.push(readSource(address, operand.address), writeMemory(value(address), contents));
        }
      } else if ((tokens.next === "memory" || tokens.next === "port") && tokens.peek(1) === "(") {
        const memory = tokens.word() === "memory";
        tokens.expect("(");
        if (memory) {
          const target = address(tokens); tokens.expect(")"); tokens.expect("<-"); result.push(writeMemory(target, expression(tokens)));
        } else {
          const target = expression(tokens); tokens.expect(")"); tokens.expect("<-"); result.push(writePort(target, expression(tokens)));
        }
      } else {
        const name = tokens.reference();
        if (tokens.take(",")) {
          const remainder = tokens.word(), overflow = tokens.take(",") ? tokens.word() : undefined;
          tokens.expect("="); tokens.expect("divide"); tokens.expect("(");
          const dividend = expression(tokens); tokens.expect(","); const divisor = expression(tokens); tokens.expect(",");
          const signed = signedness(tokens); tokens.expect(")"); tokens.expect("otherwise");
          result.push(divide({ quotient: name, remainder, dividend, divisor, signed, onError: tokens.quoted(), ...(overflow ? { overflow } : {}) }));
        } else if (tokens.take("[")) {
          const array = arrays.get(name) ?? tokens.fail(`Unknown array ${name}.`);
          if (tokens.take("]")) {
            tokens.expect("<-"); result.push(fillArray(array, expression(tokens)));
          } else {
            const slot = expression(tokens); tokens.expect("]"); tokens.expect("<-");
            result.push(writeElement(array, slot, expression(tokens)));
          }
        } else if (tokens.take("<-")) {
          const latch = latches.get(name), choice = choices.get(name);
          if (choice) result.push(writeChoice(choice, tokens.choiceValue()));
          else if (latch) {
            const contents = flagExpression(tokens);
            result.push(writeLatch(latch, contents.kind === "flag-literal" ? contents.value : contents));
          } else {
            const register = registers.get(name) ?? tokens.fail(`Unknown register or latch ${name}.`);
            result.push(writeRegister(register, expression(tokens)));
          }
        } else {
          tokens.expect("=");
          if (tokens.take("choose")) {
            const { body, end } = chapterBody(lines, index); index = end;
            result.push(chapterChoose(tokens, body, name, (body, check) => parse(body, check, selectedOperands),
              step => validate([...result, step])));
          } else if (tokens.take("match")) {
            const { body, end } = chapterBody(lines, index); index = end;
            result.push(chapterMatch(tokens, body, name, symbols.catalogues, selectedOperands,
              (body, selected, check) => parse(body, check, selected), step => validate([...result, step])));
          } else if (tokens.take("iterate")) {
            tokens.expect("("); const count = expression(tokens); tokens.expect(","); const initial = expression(tokens);
            tokens.expect(")"); tokens.expect("{"); tokens.end();
            const { body, end } = chapterBody(lines, index); index = end;
            const last = body.pop() ?? tokens.fail("An iteration must end with return.");
            if (last.next !== "return") last.fail("An iteration must end with return.");
            const check = (steps: readonly Statement[]) => validate([...result, iterate(name, count, initial, steps, value(name))]);
            tokens.checked(() => check([]));
            const steps = parse(body, check, selectedOperands);
            last.expect("return"); const contents = expression(last); last.end();
            const iteration = iterate(name, count, initial, steps, contents);
            last.checked(() => validate([...result, iteration]));
            result.push(iteration);
          } else if (tokens.take("resolve")) {
            tokens.expect("("); const size = tokens.number();
            if (size !== 8 && size !== 16 && size !== 32) return tokens.fail("Operand size must be 8, 16, or 32.");
            tokens.expect(","); const mode = expression(tokens); tokens.expect(","); const code = expression(tokens); tokens.expect(")");
            result.push(resolveAddress(name, size, mode, code));
          } else if (tokens.next === "next" && tokens.peek(1) === "address") {
            tokens.expect("next"); tokens.expect("address"); result.push(readNextAddress(name));
          } else if (tokens.next === "pending" && (tokens.peek(1) === "register" || tokens.peek(1) === "operand")) {
            tokens.expect("pending");
            if (tokens.take("operand")) result.push(readPendingRegister(name, storedOperand(tokens)));
            else { tokens.expect("register"); result.push(readPendingRegister(name, tokens.lookup(registers, true))); }
          } else if (tokens.take("fetch")) result.push(tokens.take("word") ? fetchWord(name) : fetchByte(name));
          else if (tokens.next === "sample" && tokens.peek(1) === "edge") {
            tokens.expect("sample"); tokens.expect("edge"); result.push(sampleEdge(name));
          } else if (tokens.next === "sample" && tokens.peek(1) === "test") {
            tokens.expect("sample"); tokens.expect("test"); result.push(readTest(name));
          }
          else if (tokens.take("choice")) {
            const choice = tokens.lookup(choices, true); tokens.expect("=");
            result.push(testChoice(name, choice, tokens.choiceValue()));
          } else if (tokens.take("flag")) result.push(readFlag(name, tokens.lookup(flags, true)));
          else if (tokens.take("latch")) result.push(readLatch(name, tokens.lookup(latches, true)));
          else if (tokens.take("register")) result.push(readRegister(name, tokens.lookup(registers, true)));
          else if (tokens.take("array")) {
            const array = tokens.lookup(arrays, true); tokens.expect("[");
            result.push(readElement(name, array, expression(tokens))); tokens.expect("]");
          } else if (tokens.take("source")) {
            result.push(sourceRead(tokens, name));
          }
          else if (tokens.take("operand")) {
            const operand = tokens.lookup(selectedOperands);
            if (operand.kind === "unsupported") return tokens.fail("Unsupported operands cannot be selected.");
            result.push(operand.kind === "register" ? readRegister(name, operand.register) : readSource(name, operand.read));
          } else if (tokens.next === "program" && tokens.peek(1) === "memory") {
            tokens.expect("program"); tokens.expect("memory"); tokens.expect("(");
            result.push(readProgramMemory(name, expression(tokens))); tokens.expect(")");
          } else if ((tokens.next === "memory" || tokens.next === "port") && tokens.peek(1) === "(") {
            const memory = tokens.word() === "memory";
            tokens.expect("("); result.push(memory ? readMemory(name, address(tokens)) : readPort(name, expression(tokens))); tokens.expect(")");
          } else result.push(capture(name, expression(tokens)));
        }
      }
      tokens.end();
      tokens.checked(() => complete(result));
    }
    return result;
  }
  // Nested callbacks check unfinished blocks; only the outer parse advances the captured-value scope.
  const validator = statementValidator(cpu, "chapter", options.inputs);
  let completed = 0;
  const validate = (steps: readonly Statement[], append = false) => {
    const pending = steps.slice(completed);
    if (append) validator.append(pending);
    else validator.check(pending);
    if (options.effects) checkStateEffects(pending, options.effects);
    if (append) completed = steps.length;
  };
  return parse(lines, validate, operands, steps => validate(steps, true));
}

/** Whether a lifecycle binding needs byte memory after its effect contract has been checked. */
export function usesMemory(steps: readonly Statement[]): boolean {
  return steps.some(step => step.kind === "read-memory" || step.kind === "read-program-memory" || step.kind === "write-memory"
    || ((step.kind === "match" || step.kind === "dispatch") && step.cases.some(branch => usesMemory(branch.steps)))
    || (step.kind === "choose" && (usesMemory(step.yes.steps) || usesMemory(step.no.steps)))
    || (step.kind === "perform" && usesMemory(step.action.steps))
    || (step.kind === "read-source" && usesMemory(step.source.steps))
    || ((step.kind === "when" || step.kind === "iterate" || step.kind === "iterate-together") && usesMemory(step.steps)));
}
