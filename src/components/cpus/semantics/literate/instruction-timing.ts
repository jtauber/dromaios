import type { Statement, ValueSource } from "../model.ts";
import type { ChapterTokens } from "./document.ts";

export type OfferTiming = Readonly<Record<string, number | { readonly view: string }>>;

/** Accepted-entry costs are constants or pure state views, sampled before entry effects. */
export function chapterOfferTiming(tokens: ChapterTokens, entries: readonly { readonly source: string }[],
  views: ReadonlyMap<string, ValueSource>): OfferTiming {
  tokens.expect("offers");
  const offers: Record<string, number | { readonly view: string }> = {};
  do {
    const source = tokens.quoted();
    if (!entries.some(entry => entry.source === source) || Object.hasOwn(offers, source)) tokens.fail("Expected a distinct declared interrupt source.");
    if (tokens.take("view")) {
      const name = tokens.word(), view = views.get(name) ?? tokens.fail(`Unknown timing view ${name}.`);
      if (view.type !== 16) tokens.fail("Timing views must return 16-bit clock costs.");
      offers[source] = { view: name };
    } else {
      const clocks = tokens.number();
      if (!Number.isInteger(clocks) || clocks < 1 || clocks > 65535) tokens.fail("Clock costs must be positive 16-bit integers.");
      offers[source] = clocks;
    }
  } while (tokens.take(","));
  tokens.end();
  if (entries.some(entry => !Object.hasOwn(offers, entry.source))) tokens.fail("Timing needs every interrupt offer.");
  return offers;
}

/** A complete base precedes every effect; sources can add addressing costs, never replace it. */
export function checkInstructionTiming(steps: readonly Statement[]): void {
  const first = steps[0];
  if (first?.kind !== "report-clocks" || first.available) throw new Error("Timed families must start with unconditional clocks.");
  const check = (steps: readonly Statement[]): void => {
    for (const step of steps) switch (step.kind) {
      case "report-clocks": throw new Error("A family reports base clocks exactly once, before all other statements.");
      case "read-source": check(step.source.steps); break;
      case "perform": check(step.action.steps); break;
      case "choose": check(step.yes.steps); check(step.no.steps); break;
      case "when": case "iterate": case "iterate-together": check(step.steps); break;
      case "dispatch": case "match": for (const branch of step.cases) check(branch.steps); break;
    }
  };
  check(steps.slice(1));
}

export function generateOfferTiming(offers: OfferTiming): string {
  return `{ ${Object.entries(offers).map(([source, cost]) =>
    `${JSON.stringify(source)}: ${typeof cost === "number" ? cost : `views[${JSON.stringify(cost.view)}]`}`).join(", ")} }`;
}
