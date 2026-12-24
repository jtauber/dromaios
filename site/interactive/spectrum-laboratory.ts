import type { CpuZ80Instruction } from "../../src/components/cpus/generated/z80-cpu.js";
import { romImages } from "../../src/machines/generated/z80/spectrum-48k.js";
import { createCheckpointView } from "./checkpoint-view.js";
import { debuggerStatus } from "./debugger-status.js";
import { createExecutionController } from "./execution-controller.js";
import { createExecutionIntervalView } from "./execution-interval-view.js";
import { createExecutionSpeedControls } from "./execution-speed-controls.js";
import { createInspectorChoices } from "./inspector-controls.js";
import { createSampledMachineSound } from "./machine-sound-view.js";
import { createMemoryInspector } from "./memory-inspector.js";
import { captureMemory } from "./memory-window.js";
import { createPanelUpdates } from "./panel-updates.js";
import { createRefreshCadence } from "./refresh-cadence.js";
import { readRomFile, type RomFile } from "./rom-file.js";
import { romFileStorage } from "./rom-storage.js";
import { createSpectrumCassetteView } from "./spectrum-cassette-view.js";
import { createSpectrumDebugger, type SpectrumTarget } from "./spectrum-debugger.js";
import { spectrumInputLoop } from "./spectrum-input.js";
import { createSpectrumPoints, createSpectrumUlaView, createSpectrumWalkthrough } from "./spectrum-inspectors.js";
import { createSpectrumDisplay, createSpectrumKeyboard, createSpectrumPixelView } from "./spectrum-screen.js";
import { createSpectrumSession, readSpectrumStorage, spectrumCheckpoints, spectrumSampleRate } from "./spectrum-session.js";
import { migrateSpectrumLayout, spectrumLayout, spectrumWorkspaceKey } from "./spectrum-workspace.js";
import { mountWorkspaceControls } from "./workspace/controls.js";
import { createWorkspace } from "./workspace/dock.js";
import { createZ80Code, createZ80Registers } from "./z80-inspectors.js";

for (const root of document.querySelectorAll<HTMLElement>("[data-spectrum-laboratory]")) mountSpectrum(root);

