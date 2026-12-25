import type { Cpu8080Snapshot } from "../../src/components/cpus/generated/8080-cpu.js";
import { createAltairDebugger, type AltairStop } from "./altair-debugger.js";
import { altairCheckpoints, createAltairSession, type AltairSession, type PanelAction } from "./altair-session.js";
import { altairLayout } from "./altair-workspace.js";
import { createBytePoints } from "./byte-points.js";
import { createCheckpointView } from "./checkpoint-view.js";
import { debuggerStatus } from "./debugger-status.js";
import { createExecutionController } from "./execution-controller.js";
import { hex } from "./hex.js";
import { mountInspectorWorkspace } from "./inspector-workspace.js";
import { renderLamps } from "./lamp-bank.js";
import { createMemoryInspector } from "./memory-inspector.js";
import { captureMemory } from "./memory-window.js";
import { createRefreshCadence } from "./refresh-cadence.js";
import { registerFields } from "./register-fields.js";
import { createZ80Code } from "./z80-inspectors.js";

for (const root of document.querySelectorAll<HTMLElement>("[data-altair-laboratory]")) mountAltair(root);

function mountAltair(root: HTMLElement) {
  const at = (name: string) => root.querySelector<HTMLElement>(`[data-${name}]`)!;
  const button = (name: string) => root.querySelector<HTMLButtonElement>(`[data-${name}]`)!;
  const buttons = (name: string) => [...root.querySelectorAll<HTMLButtonElement>(`[data-${name}]`)];
  const panels = [...root.querySelectorAll<HTMLElement>("[data-workspace-panel]")];
  const panel = (id: string) => panels.find(item => item.dataset.workspacePanel === id)!;
  const stops: AltairStop[] = JSON.parse(at("stops").textContent!);
  const switches = buttons("switch"), controls = buttons("control"), destinations = buttons("stop");
  const statuses = [...root.querySelectorAll<HTMLElement>("[data-status]")];
  const run = button("run"), pause = button("pause"), step = button("step"), reset = button("reset");
  const load = button("load"), blank = button("blank");

  let session = createAltairSession();
  let message = "Kill the Bit is ready at $0000. Run to play, or choose First output.";
  const debug = createAltairDebugger(() => session);
  const execution = createExecutionController({
    canStep: () => !session.cpu.halted && !debug.stop,
    pauseBeforeStep: debug.beforeStep,
    step() {
      const record = session.step();
      debug.observe(record);
      return record;
    },
    schedule(callback, delay) {
      const timer = window.setTimeout(callback, delay);
      return () => clearTimeout(timer);
    },
    batchSize: 10_000, batchTimeMs: 8,
    onChange() {
      session.setRunning(execution.running);
      refresh();
    },
  });
  execution.setDelay(10);

  const checkpoints = createCheckpointView(panel("states"), altairCheckpoints(() => localStorage), {
    capture: () => session.snapshot(),
    restore: saved => replace(createAltairSession(saved), "Checkpoint restored. Switches and output lights are live."),
    refresh,
  });
  const registers = registerFields<Cpu8080Snapshot>(panel("registers"));
  for (const key of ["pc", "sp", "a", "b", "c", "bc", "d", "e", "de", "h", "l", "hl"] as const) {
    registers.field(key.toUpperCase(), cpu => cpu[key], key.length === 2 ? 4 : 2);
  }
  for (const key of ["s", "z", "ac", "p", "cy"] as const) {
    registers.field(key.toUpperCase(), cpu => Number(cpu.flags[key]), 1, true);
  }
  const memory = createMemoryInspector(panel("memory"), "dromaios:altair:memory", () => {
    code.moved(); points.refresh();
  }, { initialAddress: 0, selectOnClick: true });
  const points = createBytePoints(root, debug, memory, () => { code.draw(); points.refresh(); }, "altair", 0);
  const code = createZ80Code(panel("code"), JSON.parse(at("instructions").textContent!), memory, points.breaks,
    "HALT · Reset to restart");
  const { updates } = mountInspectorWorkspace(root, panels, {
    machine: "altair", storageKey: "dromaios:workspace:altair:1", defaults: altairLayout,
    controls: new Map([["memory", memory.controls], ["code", code.controls]]), refresh,
  });
  const cadence = createRefreshCadence(80);

  function showLights() {
    const { address, data, status, held, input, output } = session.lights;
    renderLamps(at("address-lights"), address);
    renderLamps(at("data-lights"), data);
    at("address").textContent = hex(address, 4);
    at("data").textContent = hex(data, 2);
    at("sense").textContent = hex(session.switches >>> 8, 2);
    at("low").textContent = hex(session.switches & 255, 2);
    at("source").textContent = held ? "Data · held OUT" : "Data · RAM at PC";
    at("input").textContent = input ? `IN ${hex(input.port, 2)} → ${hex(input.value, 2)}` : "IN —";
    at("output").textContent = output ? `OUT ${hex(output.port, 2)} ← ${hex(output.value, 2)}` : "OUT —";
    for (const lamp of statuses) {
      const lit = status[lamp.dataset.status as keyof typeof status];
      lamp.toggleAttribute("data-on", lit);
      lamp.setAttribute("aria-label", lamp.title + (lit ? " on" : " off"));
    }
    for (const item of switches) {
      item.setAttribute("aria-pressed", String(!!(session.switches & (1 << Number(item.dataset.switch)))));
    }
  }

  function refresh(requested?: string) {
    const { running, error, records } = execution;
    const starting = running && pause.disabled;
    if (!requested && !starting && !cadence.due(performance.now(), running)) return;
    const { cpu } = session, busy = checkpoints.busy, stopped = !running && !busy;
    const runnable = stopped && !cpu.halted && !error;
    pause.disabled = !running;
    run.disabled = step.disabled = !runnable;
    const walkthrough = session.hasProgram;
    for (const item of destinations) item.disabled = !runnable || !walkthrough;
    at("program-hint").hidden = walkthrough;
    for (const item of [reset, load, blank, ...controls]) item.disabled = !stopped;
    for (const item of switches) item.disabled = busy;
    checkpoints.refresh(stopped, stopped);
    showLights();
    const state = cpu.halted ? "Halted" : running ? "Running" : "Stopped";
    at("machine-status").textContent = `${state} · ${session.steps.toLocaleString("en-US")} instructions`;
    const detail = debuggerStatus(debug.stop, undefined, running);
    const reached = debug.stop?.kind === "target" && debug.target
      ? `${debug.target.name} · PC $${hex(cpu.pc, 4)} · ${debug.target.register.toUpperCase()} = $${hex(debug.target.value, 2)}` : "";
    const note = error || reached || detail || (cpu.halted ? "HLT executed. Reset to release HALT." : message);
    at("message").textContent = at("debug-detail").textContent = note;
    points.refresh();
    const update = (id: string) => requested === id || (updates.shouldUpdate(id, running) && panel(id).getClientRects().length > 0);
    if (update("registers")) {
      registers.show(cpu, records.at(-1)?.before);
      at("interrupts").textContent = cpu.halted ? "HALT" : cpu.interruptDeferred ? "EI pending"
        : cpu.interruptEnabled ? "Interrupts enabled" : "Interrupts disabled";
    }
    const showMemory = update("memory"), showCode = update("code");
    if (showMemory || showCode) {
      const image = captureMemory(address => session.ram.read(address));
      if (showMemory) memory.refreshImage(image, cpu.pc);
      if (showCode) code.refresh(cpu, image, records.slice(-3).flatMap(record => record.instruction ?? []));
    }
  }

  function replace(next: AltairSession, note: string) {
    session = next; message = note;
    execution.reset(); debug.reset(); memory.reset(); refresh();
  }
  function start(target?: AltairStop) {
    message = target ? `Running to ${target.name}…` : "Use the upper switches to change the pattern.";
    debug.start(target); execution.run();
  }
  run.onclick = () => start();
  pause.onclick = () => { message = "Stopped at an instruction boundary."; execution.stop(); };
  step.onclick = () => { message = "Stepped one instruction."; debug.start(); execution.step(); };
  reset.onclick = () => { session.reset(); replace(session, "CPU reset. RAM and switches retained."); };
  load.onclick = () => replace(createAltairSession(), "Kill the Bit loaded at $0000. All switches down.");
  blank.onclick = () => replace(createAltairSession("blank"), "All 64 KiB cleared. Examine an address and deposit a byte.");
  destinations.forEach(item => { item.onclick = () => start(stops[Number(item.dataset.stop)]); });
  switches.forEach(item => {
    item.onclick = () => { session.toggleSwitch(Number(item.dataset.switch)); showLights(); };
  });
  controls.forEach(item => {
    item.onclick = () => {
      session.control(item.dataset.control as PanelAction);
      execution.reset(); debug.reset();
      message = `${item.textContent} · $${hex(session.lights.address, 4)} holds $${hex(session.lights.data, 2)}.`;
      memory.browse(session.cpu.pc);
      refresh();
    };
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden && execution.running) execution.stop(); });
  refresh();
}
