/** A supported instruction can still be outside the declared instruction-clock model. */
export class InstructionTimingUnavailable extends Error {
  readonly address: number | undefined;
  readonly bytes: readonly number[];

  constructor(cpu: string, address: number | undefined, bytes: readonly number[]) {
    const location = address === undefined ? "for supplied instruction" : `at $${address.toString(16).toUpperCase()}`;
    super(`${cpu} instruction timing unavailable ${location}.`);
    this.name = "InstructionTimingUnavailable";
    this.address = address;
    this.bytes = [...bytes];
  }
}

/** One completed instruction, including any optional addressing or control-flow costs. */
export class InstructionClocks {
  clocks = 0;

  readonly report = (clocks: number | undefined, additional = false): void => {
    if (clocks === undefined || !Number.isInteger(clocks) || clocks < (additional ? 0 : 1) || clocks > 65535) {
      throw new RangeError("Instruction clocks must be a positive 16-bit integer; additions may be zero.");
    }
    if (additional && this.clocks === 0) throw new Error("Additional clocks require an initial instruction cost.");
    this.clocks = (additional ? this.clocks : 0) + clocks;
  };
}

/** Sample a chapter's entry cost only after the request passes its gates. */
export function interruptClocks(cost: number | (() => number)): number {
  const clocks = typeof cost === "number" ? cost : cost();
  if (!Number.isInteger(clocks) || clocks < 1 || clocks > 65535) {
    throw new RangeError("Interrupt clocks must be a positive 16-bit integer.");
  }
  return clocks;
}
