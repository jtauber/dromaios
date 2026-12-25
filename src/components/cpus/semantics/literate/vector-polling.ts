import type { OpcodeEntry } from "../../opcodes.ts";
import type { PollRule, VectorPolling } from "../../vector-polling.ts";
import type { ChapterTokens } from "./document.ts";
import type { OfferTiming } from "./instruction-timing.ts";
import type { VectorEntry } from "./vector-execution.ts";

export type ChapterPolling = Omit<VectorPolling<string>, "masked"> & { readonly mask: string };

/** Resolve source roles and family names here, so the runtime needs no chip-specific names or encodings. */
export function chapterPolling(header: ChapterTokens, lines: readonly ChapterTokens[], entries: readonly VectorEntry[],
  timing: OfferTiming, families: ReadonlyMap<string, readonly OpcodeEntry<unknown>[]>): ChapterPolling {
  const clock = (tokens: ChapterTokens) => {
    const value = tokens.number();
    if (!Number.isInteger(value) || value < 1 || value > 65535) tokens.fail("Expected a positive 16-bit clock number.");
    return value;
  };
  const rules: Record<number, PollRule> = {};
  let level: string | undefined, mask: string | undefined, edge: string | undefined, redirect: number | undefined;
  for (const tokens of lines) {
    if (tokens.take("family")) {
      const opcodes = tokens.lookup(families);
      let rule: PollRule;
      if (tokens.take("vector")) { tokens.expect("only"); rule = "vector only"; }
      else if (tokens.take("updated")) { tokens.expect("mask"); rule = "updated mask"; }
      else {
        tokens.expect("at");
        const at = clock(tokens);
        if (tokens.take(",")) {
          const second = clock(tokens);
          tokens.expect("when"); tokens.expect("clocks");
          const clocks = clock(tokens);
          if (at >= second || second >= clocks) tokens.fail("Poll clocks must increase and precede the last clock.");
          rule = { at, additional: { at: second, clocks } };
        } else rule = { at };
      }
      for (const [opcode] of opcodes) {
        if (rules[opcode] !== undefined) tokens.fail("Duplicate family poll rule.");
        rules[opcode] = rule;
      }
    } else {
      const isLevel = tokens.take("level");
      if (!isLevel) tokens.expect("edge");
      const source = tokens.word();
      const entry = entries.find(candidate => candidate.source === source) ?? tokens.fail(`Unknown interrupt source ${source}.`);
      if (isLevel) {
        if (level !== undefined || entry.gate?.kind !== "mask") return tokens.fail("Polling requires one flag-masked level source.");
        level = source; mask = entry.gate.field;
      } else {
        if (edge !== undefined || entry.gate) tokens.fail("Polling requires one unconditional edge source.");
        edge = source;
        tokens.expect("redirect"); tokens.expect("at"); redirect = clock(tokens);
        for (const cost of Object.values(timing)) {
          if (typeof cost !== "number" || redirect >= cost) tokens.fail("Redirection must precede the end of both fixed entry costs.");
        }
      }
    }
    tokens.end();
  }
  if (!level || !mask || !edge || !redirect || entries.length !== 2) return header.fail("Polling needs exactly one level and one edge source.");
  return { level, mask, edge, redirect, rules };
}
