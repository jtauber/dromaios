import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { families } from "../../src/components/cpus/semantics/generated/6502.js";
import { instructionCatalogue6502 } from "../../site/6502-instruction-catalogue.js";
import { apple2WalkthroughInput, type createApple2Session } from "../../site/interactive/apple2-session.js";
import { softwareCheckpointMatches, softwareWalkthroughAvailable, type SoftwareCheckpoint, type SoftwareWalkthrough } from "../../site/interactive/apple2-software-walkthrough.js";

export function record(path: string) {
  const source = readFileSync(path, "utf8");
  const match = source.match(/^```json\n([\s\S]*?)^```$/m);
  assert.ok(match, path);
  const data = JSON.parse(match[1]!);
  const listing = source.match(/^```monitor\n([\s\S]*?)^```$/m);
  if (listing) {
    const commands = listing[1]!.split("\n").map(line => line.split(";")[0]!.trim()).filter(Boolean);
    for (const tour of data.walkthroughs) {
      for (const step of tour.steps) if (step.monitor) step.key = commands.map(line => line + "\n");
    }
  }
  return data;
}

export function file(name: string, bytes = new Uint8Array(readFileSync(name))) {
  return { name, size: bytes.length, async arrayBuffer() { return bytes.buffer; } };
}

type Signature = SoftwareWalkthrough["requires"][number] & Pick<SoftwareCheckpoint, "space">;
export interface SoftwareGuide {
  stops: Record<string, Signature>;
  walkthroughs: {
    id: string; title: string; setup: string; requires: string[];
    steps: (Omit<SoftwareCheckpoint, "bytes" | "address"> & { stop: string })[];
  }[];
}

/** Resolve the same named stops as the site without requiring a site build. */
export function softwareTour(guide: SoftwareGuide, id: string): SoftwareWalkthrough {
  const route = guide.walkthroughs.find(t => t.id === id);
  assert.ok(route, id);
  function signature(key: string) {
    const value = guide.stops[key.slice("stops.".length)];
    assert.ok(value, key);
    return value;
  }
  return { ...route, requires: route.requires.map(signature), steps: route.steps.map(step => {
    const target = signature(step.stop);
    assert.ok("address" in target);
    return { ...step, ...target, address: target.address.toString(16) };
  }) };
}

const instructions = instructionCatalogue6502(Object.values(families).flat());

/** Follow the lab's key queue, memory mapping and completed instruction accesses. */
export function runSoftwareStep(session: ReturnType<typeof createApple2Session>, route: SoftwareWalkthrough,
  step: SoftwareCheckpoint, speaker?: (pc: number) => void) {
  const { machine } = session;
  assert.ok(softwareWalkthroughAvailable(machine, route), route.id);
  const target = step.after?.pc ?? parseInt(step.address, 16);
  if (machine.cpu.snapshot().pc === target) {
    assert.equal(softwareCheckpointMatches(machine, step), false, `Already at ${step.title} before running`);
  }
  if (step.key) session.send(apple2WalkthroughInput(step.key));
  for (let i = 0; i < step.limit; i++) {
    const result = session.step();
    if (result.outcome !== "executed") assert.fail(step.title);
    if (speaker && result.accesses.some(a => a.address === 0xc030)) speaker(result.before.pc);
    if (result.after.pc === target && softwareCheckpointMatches(machine, step, result, instructions)) {
      assert.equal(session.pendingInput, 0);
      return;
    }
  }
  assert.fail(`Missed ${step.title} at $${step.address}`);
}
