import type { Cpu8080StepRecord } from "../../src/components/cpus/generated/8080-cpu.js";
import { checkUnsigned } from "../../src/components/validation.js";
import { create8080AltairPanel } from "../../src/machines/generated/8080/altair-panel.js";
import { checkMachineSnapshot } from "../../src/machines/snapshot.js";
import { createAltairMachinePanel } from "./altair-machine-panel.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";
import type { StateStorage } from "./named-state-storage.js";

type Machine = ReturnType<typeof create8080AltairPanel>;
type PortSample = { readonly port: number; readonly value: number };
export type PanelAction = "examine" | "examineNext" | "deposit" | "depositNext";
const activities = ["idle", "fetch", "input", "output", "store", "stack read", "stack write"] as const;
type Activity = typeof activities[number];

// Keep the walkthrough tied to the 28-byte program in the executable chapter.
const program = (() => {
  const { ram } = create8080AltairPanel();
  return Array.from({ length: 28 }, (_, address) => ram.read(address));
})();

interface AltairState {
  readonly version: 1;
  readonly machine: ReturnType<Machine["snapshot"]>;
  readonly low: number;
  readonly steps: number;
  readonly activity: Activity;
  readonly input: PortSample | null;
  readonly output: PortSample | null;
  readonly held: boolean;
}

function checkState(saved: AltairState) {
  checkMachineSnapshot(saved, ["version", "machine", "low", "steps", "activity", "input", "output", "held"]);
  checkUnsigned("Instruction count", saved.steps, Number.MAX_SAFE_INTEGER);
  checkUnsigned("Low switches", saved.low, 0xff);
  for (const sample of [saved.input, saved.output]) {
    if (sample === null) continue;
    checkMachineSnapshot(sample, ["port", "value"]);
    checkUnsigned("Port", sample.port, 0xff);
    checkUnsigned("Port value", sample.value, 0xff);
  }
  if (saved.version !== 1 || !activities.includes(saved.activity) || typeof saved.held !== "boolean"
    || (saved.held && !saved.output) || (saved.activity === "output" && !saved.held)
    || (saved.activity === "input" && !saved.input)) throw new Error("Invalid Altair panel state.");
}

/** Lamps observe completed transfers. Neither refreshing a view nor restoring it performs I/O. */
export function createAltairSession(initial: "program" | "blank" | AltairState = "program") {
  const saved = typeof initial === "string" ? undefined : initial;
  if (saved !== undefined) checkState(saved);
  const machine = create8080AltairPanel(saved?.machine);
  if (initial === "blank") program.forEach((_, address) => machine.ram.write(address, 0));
  let running = false, cpu = machine.cpu.snapshot();
  let steps = saved?.steps ?? 0, activity: Activity = saved?.activity ?? "idle";
  let input = saved?.input ? { ...saved.input } : null, output = saved?.output ? { ...saved.output } : null;
  let held = saved?.held ?? false;
  const panel = createAltairMachinePanel(machine, () => !running, saved?.low);

  function observe(record: Cpu8080StepRecord): Activity {
    const transfer = record.accesses.at(-1);
    if (!transfer || !record.instruction) return "idle";
    if (transfer.kind === "output") {
      output = { port: transfer.port, value: transfer.value };
      held = true;
      return "output";
    }
    if (transfer.kind === "input") {
      input = { port: transfer.port, value: transfer.value };
      return "input";
    }
    // PUSH/CALL/RST and POP/RET move SP and transfer data. XTHL exchanges
    // two bytes without moving SP. Untaken calls and returns only fetch.
    if (record.accesses.length > record.instruction.bytes.length
      && (record.before.sp !== cpu.sp || record.instruction.bytes[0] === 0xe3)) {
      return transfer.kind === "write" ? "stack write" : "stack read";
    }
    return transfer.kind === "write" ? "store" : "fetch";
  }

  return {
    get cpu() { return cpu; },
    get steps() { return steps; },
    get switches() { return panel.switches; },
    get ram() { return machine.ram; },
    get hasProgram() { return program.every((value, i) => machine.ram.read(i) === value); },
    get lights() {
      return {
        address: cpu.pc, data: held ? output!.value : panel.data, held, input, output,
        status: {
          MEMR: activity !== "idle", INP: activity === "input", M1: activity !== "idle",
          OUT: activity === "output", HLTA: cpu.halted, STACK: activity === "stack read" || activity === "stack write",
          WO: activity === "store" || activity === "stack write" || activity === "output",
          INTE: cpu.interruptEnabled, WAIT: !running,
        },
      };
    },
    setRunning(value: boolean) { running = value; },
    toggleSwitch: panel.toggleSwitch,
    control(action: PanelAction) {
      panel[action]();
      cpu = machine.cpu.snapshot();
      held = false;
      activity = "idle";
    },
    reset() {
      if (running) throw new Error("Stop before resetting the CPU.");
      cpu = machine.reset().after;
      activity = "idle"; input = output = null; held = false; steps = 0;
    },
    step() {
      if (cpu.halted) throw new Error("Reset to release HALT.");
      const record = machine.cpu.step();
      cpu = record.after;
      steps++;
      activity = observe(record);
      return record;
    },
    snapshot(): AltairState {
      if (running) throw new Error("Stop before saving the panel.");
      return { version: 1, machine: machine.snapshot(), low: panel.switches & 0xff, steps, activity,
        input: input && { ...input }, output: output && { ...output }, held };
    },
  };
}

export type AltairSession = ReturnType<typeof createAltairSession>;

export function altairCheckpoints(storage: () => StateStorage) {
  return namedCheckpoints<AltairState>(storage, "dromaios:altair:checkpoint:1",
    state => compressCheckpoint(JSON.stringify(state)), async text => {
      const json = await expandCheckpoint(text, 300_000);
      if (json.length > 300_000) throw new Error("Altair checkpoint is too large.");
      const state: AltairState = JSON.parse(json);
      checkState(state);
      return state;
    });
}
