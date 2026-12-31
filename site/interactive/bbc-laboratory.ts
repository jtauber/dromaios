import { create6502Inspectors } from "./6502-inspectors.js";
import type { BbcRoms } from "../../src/machines/6502/bbc-micro/runtime.js";
import { bbcSampleRate } from "../../src/machines/6502/bbc-micro/sound.js";
import { hex, type InstructionCatalogue } from "./6502-disassembly.js";
import { preview6502 } from "./6502-instruction-preview.js";
import { createBbcCassetteView, recordingName } from "./bbc-cassette-view.js";
import { bbcBank, bbcBreakpoints, createBbcDebugger, inspectBbc, previewBbc, type BbcTarget } from "./bbc-debugger.js";
import { createBbcDriveView } from "./bbc-drive-view.js";
import { dfsFileAt } from "./bbc-disc.js";
import { createBbcFilesView } from "./bbc-files-view.js";
import { bbcFirmware } from "./bbc-media.js";
import { createBbcScreen } from "./bbc-screen.js";
import { bbcCheckpoints, bbcText, createBbcSession } from "./bbc-session.js";
import { createBbcWalkthrough, type WalkthroughStop } from "./bbc-walkthrough.js";
import { bbcLayout } from "./bbc-workspace.js";
import { createBytePoints } from "./byte-points.js";
import { createCheckpointView } from "./checkpoint-view.js";
import { debuggerStatus } from "./debugger-status.js";
import { createExecutionController } from "./execution-controller.js";
import { createExecutionIntervalView } from "./execution-interval-view.js";
import { createExecutionSpeedControls } from "./execution-speed-controls.js";
import { mountInspectorWorkspace } from "./inspector-workspace.js";
import { createSampledMachineSound } from "./machine-sound-view.js";
import { createMemoryInspector } from "./memory-inspector.js";
import { captureMemory } from "./memory-window.js";
import { createRefreshCadence } from "./refresh-cadence.js";

for (const root of document.querySelectorAll<HTMLElement>("[data-bbc-laboratory]")) mountBbc(root);

