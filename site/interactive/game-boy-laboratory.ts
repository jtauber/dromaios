import { gameBoySampleClocks } from "../../src/machines/sm83/runtime.js";
import { createBytePoints } from "./byte-points.js";
import { createCheckpointView } from "./checkpoint-view.js";
import { debuggerStatus } from "./debugger-status.js";
import { downloadImage } from "./disk-download.js";
import { createExecutionController } from "./execution-controller.js";
import { createExecutionIntervalView } from "./execution-interval-view.js";
import { createExecutionSpeedControls } from "./execution-speed-controls.js";
import { gameBoyBank, gameBoyBreakpoints, gameBoyLocation } from "./game-boy-banks.js";
import { gameBoyBatteries, gameBoyFiles, readGameBoySave, unixSeconds, type BatterySource, type GameBoyFile } from "./game-boy-cartridge.js";
import { createGameBoyDebugger, type GameBoyTarget } from "./game-boy-debugger.js";
import { createBankHistory, createCartridgeInspector, createGameBoyCable, createGameBoyHardware, createGameBoyJoypad, createGameBoyScreen, createGameBoySound, createSm83Registers } from "./game-boy-inspectors.js";
import { createGameBoySession, gameBoyCheckpoints, readGameBoyStorage, type GameBoyWalkthrough } from "./game-boy-session.js";
import { createGameBoyWalkthrough } from "./game-boy-walkthrough.js";
import { mountInspectorWorkspace } from "./inspector-workspace.js";
import { createSampledMachineSound } from "./machine-sound-view.js";
import { createMemoryInspector } from "./memory-inspector.js";
import { captureMemory } from "./memory-window.js";
import { createRefreshCadence } from "./refresh-cadence.js";
import { withTab, type LayoutNode, type SplitItem, type WorkspaceLayout } from "./workspace/layout.js";
import { decodeWorkspaceState, encodeWorkspaceState } from "./workspace/state.js";
import { createZ80Code } from "./z80-inspectors.js";

const group = (weight: number, id: string, ...tabs: string[]): SplitItem => ({
  weight, node: { kind: "tabs", id: `gb-${id}`, panels: [id, ...tabs], active: id, collapsed: false },
});
const column = (id: string, ...items: SplitItem[]): LayoutNode => ({ kind: "split", id, axis: "vertical", items });
const layout: WorkspaceLayout = {
  root: { kind: "split", id: "gb-columns", axis: "horizontal", items: [
    { weight: .37, node: column("handheld", group(.68, "screen"), group(.32, "walkthrough", "debugger")) },
    { weight: .29, node: column("processor", group(.25, "execution"), group(.20, "registers"), group(.55, "code")) },
    { weight: .34, node: column("storage", group(.225, "rom"), group(.27, "memory"), group(.215, "hardware", "sound"), group(.29, "states", "banks")) },
  ] },
};

for (const root of document.querySelectorAll<HTMLElement>("[data-game-boy-laboratory]")) mountGameBoy(root);

