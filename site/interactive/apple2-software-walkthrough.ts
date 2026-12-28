import type { RomCheckpoint, RomWalkthrough } from "./rom-guide.js";
import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import type { InstructionCatalogue } from "./apple2-explorer.js";
import type { createApple2Session } from "./apple2-session.js";
import { apple2DebugLocation } from "./apple2-debugger.js";
import { apple2StorageReader } from "./apple2-inspection.js";
import { apple2Directory } from "./apple2-file-stops.js";
import { prodosFileLocation } from "./prodos-catalogue.js";

type Machine = ReturnType<typeof createApple2Session>["machine"];
export interface SoftwareBytes { readonly address: number; readonly bytes: readonly number[] }
export type SoftwareInspection = { readonly label: string; readonly address: number } &
  ({ readonly space: "ram" | "lc-bank1" | "lc-upper" } | { readonly space: "prodos"; readonly file: string });
export interface SoftwareCheckpoint extends RomCheckpoint {
  readonly space?: "rom" | "lc-bank1" | "lc-bank2" | "lc-upper";
  readonly bytes: readonly number[];
  readonly when: readonly SoftwareBytes[];
  readonly inspect: readonly SoftwareInspection[];
  readonly limit: number;
  readonly key?: string | readonly string[];
  readonly monitor?: boolean;
  readonly shifted?: number;
  readonly after?: { readonly pc: number; readonly access: { readonly kind: "read" | "write"; readonly address: number; readonly value: number } };
  readonly pixel?: readonly [x: number, y: number];
}
export interface SoftwareWalkthrough extends Omit<RomWalkthrough, "steps"> {
  readonly requires: readonly (SoftwareBytes | { readonly diskOffset: number; readonly bytes: readonly number[] })[];
  readonly steps: readonly SoftwareCheckpoint[];
}

/** A disk signature can identify a boot tour before its code reaches RAM. */
export function softwareWalkthroughAvailable(machine: Machine | undefined, tour: SoftwareWalkthrough): boolean {
  return !!machine && tour.requires.every(check => {
    if ("address" in check) return matchesBytes(machine, check);
    const image = machine.disk.inspectMedium()?.snapshot();
    return !!image && check.bytes.every((byte, i) => image[check.diskOffset + i] === byte);
  });
}

function matchesBytes(machine: Machine, check: SoftwareBytes): boolean {
  return check.bytes.every((byte, i) => machine.ram.read(check.address + i) === byte);
}

/** Some stops require the completed instruction and its data transfer. The debugger checks the live PC separately. */
export function softwareCheckpointMatches(machine: Machine | undefined, step: SoftwareCheckpoint,
  record?: Cpu6502StepRecord, instructions?: InstructionCatalogue): boolean {
  const pc = parseInt(step.address, 16);
  if (!machine || !step.when.every(check => matchesBytes(machine, check))) return false;
  if (step.space) {
    if (apple2DebugLocation(machine, pc).space !== step.space) return false;
    const read = apple2StorageReader(machine);
    if (!step.bytes.every((byte, i) => read(pc + i) === byte)) return false;
  } else if (!matchesBytes(machine, { address: pc, bytes: step.bytes })) return false;
  if (step.shifted && machine.disk.snapshot().shifted?.length !== step.shifted) return false;
  if (!step.after) return true;
  if (record?.outcome !== "executed" || record.before.pc !== pc || record.after.pc !== step.after.pc) return false;
  const expected = step.after.access, roles = instructions?.[record.instruction.bytes[0]!]?.accesses;
  return record.accesses.some((access, i) => roles?.[i] === expected.kind && access.kind === expected.kind
    && access.address === expected.address && access.value === expected.value);
}

// Resolve by path against the current immutable snapshot. The user can exchange
// disks between selecting a step and following its links.
export function softwareDiskLocation(machine: Machine | undefined, path: string, offset: number) {
  const image = machine?.disk.inspectMedium()?.snapshot();
  if (!image) return undefined;
  const file = apple2Directory(image).volume?.files.find(item => item.path === path);
  return file && prodosFileLocation(file, offset);
}

export function softwareInspectionAvailable(machine: Machine | undefined, inspection: SoftwareInspection): boolean {
  if (inspection.space === "prodos") return !!softwareDiskLocation(machine, inspection.file, inspection.address);
  return !!machine && apple2DebugLocation(machine, inspection.address).space === inspection.space;
}
