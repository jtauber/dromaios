/** A mapped instruction boundary. Space names belong to the machine adapter. */
export interface DebugLocation {
  readonly address: number;
  readonly space: string;
  /** Interrupt entry and idle cycles have a PC, but no instruction fetch. */
  readonly fetch?: boolean;
}
export interface RegisterCondition { readonly register: string; readonly value: number }
export interface InstructionBreakpoint {
  readonly address: number;
  readonly space?: string;
  readonly enabled: boolean;
  readonly condition?: RegisterCondition;
}
// Pulling PC through a chosen stack can return from either kind of observed frame.
export type StackFlow = "call" | "return" | "interrupt" | "interrupt-return" | "stack-return";
export interface DebugStep {
  readonly before: DebugLocation;
  readonly after: DebugLocation;
  readonly stackBefore: number;
  readonly stackRegister?: string;
  readonly stackAfter: number;
  readonly flow?: StackFlow;
  readonly returnAddress: number;
  /** Optional exact return identity and adapter-defined frame format (for example, near/far). */
  readonly returnSpace?: string;
  readonly frameType?: string;
  readonly resetsStack: boolean;
}
export interface DebugStop {
  readonly kind: "breakpoint" | "watchpoint" | "event" | "step" | "over" | "out" | "target" | "limit" | "pause" | "error" | "tracking-lost";
  readonly location: DebugLocation;
  readonly detail?: string;
  readonly condition?: RegisterCondition;
}
export interface ObservedFrame {
  readonly id: number;
  readonly kind: "call" | "interrupt";
  readonly caller: DebugLocation;
  readonly entry: DebugLocation;
  readonly returnAddress: number;
  /** Optional exact return identity and adapter-defined frame format (for example, near/far). */
  readonly returnSpace?: string;
  readonly frameType?: string;
  readonly stack: number;
  readonly stackRegister?: string;
}
export interface RunToOptions { readonly limit?: number; readonly when?: () => boolean }
type Plan = { readonly kind: "until"; readonly boundary: (at: DebugLocation) => string | undefined; readonly completion: "step" | "over" | "out" }
  | { readonly kind: "step" } | { readonly kind: "over"; frame?: number; readonly observeFirst?: boolean }
  | { readonly kind: "out"; readonly frame: number } | { readonly kind: "target"; readonly address: number; readonly space?: string; readonly when?: () => boolean };
const sameLocation = (a: DebugLocation, b: DebugLocation) => a.address === b.address && a.space === b.space;
const matches = (point: { readonly address: number; readonly space?: string }, location: DebugLocation) =>
  point.address === location.address && (point.space === undefined || point.space === location.space);