function mountGameBoy(root: HTMLElement): void {
  const at = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-${name}]`)!;
  const button = (name: string) => at<HTMLButtonElement>(name);
  const run = button("machine-run"), pause = button("machine-pause"), step = button("machine-step");
  const frame = button("next-frame"), power = button("machine-power"), start = button("start-action");
  const file = at<HTMLInputElement>("rom-file"), load = button("rom-load"), forget = button("rom-forget");
  const romStatus = at("rom-status"), screen = at<HTMLCanvasElement>("game-boy-screen");
  const files = gameBoyFiles(() => localStorage);
  const connectBattery = gameBoyBatteries(() => localStorage);
  const keep = button("battery-keep"), exportSave = button("battery-export");
  const saveFile = at<HTMLInputElement>("battery-file"), importSave = button("battery-load");
  const guide: GameBoyWalkthrough = JSON.parse(at("game-boy-guide").textContent!);
  const catalogue = JSON.parse(at("sm83-instructions").textContent!);
  let rom: GameBoyFile | undefined, selecting = true;
  let session = createGameBoySession(null, guide);
  let battery = connectBattery(session.machine.cartridge);
  const saveCadence = createRefreshCadence(250);
  const debug = createGameBoyDebugger(() => session, catalogue);
  const audio = createSampledMachineSound(root, session.machine.clock.hertz! / gameBoySampleClocks);
  const execution = createExecutionController({
    pauseBeforeStep: debug.beforeStep, step: () => debug.step(audio.stereoObserver),
    canStep: () => session.machine.cartridge.loaded && !selecting && !checkpoints.busy,
    schedule(callback, delay) {
      const id = window.setTimeout(callback, delay);
      return () => window.clearTimeout(id);
    },
    batchSize: 10_000, batchTimeMs: 8, scheduleAhead: true,
    onChange() {
      audio.flush();
      if (battery && saveCadence.due(performance.now(), execution.running)) battery.flush();
      if (!execution.running) session.release();
      refresh();
    },
  });
  execution.setDelay(1);
  const clock = () => session.machine.clock;
  const speed = createExecutionSpeedControls(root, {
    clock, unit: "T-cycles", setPacing: execution.setPacing, changed: () => refresh("execution"),
  });
  const intervals = createExecutionIntervalView(root, clock, "T-cycles", clock().hertz);
  function resume(target?: GameBoyTarget) {
    intervals.clearStep(); debug.run(target); execution.run();
  }
  const panels = [...root.querySelectorAll<HTMLElement>("[data-workspace-panel]")];
  const panel = (id: string) => panels.find(item => item.dataset.workspacePanel === id)!;
  const display = createGameBoyScreen(screen);
  const cable = createGameBoyCable(root);
  const linkToggle = button("link-toggle"), nextBit = button("next-bit");
  const joypad = createGameBoyJoypad(root, screen, () => session);
  const registers = createSm83Registers(panel("registers"));
  const cartridge = createCartridgeInspector(panel("rom"), browse);
  const hardware = createGameBoyHardware(panel("hardware"), browse);
  const sound = createGameBoySound(panel("sound"), browse);
  const walkthrough = createGameBoyWalkthrough(panel("walkthrough"), guide, () => session, debug, resume);
  const memory = createMemoryInspector(panel("memory"), "dromaios:game-boy:memory", () => { code.moved(); points.refresh(); },
    { initialAddress: 0xc010, selectOnClick: true });
  function browse(address: number) {
    memory.browse(address);
    workspace.show("memory");
  }
  for (const link of root.querySelectorAll<HTMLButtonElement>("[data-address]")) {
    link.onclick = () => browse(parseInt(link.dataset.address!, 16));
  }
  const points = createBytePoints(root, debug, memory, () => { code.draw(); refresh(); }, "game-boy", 0, gameBoyBreakpoints);
  memory.controls.addEventListener("input", points.refresh);
  const code = createZ80Code(panel("code"), catalogue,
    { get address() { return memory.address; }, browse }, points.breaks);
  const history = createBankHistory(panel("banks"), browse, points.breaks);
  button("show-banks").onclick = () => workspace.show("banks");
  const checkpoints = createCheckpointView(panel("states"), gameBoyCheckpoints(() => localStorage), {
    capture: () => session.snapshot(),
    restore: saved => replace(createGameBoySession(rom?.image ?? null, guide, saved), "checkpoint"),
    refresh: () => refresh(),
  });
  const storageKey = "dromaios:workspace:game-boy:3";
  try {
    const previous = localStorage.getItem("dromaios:workspace:game-boy:2");
    const saved = previous ?? localStorage.getItem("dromaios:workspace:game-boy:1");
    if (saved && !localStorage.getItem(storageKey)) {
      let layout = decodeWorkspaceState(saved, panels.map(item => item.dataset.workspacePanel!));
      if (!previous) layout = withTab(layout, "sound", "hardware");
      localStorage.setItem(storageKey, encodeWorkspaceState(withTab(layout, "banks", "states")));
    }
  } catch { /* The default layout works without browser storage. */ }
  const { workspace, updates } = mountInspectorWorkspace(root, panels, {
    machine: "game-boy", storageKey, defaults: layout,
    controls: new Map([["memory", memory.controls], ["code", code.controls]]), refresh,
  });

  const screenCadence = createRefreshCadence(1000 / 60), inspectorCadence = createRefreshCadence(100);
  function refresh(requested?: string) {
    const { machine } = session, { running, error } = execution;
    const busy = selecting || checkpoints.busy, unavailable = busy || !rom;
    const runnable = !unavailable && !running && !error;
    const now = performance.now(), screenDue = screenCadence.due(now, running), inspectorsDue = inspectorCadence.due(now, running);
    const update = (id: string) => requested === id || (id === "screen" ? screenDue : inspectorsDue)
      && updates.shouldUpdate(id, running) && panel(id).getClientRects().length > 0;
    const draw = update("screen");
    if (draw) display(machine);
    cable(session, draw, inspectorsDue || requested === "screen");
    if (!inspectorsDue && !requested && running && !pause.disabled) return;
    run.disabled = step.disabled = frame.disabled = !runnable;
    power.disabled = forget.disabled = unavailable || running;
    linkToggle.disabled = !runnable || machine.clock.ticks !== 0 || !!battery?.detached;
    linkToggle.textContent = session.peer ? "Unlink" : "Link two";
    linkToggle.setAttribute("aria-pressed", String(!!session.peer));
    linkToggle.title = machine.clock.ticks ? "Power on first to change the cable"
      : battery?.detached ? "Keep the preview save or power on before changing the cable" : "Use two copies of the same cartridge";
    nextBit.disabled = !runnable || !session.peer;
    pause.disabled = !running; load.disabled = busy || running;
    const ticks = machine.clock.ticks;
    at("start").hidden = running || ticks !== 0 || !!error;
    start.disabled = busy;
    start.textContent = rom ? "Run cartridge" : "Choose cartridge…";
    at("start-hint").textContent = selecting ? "Checking cartridge…" : rom?.name ?? "ROM-only, MBC1, MBC2, MBC3 or MBC5 cartridge";
    at("rom-name").textContent = rom?.name ?? "Empty";
    at("machine-status").textContent = `${running ? "Running" : "Paused"} · ${ticks.toLocaleString()} T-cycles · Frame ${session.frame.toLocaleString()}`;
    at("machine-error").textContent = error ?? "";
    at("debug-status").textContent = at("debug-detail").textContent = debuggerStatus(debug.stop, undefined, running, gameBoyLocation);
    joypad(running && !session.sequence);
    walkthrough(runnable);
    audio.refresh({ running, normal: speed.normal, unavailable });
    at("battery").hidden = !battery;
    at("battery-status").textContent = battery?.status ?? "";
    keep.hidden = !battery?.detached;
    keep.disabled = importSave.disabled = exportSave.disabled = !battery || running || busy;
    button("show-banks").hidden = !machine.cartridge.controller;
    if (update("banks")) history(debug.switches);
    if (update("rom")) cartridge(machine);
    if (update("hardware")) hardware(machine);
    if (update("sound")) sound(machine);
    points.refresh(); speed.refresh(busy);
    intervals.refresh({ running, unavailable, stop: error ? "error" : debug.stop?.kind ?? "step" });
    checkpoints.refresh(!unavailable && !running, !busy && !running);
    const last = error ? undefined : execution.records.at(-1);
    const cpu = last?.after ?? machine.cpu.snapshot();
    if (update("registers")) registers(cpu, last?.before);
    const wantMemory = update("memory"), wantCode = update("code");
    if (wantMemory || wantCode) {
      const image = captureMemory(address => readGameBoyStorage(machine, address));
      if (wantMemory) memory.refreshImage(image, cpu.pc);
      if (wantCode) {
        const { banks } = machine.cartridge;
        code.refresh(cpu, image, debug.recent, address => gameBoyBank(banks, address));
      }
    }
  }

  function replace(next: typeof session, source: BatterySource = "power") {
    battery?.flush();
    battery = connectBattery(next.machine.cartridge, source);
    execution.reset(); debug.reset(); memory.reset(); intervals.clearStep();
    session = next;
    romStatus.textContent = "";
  }
  function boot(next: GameBoyFile | undefined) {
    replace(createGameBoySession(next?.image ?? null, guide, undefined, !!next && !!session.peer));
    rom = next;
  }
  run.onclick = () => { resume(); screen.focus({ preventScroll: true }); };
  pause.onclick = () => execution.stop();
  step.onclick = () => { intervals.begin("step"); debug.run(); execution.step(); };
  frame.onclick = () => resume({ kind: "frame", frame: (session.frame + 1) >>> 0 });
  power.onclick = () => { boot(rom); refresh(); };
  linkToggle.onclick = () => {
    if (!rom || linkToggle.disabled) return;
    replace(createGameBoySession(rom.image, guide, undefined, !session.peer));
    refresh();
  };
  nextBit.onclick = () => resume({ kind: "bit" });
  window.addEventListener("blur", () => execution.stop());
  window.addEventListener("pagehide", () => battery?.flush());
  keep.onclick = () => { battery?.useSave(); romStatus.textContent = ""; refresh(); };
  importSave.onclick = () => saveFile.click();
  saveFile.onchange = async () => {
    const chosen = saveFile.files?.[0];
    if (!chosen || !rom || importSave.disabled) return;
    selecting = true; refresh();
    try {
      const bytes = await readGameBoySave(chosen, rom.image);
      const next = createGameBoySession(rom.image, guide, undefined, !!session.peer);
      next.machine.cartridge.loadBattery(bytes, unixSeconds());
      replace(next, "import");
      romStatus.textContent = battery?.detached
        ? "Use this save to keep it. Power on discards the preview." : "Imported save matches local RAM.";
    } catch (error) { romStatus.textContent = (error as Error).message; }
    finally { selecting = false; saveFile.value = ""; refresh(); }
  };
  exportSave.onclick = () => {
    if (rom && battery) downloadImage(rom.name.replace(/\.[^.]*$/, "") + ".sav", session.machine.cartridge.batteryBytes(unixSeconds()));
  };
  start.onclick = () => rom ? run.click() : load.click();
  load.onclick = () => file.click();
  file.onchange = async () => {
    const chosen = file.files?.[0];
    if (!chosen || load.disabled) return;
    selecting = true; romStatus.textContent = "Checking cartridge…"; refresh();
    try {
      const prepared = await files.prepare(chosen);
      boot(prepared.media);
      try { files.remember(prepared.stored); romStatus.textContent = "Remembered in this browser"; }
      catch { romStatus.textContent = "Loaded for this session. Reselect the cartridge after a page reload."; }
    } catch (error) { romStatus.textContent = (error as Error).message; }
    finally { selecting = false; file.value = ""; refresh(); }
  };
  forget.onclick = () => {
    try { files.forget(); boot(undefined); romStatus.textContent = "Cartridge removed. Saves and checkpoints retained."; }
    catch { romStatus.textContent = "Could not remove the cartridge from browser storage."; }
    refresh();
  };
  refresh();
  void (async () => {
    try {
      const remembered = await files.restore();
      if (remembered) { boot(remembered); romStatus.textContent = "Remembered in this browser"; }
    } catch { romStatus.textContent = "Could not restore a saved cartridge. Choose your local file."; }
    finally { selecting = false; refresh(); }
  })();
}