function mountBbc(root: HTMLElement) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const panels = [...root.querySelectorAll<HTMLElement>("[data-workspace-panel]")];
  const panel = (id: string) => panels.find(item => item.dataset.workspacePanel === id)!;
  const run = button("machine-run"), pause = button("machine-pause"), step = button("machine-step");
  const over = button("machine-over"), out = button("machine-out"), power = button("machine-power");
  const reset = button("machine-reset"), start = button("start-action");
  const file = at<HTMLInputElement>("rom-file"), load = button("rom-load"), forget = button("rom-forget");
  const catalogue: InstructionCatalogue = JSON.parse(at("instructions").textContent!);
  const guide: { font: string; stops: WalkthroughStop[] } = JSON.parse(at("guide").textContent!);
  const files = bbcFirmware(() => localStorage, guide.font);
  const sound = createSampledMachineSound(root, bbcSampleRate);
  const audio = { sample(value: number) { sound.observer?.(value); } };
  let roms: BbcRoms = { os: null, basic: null, dfs: null };
  let session = createBbcSession(roms, audio), selecting = true;
  const debug = createBbcDebugger(() => session, catalogue);
  const execution = createExecutionController({
    canStep: () => files.ready && !selecting && !checkpoints.busy,
    pauseBeforeStep: debug.beforeStep, step: debug.step,
    batchSize: 10_000, batchTimeMs: 8, scheduleAhead: true,
    schedule(callback, delay) {
      const id = window.setTimeout(callback, delay);
      return () => clearTimeout(id);
    },
    onChange() { sound.flush(); refresh(); },
  });
  execution.setDelay(1);
  const clock = () => session.machine.clock;
  const speed = createExecutionSpeedControls(root, { clock, setPacing: execution.setPacing, changed: () => refresh("execution") });
  const intervals = createExecutionIntervalView(root, clock, "clocks", clock().hertz);
  const screen = createBbcScreen(root, () => session, () => refresh("screen"));
  const memory = createMemoryInspector(panel("memory"), "dromaios:bbc:memory", () => { code.moved(); points.refresh(); },
    { initialAddress: 0x7c00, selectOnClick: true });
  function browse(address: number) {
    memory.browse(address);
    workspace.show("memory");
  }
  for (const link of root.querySelectorAll<HTMLButtonElement>("[data-address]")) {
    link.onclick = () => browse(parseInt(link.dataset.address!, 16));
  }
  const points = createBytePoints(root, debug, memory, () => { code.draw(); points.refresh(); }, "bbc", 0, bbcBreakpoints);
  memory.controls.addEventListener("input", points.refresh);
  const { code, instruction, registers } = create6502Inspectors(panel, catalogue, memory, browse, points.breaks);
  const walkthrough = createBbcWalkthrough(panel("walkthrough"), guide.stops, () => session, resume, browse);
  const dfs = createBbcFilesView(panel("files"), debug.fileStops, browse);
  function showFile(index: number, offset = 0) {
    dfs.select(index, offset);
    workspace.show("files");
    refresh("files");
  }
  button("disc-inspect").onclick = () => showFile(at<HTMLSelectElement>("disc-files").selectedIndex);
  button("files-drive").onclick = () => workspace.show("drive");
  const fileHit = button("file-hit");
  const cassette = createBbcCassetteView(panel("cassette"), () => session, {
    selecting(busy) { selecting = busy; refresh(); }, changed: () => refresh("cassette"),
  });
  const drive = createBbcDriveView(panel("drive"), () => session, {
    selecting(busy) { selecting = busy; refresh(); }, changed: () => refresh("drive"), browse,
    stopOnWrite(stop) { debug.sectorStop = stop; },
    start(command, trace) {
      if (command === "BOOT") {
        if (!powerOn()) return;
        session.keyboard.send([["SHIFT"]]);
      } else session.keyboard.send(bbcText("*CAT\n"));
      if (trace === undefined) resume();
      else {
        workspace.show("walkthrough");
        walkthrough.disc(command, trace);
      }
    },
  });
  const checkpoints = createCheckpointView(panel("states"), bbcCheckpoints(() => localStorage), {
    capture: () => session.snapshot(walkthrough.selected),
    restore: saved => replace(createBbcSession(roms, audio, saved), saved.stop), refresh,
  });
  const { workspace, updates } = mountInspectorWorkspace(root, panels, {
    machine: "bbc", storageKey: "dromaios:workspace:bbc:1", defaults: bbcLayout,
    controls: new Map([["memory", memory.controls], ["code", code.controls]]), refresh,
  });

  const screenCadence = createRefreshCadence(40), inspectors = createRefreshCadence(100);
  function refresh(requested?: string) {
    const { running, error, records } = execution, { machine } = session;
    const busy = selecting || checkpoints.busy, unavailable = busy || !files.ready;
    const now = performance.now(), started = running && pause.disabled;
    const visible = (id: string) => requested === id || updates.shouldUpdate(id, running) && panel(id).getClientRects().length > 0;
    if ((screenCadence.due(now, running) || requested === "screen") && visible("screen")) screen.draw(files.font, running);
    if (!inspectors.due(now, running) && !requested && !started) return;
    const runnable = !unavailable && !running && !error;
    pause.disabled = !running;
    run.disabled = step.disabled = over.disabled = !runnable;
    out.disabled = !runnable || !debug.canStepOut;
    power.disabled = reset.disabled = unavailable || running;
    load.disabled = busy || running || files.ready;
    forget.disabled = busy || running || files.missing.length === 4;
    start.disabled = busy;
    at("start").hidden = running || machine.clock.ticks !== 0 || !!error;
    start.textContent = files.ready ? "Start BASIC" : "Load files…";
    at("start-hint").textContent = files.ready ? "Ready to boot BBC BASIC II" : "Choose " +
      files.missing.map(slot => ({ os: "os.rom", basic: "BASIC.ROM", dfs: "DFS-1.2.rom", font: "saa5050.bin" })[slot]).join(", ");
    for (const slot of ["os", "basic", "dfs", "font"] as const) at(`slot="${slot}"`).textContent = files.name(slot) ?? "Empty";
    const ticks = machine.clock.ticks;
    at("machine-status").textContent = `${running ? "Running" : "Paused"} · ${ticks.toLocaleString()} clocks`;
    const detail = debuggerStatus(debug.stop, debug.request, running);
    at("debug-status").textContent = at("debug-detail").textContent = detail;
    at("machine-error").textContent = error ?? "";
    screen.enable(!unavailable && !error && ticks > 0, running);
    walkthrough.refresh(runnable, running);
    cassette.refresh(unavailable || running);
    drive.refresh(unavailable, running);
    if (visible("files")) dfs.refresh(session, running);
    const disc = session.catalogue;
    const hit = !running && disc && session.discTransfer && dfsFileAt(disc, session.discTransfer.imageOffset);
    fileHit.hidden = !hit;
    if (hit && disc) {
      fileHit.textContent = `Inspect ${hit.file.name} +$${hex(hit.offset)}`;
      fileHit.onclick = () => showFile(disc.files.indexOf(hit.file), hit.offset);
    }
    checkpoints.refresh(!unavailable && !running, !busy && !running);
    points.refresh(); speed.refresh(busy);
    sound.refresh({ running, normal: speed.normal, unavailable });
    intervals.refresh({ running, unavailable, stop: error ? "error" : debug.stop?.kind ?? "step" });

    const cpu = debug.cpu, bank = debug.socket;
    if (visible("registers")) {
      registers.show(cpu, records.at(-1)?.record.before);
      const pending = cpu.pendingInterrupt ? ` · ${cpu.pendingInterrupt.toUpperCase()} pending` : "";
      at("interrupts").textContent = `Socket ${bank} · ${bbcBank(0x8000, bank)}${pending}`;
      const access = debug.lastTransfer;
      at("last-transfer").textContent = access
        ? `$${hex(access.pc)} · ${access.kind} $${hex(access.address)} · $${hex(access.value, 2)} · +${access.waits} clocks`
        : "No I/O transfers";
    }
    if (visible("instruction")) {
      at("preview").hidden = !!cpu.pendingInterrupt;
      at("pending").textContent = cpu.pendingInterrupt ? `${cpu.pendingInterrupt.toUpperCase()} entry precedes the next opcode fetch.` : "";
      if (!cpu.pendingInterrupt) instruction(preview6502(cpu, address => previewBbc(machine, address), catalogue, 0x8000));
    }
    const wantMemory = visible("memory"), wantCode = visible("code");
    if (wantMemory || wantCode) {
      const image = captureMemory(address => inspectBbc(machine, address));
      if (wantMemory) memory.refreshImage(image, cpu.pc);
      if (wantCode) code.refresh(cpu, image, records.flatMap(({ record, bank }) =>
        record.instruction ? [{ ...record.instruction, bank }] : []).slice(-3), address => bbcBank(address, bank));
    }
  }

  function replace(next: typeof session, label = "") {
    screen.release(); session = next; execution.reset(); intervals.clearStep(); debug.reset(); memory.reset();
    walkthrough.select(label); drive.clear(); cassette.clear(); at("input-error").textContent = "";
  }
  function resume(target?: BbcTarget) {
    intervals.clearStep(); debug.start(target); execution.run();
  }
  run.onclick = () => { resume(); screen.focus(); };
  pause.onclick = () => execution.stop();
  step.onclick = () => { intervals.begin("step"); debug.start(); execution.step(); };
  over.onclick = () => { intervals.begin("over"); debug.over(); execution.run(); };
  out.onclick = () => { intervals.begin("out"); debug.out(); execution.run(); };
  reset.onclick = () => {
    screen.release(); session.release(); session.machine.reset(); replace(session); refresh();
  };
  function powerOn() {
    try {
      const next = createBbcSession(roms, audio), tape = session.tape.inspect();
      if (tape.mode !== "empty") {
        const image = session.tape.exportUef();
        next.mount(tape.mode === "record" ? recordingName(image) : session.tapeName, image);
      }
      if (session.discName) next.insertDisc(session.discName, session.bbc.drive.image(), session.bbc.drive.writable);
      replace(next); refresh();
      return true;
    } catch (error) {
      workspace.show("cassette");
      at("tape-message").textContent = (error as Error).message + " Finish or eject the tape before power-on.";
      return false;
    }
  }
  power.onclick = powerOn;
  start.onclick = () => files.ready ? resume({ tick: 4_000_000, label: "BASIC prompt" }) : load.click();
  load.onclick = () => file.click();
  async function firmware(work: () => Promise<boolean>) {
    selecting = true; refresh();
    at("start-error").textContent = "";
    try {
      const stored = await work();
      roms = await files.roms();
      replace(createBbcSession(roms, audio));
      at("rom-status").textContent = !stored ? "Browser storage is unavailable or a saved file failed verification."
        : files.missing.length === 4 ? "" : "Files verified and remembered locally.";
    } catch (cause) { at("rom-status").textContent = at("start-error").textContent = (cause as Error).message; }
    finally { selecting = false; file.value = ""; refresh(); }
  }
  file.onchange = () => {
    if (file.files?.length && !load.disabled) void firmware(() => files.load([...file.files!]));
  };
  forget.onclick = () => {
    if (confirm("Forget local firmware and clear the running machine? Saved checkpoints will remain.")) {
      void firmware(async () => { files.forget(); return true; });
    }
  };
  window.addEventListener("blur", () => { if (execution.running) execution.stop(); });
  void firmware(files.restore);
}