/** Execution policy only: no CPU, memory, scheduling, storage, labels, or DOM access. */
export function createInstructionDebugger(budget = 2_000_000, readRegister?: (name: string) => number | undefined) {
  if (!Number.isSafeInteger(budget) || budget < 1) throw new RangeError("The instruction limit must be positive.");
  let breakpoints: readonly InstructionBreakpoint[] = [], plan: Plan | undefined, stop: DebugStop | undefined;
  let skip: DebugLocation | undefined, completed = false, remaining = budget, nextFrame = 0;
  const frames: ObservedFrame[] = [];
  let trackingNote: string | undefined;
  function finish(kind: DebugStop["kind"], location: DebugLocation, detail?: string, condition?: RegisterCondition): void {
    stop = { kind, location, ...(detail && { detail }), ...(condition && { condition }) };
    plan = undefined; skip = undefined; completed = false;
  }
  function start(location: DebugLocation, request?: Plan, crossCurrent = false): void {
    // Continue crosses the breakpoint that stopped us once; a loop back stops again.
    skip = crossCurrent || stop?.kind === "breakpoint" && sameLocation(stop.location, location) ? location : undefined;
    stop = undefined; plan = request; completed = false; remaining = budget;
  }
  function loseTracking(location: DebugLocation, detail: string): void {
    frames.length = 0; trackingNote = detail;
    if (plan?.kind === "out" || plan?.kind === "over" && plan.frame !== undefined) finish("tracking-lost", location, detail);
  }
  function observeBoundary(flow?: StackFlow): void {
    stop = undefined;
    if (plan) remaining--;
    if (plan?.kind === "step" || plan?.kind === "over" && plan.observeFirst && plan.frame === undefined
      && flow !== "call" && flow !== "interrupt") completed = true;
  }
  return {
    get breakpoints() { return breakpoints; },
    get stop() { return stop; },
    get request() { return plan?.kind === "until" && plan.completion !== "step" ? plan.completion : plan?.kind; },
    get canStepOut() { return frames.length > 0; },
    get frames(): readonly ObservedFrame[] { return frames.map(frame => ({ ...frame, caller: { ...frame.caller }, entry: { ...frame.entry } })); },
    get trackingNote() { return trackingNote; },
    setBreakpoints(values: readonly InstructionBreakpoint[]): void {
      breakpoints = values.map(point => ({ ...point, ...(point.condition && { condition: { ...point.condition } }) }));
    },
    run(location: DebugLocation): void { start(location); },
    step(location: DebugLocation): void { start(location, { kind: "step" }, true); },
    over(location: DebugLocation, flow?: StackFlow): void { start(location, { kind: flow === "call" ? "over" : "step" }, true); },
    /** Select the frame from the actual next boundary, including an interrupt that preempts a call. */
    overBoundary(location: DebugLocation): void { start(location, { kind: "over", observeFirst: true }, true); },
    out(location: DebugLocation): void {
      const frame = frames.at(-1);
      if (!frame) throw new Error("No observed caller. Step into a call before using Step out.");
      start(location, { kind: "out", frame: frame.id }, true);
    },
    /** Advance at least one instruction, then stop at a boundary identified by the machine's software. */
    stepUntil(location: DebugLocation, boundary: (at: DebugLocation) => string | undefined, completion: "step" | "over" | "out" = "step"): void {
      start(location, { kind: "until", boundary, completion }, true);
    },
    runTo(location: DebugLocation, address: number, space?: string, { limit = budget, when }: RunToOptions = {}): void {
      if (!Number.isSafeInteger(address) || address < 0) throw new RangeError("The target address must be a non-negative safe integer.");
      if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("The instruction limit must be positive.");
      start(location, { kind: "target", address, space, when });
      remaining = limit;
    },
    pause(location: DebugLocation, detail?: string): void { finish("pause", location, detail); },
    watchpoint(location: DebugLocation, detail: string): void { finish("watchpoint", location, detail); },
    event(location: DebugLocation, detail: string): void { finish("event", location, detail); },
    fail(location: DebugLocation, detail: string): void { frames.length = 0; trackingNote = "Execution failed; earlier callers are no longer tracked."; finish("error", location, detail); },
    reset(): void { frames.length = 0; trackingNote = undefined; plan = undefined; stop = undefined; skip = undefined; completed = false; },
    beforeStep(current: DebugLocation | (() => DebugLocation), softwareBreakpoint?: (at: DebugLocation) => string | undefined): boolean {
      if (stop) return true;
      if (!plan && !breakpoints.length && !softwareBreakpoint) { skip = undefined; return false; }
      const location = typeof current === "function" ? current() : current;
      const bypass = skip !== undefined && sameLocation(skip, location); skip = undefined;
      if (!bypass && location.fetch !== false) {
        const hit = breakpoints.find(point => point.enabled && matches(point, location)
          && (!point.condition || readRegister?.(point.condition.register) === point.condition.value));
        if (hit) { finish("breakpoint", location, undefined, hit.condition); return true; }
        const detail = softwareBreakpoint?.(location);
        if (detail !== undefined) { finish("breakpoint", location, detail); return true; }
      }
      if (plan?.kind === "target" && matches(plan, location) && (plan.when?.() ?? true)) finish("target", location);
      else if (plan?.kind === "until") {
        if (remaining < budget) {
          const detail = plan.boundary(location);
          if (detail !== undefined) finish(plan.completion, location, detail);
        }
      } else if (completed && plan) finish(plan.kind, location);
      if (plan && remaining === 0) finish("limit", location);
      return stop !== undefined;
    },
    /** Count an ordinary boundary without constructing a stack observation. */
    observeBoundary,
    loseTracking,
    observe(step: DebugStep): void {
      // Called for every successful instruction, including manual Step and ordinary Run.
      observeBoundary(step.flow);
      if (step.resetsStack) loseTracking(step.after, "The program replaced the stack pointer; the caller is no longer known.");
      if (step.flow === "call" || step.flow === "interrupt") {
        if (frames.length === 128) loseTracking(step.after, "The observed call history reached its limit.");
        const frame = { id: nextFrame++, kind: step.flow, caller: { ...step.before }, entry: { ...step.after },
          returnAddress: step.returnAddress, ...(step.returnSpace !== undefined && { returnSpace: step.returnSpace }),
          ...(step.frameType !== undefined && { frameType: step.frameType }), stack: step.stackBefore, ...(step.stackRegister && { stackRegister: step.stackRegister }) };
        frames.push(frame);
        if (plan?.kind === "over" && plan.frame === undefined) plan.frame = frame.id;
      } else if (step.flow === "return" || step.flow === "interrupt-return" || step.flow === "stack-return") {
        const frame = frames.at(-1), kind = step.flow === "return" ? "call" : "interrupt";
        if (frame && (step.flow === "stack-return" || frame.kind === kind) && frame.stackRegister === step.stackRegister
          && frame.stack === step.stackAfter && frame.returnAddress === step.after.address
          && (frame.returnSpace === undefined || frame.returnSpace === step.after.space) && frame.frameType === step.frameType) {
          frames.pop();
          if ((plan?.kind === "over" || plan?.kind === "out") && plan.frame === frame.id) completed = true;
        } else loseTracking(step.after, "The return did not match the observed caller; the program may have changed its return address or stack.");
      }
    },
  };
}

/** A malformed condition must never turn a saved breakpoint into an unconditional stop. */
export function decodeInstructionBreakpoints(saved: string | null,
  spaces: readonly string[] | ((space: string, address: number) => boolean), maximumAddress: number,
  acceptsCondition?: (condition: RegisterCondition) => boolean): readonly InstructionBreakpoint[] {
  const acceptsSpace = typeof spaces === "function" ? spaces : (space: string) => spaces.includes(space);
  try {
    const values: unknown = JSON.parse(saved ?? "[]");
    if (!Array.isArray(values) || values.length > 64) return [];
    const seen = new Set<string>();
    return values.filter((value): value is InstructionBreakpoint => {
      if (!value || typeof value !== "object" || !Number.isSafeInteger(value.address) || value.address < 0 || value.address > maximumAddress
        || typeof value.enabled !== "boolean" || value.space !== undefined
          && (typeof value.space !== "string" || !acceptsSpace(value.space, value.address))) return false;
      const condition = value.condition;
      if (condition !== undefined && (!condition || typeof condition.register !== "string"
        || !Number.isSafeInteger(condition.value) || !acceptsCondition?.(condition))) return false;
      const key = `${value.address}:${value.space ?? ""}`;
      if (seen.has(key)) return false;
      seen.add(key); return true;
    }).map(({ address, space, enabled, condition }) => ({
      address, ...(space !== undefined && { space }), enabled,
      ...(condition && { condition: { register: condition.register, value: condition.value } }),
    }));
  } catch { return []; }
}
