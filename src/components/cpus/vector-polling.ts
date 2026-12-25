/** One-based clocks within the current instruction or entry, excluding board wait states. */
export type VectorSampler<Source extends string> = (clock: number) => Readonly<Record<Source, boolean>>;

export type PollRule = "vector only" | "updated mask" | {
  readonly at: number;
  readonly additional?: { readonly at: number; readonly clocks: number };
};

export interface VectorPolling<Source extends string> {
  readonly level: Source;
  readonly edge: Source;
  readonly redirect: number;
  readonly rules: Readonly<Partial<Record<number, PollRule>>>;
  readonly masked: () => boolean;
}

/** Polls belong to the instruction. A recognised request survives until the separate entry. */
export function vectorPolling<Source extends string>(policy: VectorPolling<Source>, initial?: Source) {
  const { level, edge } = policy;
  if (initial !== undefined && initial !== level && initial !== edge) throw new RangeError("Invalid pending interrupt.");
  let pending = initial;
  const redirect = (sample: VectorSampler<Source>) => sample(policy.redirect)[edge];
  return {
    redirect,
    get pending() { return pending; },
    clear() { pending = undefined; },
    poll(opcode: number, clocks: number, oldMask: boolean, sample: VectorSampler<Source>) {
      const rule = policy.rules[opcode];
      if (rule === "vector only") return;
      const masked = rule === "updated mask" ? policy.masked() : oldMask;
      const observe = (clock: number) => {
        if (clock < 1 || clock >= clocks) throw new RangeError("Interrupt poll must precede the last clock.");
        const lines = sample(clock);
        if (lines[edge]) pending = edge;
        else if (!masked && lines[level] && pending === undefined) pending = level;
      };
      if (typeof rule === "object") {
        observe(rule.at);
        if (rule.additional?.clocks === clocks) observe(rule.additional.at);
      } else observe(clocks - 1);
    },
    // An edge can still redirect a recognised level request before the vector is read.
    select(sample: VectorSampler<Source>): Source | undefined {
      if (pending === level && redirect(sample)) return edge;
      return pending;
    },
  };
}