function mountSpectrum(root: HTMLElement): void {
  const at = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-${name}]`)!;
  const button = (name: string) => at<HTMLButtonElement>(name);
  const run = button("machine-run"), pause = button("machine-pause"), step = button("machine-step");
  const reset = button("machine-reset"), power = button("machine-power"), start = button("start-action");
  const file = at<HTMLInputElement>("rom-file"), load = button("rom-load"), forget = button("rom-forget");
  const romStatus = at("rom-status"), screen = at<HTMLCanvasElement>("spectrum-screen");
  const files = romFileStorage(() => localStorage, "dromaios:spectrum:rom:1", romImages.firmware.size,
    file => readRomFile(file, romImages.firmware));
  let rom: RomFile | undefined, selecting = true;
  let session = createSpectrumSession(null);
  const catalogue = JSON.parse(at("spectrum-instructions").textContent!);
  const debug = createSpectrumDebugger(() => session, catalogue);
  const sound = createSampledMachineSound(root, spectrumSampleRate);
  const advance = () => session.step(sound.observer);
  const recent: CpuZ80Instruction[] = [];
  const execution = createExecutionController({
    pauseBeforeStep: debug.beforeStep,
    step() {
      const record = debug.capture(advance);
      if (!("source" in record) && record.instruction) {
        recent.push(record.instruction);
        if (recent.length > 3) recent.shift();
      }
      return record;
    },
    canStep: () => session.ready && !selecting,
    schedule(callback, delay) {
      const id = window.setTimeout(callback, delay);
      return () => window.clearTimeout(id);
    },
    batchSize: 10_000, batchTimeMs: 8, scheduleAhead: true,
    onChange() { sound.flush(); refresh(); },
  });
  execution.setDelay(1);
  const clock = () => session.machine.clock;
  const speed = createExecutionSpeedControls(root, {
    clock, unit: "T-states", setPacing: execution.setPacing, changed: () => refresh("execution"),
  });
  const intervals = createExecutionIntervalView(root, clock, "T-states", clock().hertz);
  const display = createSpectrumDisplay(screen, at<HTMLDetailsElement>("cassette-lens"));
  const keyboard = createSpectrumKeyboard(root, screen, () => session, () => {
    if (!execution.running) refresh();
  });
  const panels = [...root.querySelectorAll<HTMLElement>("[data-workspace-panel]")];
  const panel = (id: string) => panels.find(item => item.dataset.workspacePanel === id)!;
  const memory = createMemoryInspector(panel("memory"), "dromaios:spectrum:memory", () => { code.moved(); points.refresh(); },
    { initialAddress: 0x4000, selectOnClick: true });
  function browse(address: number) {
    memory.browse(address);
    workspace.show("memory");
  }
  for (const link of root.querySelectorAll<HTMLButtonElement>("[data-address]")) {
    link.onclick = () => browse(parseInt(link.dataset.address!, 16));
  }
  function resume(target?: SpectrumTarget) {
    intervals.clearStep(); debug.run(target); execution.run();
  }
  const points = createSpectrumPoints(root, debug, memory, () => { code.draw(); refresh(); });
  memory.controls.addEventListener("input", points.refresh);
  const code = createZ80Code(panel("code"), catalogue,
    { get address() { return memory.address; }, browse }, points.breaks);
  const pixels = createSpectrumPixelView(root, screen, resume, browse, points.writes);
  const ula = createSpectrumUlaView(panel("ula"), debug, resume, browse);
  button("queue-input-loop").onclick = () => { session.keyboard.send(spectrumInputLoop); refresh(); };
  const timingControls = at<HTMLFieldSetElement>("ula-timing");
  const timing = createInspectorChoices<typeof session.timing>("Contention", [
    { value: "nominal", label: "Nominal", title: "Nominal Z80 timing" },
    { value: "ram", label: "RAM", title: "RAM contention only" },
    { value: "ram+io", label: "RAM + I/O", title: "RAM and I/O contention" },
  ], session.timing, value => { session.timing = value; refresh("ula"); });
  timingControls.append(timing.element);
  const walkthrough = createSpectrumWalkthrough(root, debug, resume, browse, () => session, () => refresh());
  const cassette = createSpectrumCassetteView(panel("cassette"), () => session.cassette, {
    changed: () => refresh("cassette"),
    selecting(value) { selecting = value; refresh(); },
  });
  const registers = createZ80Registers(panel("registers"));
  const checkpoints = createCheckpointView(panel("states"), spectrumCheckpoints(() => localStorage), {
    capture: () => session.snapshot(),
    restore: saved => replace(createSpectrumSession(rom?.image ?? null, saved)),
    refresh: () => refresh(),
  });
  const updates = createPanelUpdates(root, id => refresh(id), "dromaios:inspectors:spectrum:live");
  const controls = new Map([["memory", memory.controls], ["code", code.controls], ["registers", registers.controls]]);
  const status = document.createElement("span"); status.className = "workspace-status"; status.setAttribute("role", "status");
  try { migrateSpectrumLayout(localStorage, panels.map(item => item.dataset.workspacePanel!)); }
  catch { /* The workspace can still use the default layout. */ }
  const workspace = createWorkspace(at("workspace-root"), at("workspace-panels"), panels.map(content => {
    const id = content.dataset.workspacePanel!, tools = document.createElement("span"); tools.className = "lab-inspector-controls";
    for (const control of [controls.get(id), updates.controls(id)]) if (control) tools.append(control);
    return { id, title: content.dataset.panelTitle!, heading: content.dataset.panelHeading,
      detail: content.dataset.panelDetail, content, controls: tools };
  }), {
    defaults: spectrumLayout, storageKey: spectrumWorkspaceKey,
    onShow: id => queueMicrotask(() => refresh(id)), onStatus: message => { status.textContent = message; },
  });
  mountWorkspaceControls(document.getElementById("spectrum-layout-controls")!, workspace, status);

  const screenCadence = createRefreshCadence(1000 / 50), inspectorCadence = createRefreshCadence(100);
  function refresh(requested?: string): void {
    const { machine } = session, { running, error } = execution;
    const busy = selecting || checkpoints.busy, unavailable = busy || !session.ready;
    const now = performance.now(), screenDue = screenCadence.due(now, running), inspectorsDue = inspectorCadence.due(now, running);
    const update = (id: string) => requested === id || (id === "screen" ? screenDue : inspectorsDue)
      && updates.shouldUpdate(id, running) && panel(id).getClientRects().length > 0;
    if (update("screen")) display(session);
    if (screenDue || requested === "keyboard" || (running && pause.disabled)) {
      keyboard.refresh(!unavailable && !error, running);
      const pending = session.keyboard.pending;
      at("screen-status").textContent = session.ready
        ? `256 × 192 · Border latch ${machine.ula.border()}` + (pending ? ` · ${pending} queued` : "")
        : "48 KiB RAM · no ROM loaded";
    }
    if (!inspectorsDue && !requested && running && !pause.disabled) return;
    run.disabled = step.disabled = unavailable || running || !!error;
    pause.disabled = !running; reset.disabled = unavailable || running;
    power.disabled = load.disabled = busy || running;
    forget.disabled = busy || running || !rom;
    at("start").hidden = running || machine.clock.ticks !== 0 || !!error;
    start.disabled = busy;
    start.textContent = rom ? "Start BASIC" : "Choose ROM…";
    at("start-hint").textContent = selecting ? "Checking ROM…" : rom ? "Ready to start Sinclair BASIC" : "Choose the original 16 KiB ROM to begin.";
    at("rom-name").textContent = rom?.name ?? "Empty";
    const ticks = machine.clock.ticks;
    at("machine-status").textContent = `${running ? "Running" : "Paused"} · ${ticks.toLocaleString()} T-states · Frame ${Math.floor(ticks / machine.ula.frameClocks()).toLocaleString()}`;
    at("machine-error").textContent = error ?? "";
    const runnable = !unavailable && !running && !error;
    const message = debuggerStatus(debug.stop, undefined, running);
    at("debug-status").textContent = at("debug-detail").textContent = message;
    pixels(!running && !busy && ticks ? session : undefined, runnable);
    button("next-irq").disabled = !runnable;
    button("queue-input-loop").disabled = !runnable || !session.keyboard.settled;
    button("next-floating").disabled = !runnable;
    timing.select(session.timing);
    timingControls.disabled = busy || running;
    button("next-wait").disabled = !runnable || session.timing === "nominal";
    button("next-io-wait").disabled = !runnable || session.timing !== "ram+io";
    at("ula-waits").hidden = session.timing === "nominal";
    if (update("ula")) ula(machine);
    points.refresh();
    cassette.refresh(busy, running);
    walkthrough.refresh(runnable, running, message);
    speed.refresh(busy);
    sound.refresh({ running, normal: speed.normal, unavailable });
    intervals.refresh({ running, unavailable, stop: error ? "error" : debug.stop?.kind ?? "step" });
    checkpoints.refresh(!unavailable && !running, !busy && !running);
    const last = error ? undefined : execution.records.at(-1);
    const cpu = last?.after ?? machine.cpu.snapshot();
    if (update("registers")) registers.refresh(cpu, last?.before);
    const wantMemory = update("memory"), wantCode = update("code");
    if (wantMemory || wantCode) {
      const image = captureMemory(address => readSpectrumStorage(machine, address));
      if (wantMemory) memory.refreshImage(image, cpu.pc);
      if (wantCode) code.refresh(cpu, image, recent);
    }
  }

  function replace(next: typeof session) {
    execution.reset(); recent.length = 0; memory.reset(); keyboard.clear(); cassette.clear();
    intervals.clearStep(); session = next; debug.reset();
    if (!session.machine.clock.ticks) walkthrough.reset();
  }
  function boot(next: RomFile | undefined) {
    const fresh = createSpectrumSession(next?.image ?? null);
    fresh.timing = session.timing;
    if (session.machine.joystick.attached()) fresh.machine.joystick.connect();
    const tape = session.cassette;
    const { name, length } = tape.inspect();
    if (name) {
      tape.stop();
      if (length) fresh.cassette.insert(name, tape.exportImage());
      else fresh.cassette.blank();
    }
    replace(fresh);
    rom = next;
  }
  run.onclick = () => {
    resume(); screen.focus({ preventScroll: true });
  };
  pause.onclick = () => execution.stop();
  step.onclick = () => { intervals.begin("step"); debug.run(); execution.step(); };
  reset.onclick = () => { session.reset(); replace(session); refresh(); };
  power.onclick = () => { boot(rom); refresh(); };
  window.addEventListener("blur", () => {
    keyboard.clear(); session.keyboard.release(); execution.stop();
  });
  start.onclick = () => rom ? run.click() : load.click();
  load.onclick = () => file.click();
  file.onchange = async () => {
    const chosen = file.files?.[0];
    if (!chosen || load.disabled) return;
    selecting = true; romStatus.textContent = "Checking ROM…"; refresh();
    try {
      const prepared = await files.prepare(chosen);
      boot(prepared.rom);
      try { files.remember(prepared.stored); romStatus.textContent = "Verified and remembered in this browser."; }
      catch { romStatus.textContent = "Verified for this session. Browser storage is unavailable."; }
    } catch (error) { romStatus.textContent = (error as Error).message; }
    finally { selecting = false; file.value = ""; refresh(); }
  };
  forget.onclick = () => {
    try { files.forget(); boot(undefined); romStatus.textContent = "ROM removed. Checkpoints retained."; }
    catch { romStatus.textContent = "Browser storage is unavailable. The ROM could not be forgotten."; }
    refresh();
  };
  refresh();
  void (async () => {
    try {
      const remembered = await files.restore();
      if (remembered) { boot(remembered); romStatus.textContent = "Remembered ROM verified."; }
    } catch { romStatus.textContent = "Could not restore a saved ROM. Choose your local file."; }
    finally { selecting = false; refresh(); }
  })();
}
