import type { RomCheckpoint, RomWalkthrough } from "./rom-guide.js";
import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import type { InstructionCatalogue } from "./apple2-explorer.js";
import type { createApple2Session } from "./apple2-session.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];
export interface SoftwareBytes { readonly address: number; readonly bytes: readonly number[] }
export interface SoftwareInspection { readonly label: string; readonly address: number; readonly space: "ram" | "lc-upper" }
export interface SoftwareCheckpoint extends RomCheckpoint {
  readonly bytes: readonly number[];
  readonly when: readonly SoftwareBytes[];
  readonly inspect: readonly SoftwareInspection[];
  readonly limit: number;
  readonly after?: { readonly pc: number; readonly access: { readonly kind: "read" | "write"; readonly address: number; readonly value: number } };
  readonly pixel?: readonly [x: number, y: number];
}
export interface SoftwareWalkthrough extends Omit<RomWalkthrough, "steps"> {
  readonly requires: readonly SoftwareBytes[];
  readonly steps: readonly SoftwareCheckpoint[];
}

/** Loaded code identifies the supported game build even after its saved disk has changed. */
export function softwareWalkthroughAvailable(machine: Machine | undefined, tour: SoftwareWalkthrough): boolean {
  return !!machine && tour.requires.every(check => matchesBytes(machine, check));
}

function matchesBytes(machine: Machine, check: SoftwareBytes): boolean {
  return check.bytes.every((byte, i) => machine.ram.read(check.address + i) === byte);
}

/** Some stops require the completed instruction and its data transfer. The debugger checks the live PC separately. */
export function softwareCheckpointMatches(machine: Machine | undefined, step: SoftwareCheckpoint,
  record?: Cpu6502StepRecord, instructions?: InstructionCatalogue): boolean {
  const pc = parseInt(step.address, 16);
  if (!machine || !matchesBytes(machine, { address: pc, bytes: step.bytes }) || !step.when.every(check => matchesBytes(machine, check))) return false;
  if (!step.after) return true;
  if (record?.outcome !== "executed" || record.before.pc !== pc || record.after.pc !== step.after.pc) return false;
  const expected = step.after.access, roles = instructions?.[record.instruction.bytes[0]!]?.accesses;
  return record.accesses.some((access, i) => roles?.[i] === expected.kind && access.kind === expected.kind
    && access.address === expected.address && access.value === expected.value);
}

/** Memory links follow the visible bank without operating a guest soft switch. */
export function softwareInspectionAvailable(machine: Machine | undefined, inspection: SoftwareInspection): boolean {
  return !!machine && (inspection.space === "ram" || machine.language.ramRead());
}
