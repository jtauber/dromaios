import { gameBoySampleClocks } from "../../src/machines/sm83/runtime.js";
import { createBytePoints } from "./byte-points.js";
import { createCheckpointView } from "./checkpoint-view.js";
import { debuggerStatus } from "./debugger-status.js";
import { downloadImage } from "./disk-download.js";
import { createExecutionController } from "./execution-controller.js";
import { createExecutionIntervalView } from "./execution-interval-view.js";
import { createExecutionSpeedControls } from "./execution-speed-controls.js";
import { gameBoyBank, gameBoyBreakpoints, gameBoyLocation } from "./game-boy-banks.js";
import { gameBoyBatteries, readGameBoySave, unixSeconds, type BatterySource, type GameBoyFile } from "./game-boy-cartridge.js";
import { createGameBoyDebugger, type GameBoyTarget } from "./game-boy-debugger.js";
import { createGameBoyGraphics } from "./game-boy-graphics-view.js";
import { createBankHistory, createCartridgeInspector, createGameBoyCable, createGameBoyHardware, createGameBoyJoypad, createGameBoyScreen, createGameBoySound, createSerialInspector, createSm83Registers } from "./game-boy-inspectors.js";
import { gameBoyLibrary } from "./game-boy-library.js";
import { gameBoyLibraryDatabase } from "./game-boy-library-db.js";
import { createCartridgeLibraryView } from "./game-boy-library-view.js";
import { createGameBoySession, gameBoyCheckpoints, readGameBoyStorage, type GameBoyModel, type GameBoyWalkthrough } from "./game-boy-session.js";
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
    { weight: .37, node: column("handheld", group(.68, "screen"), group(.32, "walkthrough", "serial", "debugger")) },
    { weight: .29, node: column("processor", group(.25, "execution"), group(.20, "registers"), group(.55, "code", "tiles", "map", "sprites", "palettes")) },
    { weight: .34, node: column("storage", group(.225, "rom"), group(.27, "memory"), group(.215, "hardware", "sound"), group(.29, "states", "banks")) },
  ] },
};

for (const root of document.querySelectorAll<HTMLElement>("[data-game-boy-laboratory]")) mountGameBoy(root);

function mountGameBoy(root: HTMLElement): void {
  const at = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-${name}]`)!;
  const button = (name: string) => at<HTMLButtonElement>(name);
  const run = button("machine-run"), pause = button("machine-pause"), step = button("machine-step");
  const frame = button("next-frame"), power = button("machine-power"), start = button("start-action");
  const file = at<HTMLInputElement>("rom-file"), load = button("rom-load"), browseLibrary = button("library-show");
  const romStatus = at("rom-status"), screen = at<HTMLCanvasElement>("game-boy-screen");
  const model = at<HTMLSelectElement>("model"), vram = at<HTMLSelectElement>("memory-vram");
  const library = gameBoyLibrary(gameBoyLibraryDatabase(), () => localStorage);
  const connectBattery = gameBoyBatteries(() => localStorage);
  const connectPeer = gameBoyBatteries(() => localStorage, unixSeconds, 2);
  const p1 = button("p1"), p2 = button("p2");
  let player: 1 | 2 = 1;
  let peerRom: GameBoyFile | undefined;
  const selectedRom = () => player === 1 ? rom : peerRom ?? rom;
  const keep = button("battery-keep"), exportSave = button("battery-export");
  const saveFile = at<HTMLInputElement>("battery-file"), importSave = button("battery-load");
  const guide: GameBoyWalkthrough = JSON.parse(at("game-boy-guide").textContent!);
  const catalogue = JSON.parse(at("sm83-instructions").textContent!);
  let rom: GameBoyFile | undefined, selecting = true;
  let session = createGameBoySession(null, guide);
  let battery = connectBattery(session.machine.cartridge);
  let peerBattery: typeof battery;
  function flush() { battery?.flush(); peerBattery?.flush(); }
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
      if ((battery || peerBattery) && saveCadence.due(performance.now(), execution.running)) flush();
      if (!execution.running) session.release();
      refresh();
    },
  });
  execution.setDelay(1);
  const clock = () => session.machine.clock;
  const speed = createExecutionSpeedControls(root, {
    clock, unit: "board clocks", setPacing: execution.setPacing, changed: () => refresh("execution"),
  });
  const intervals = createExecutionIntervalView(root, clock, "board clocks", clock().hertz);
  function resume(target?: GameBoyTarget) {
    intervals.clearStep(); debug.run(target); execution.run();
  }
  const panels = [...root.querySelectorAll<HTMLElement>("[data-workspace-panel]")];
  const panel = (id: string) => panels.find(item => item.dataset.workspacePanel === id)!;
  const display = createGameBoyScreen(screen);
  const graphics = createGameBoyGraphics(root, screen, {
    machine: () => session.machine, browse, show: id => workspace.show(id),
    until: (x, y, shade) => resume({ kind: "pixel", x, y, shade }),
  });
  const cable = createGameBoyCable(root);
  const linkToggle = button("link-toggle"), nextBit = button("next-bit");
  const nextByte = button("next-byte");
  const serial = createSerialInspector(panel("serial"), () => session);
  const joypad = createGameBoyJoypad(root, screen, () => session);
  const registers = createSm83Registers(panel("registers"));
  const cartridge = createCartridgeInspector(panel("rom"), browse);
  const hardware = createGameBoyHardware(panel("hardware"), browse);
  const sound = createGameBoySound(panel("sound"), browse);
  const walkthrough = createGameBoyWalkthrough(panel("walkthrough"), guide, () => session, debug, resume);
  const memory = createMemoryInspector(panel("memory"), "dromaios:game-boy:memory", () => { code.moved(); points.refresh(); },
    { initialAddress: 0xc010, selectOnClick: true });
  vram.onchange = () => refresh("memory");
  function browse(address: number, videoBank?: number) {
    vram.value = videoBank === undefined || vram.hidden ? "" : String(videoBank);
    memory.browse(address);
    workspace.show("memory");
    refresh("memory");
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
    restore: saved => replace(createGameBoySession(rom?.image ?? null, guide, saved, peerRom?.image), "checkpoint", "checkpoint"),
    refresh: () => refresh(),
  });
  const storageKey = "dromaios:workspace:game-boy:6";
  try {
    if (!localStorage.getItem(storageKey)) {
      for (const version of [5, 4, 3, 2, 1]) {
        const saved = localStorage.getItem(`dromaios:workspace:game-boy:${version}`);
        if (!saved) continue;
        let layout = decodeWorkspaceState(saved, panels.map(item => item.dataset.workspacePanel!));
        if (version < 2) layout = withTab(layout, "sound", "hardware");
        if (version < 3) layout = withTab(layout, "banks", "states");
        if (version < 4) layout = withTab(layout, "serial", "walkthrough");
        if (version < 5) for (const id of ["tiles", "map", "sprites"]) layout = withTab(layout, id, "code");
        layout = withTab(layout, "palettes", "code");
        localStorage.setItem(storageKey, encodeWorkspaceState(layout));
        break;
      }
    }
  } catch { /* The default layout works without browser storage. */ }
  const { workspace, updates } = mountInspectorWorkspace(root, panels, {
    machine: "game-boy", storageKey, defaults: layout,
    controls: new Map([["memory", memory.controls], ["code", code.controls], ["screen", graphics.toggle]]), refresh,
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
    graphics.inspect(runnable && machine.clock.ticks > 0);
    if (update("tiles")) graphics.tiles(machine);
    if (update("map")) graphics.map(machine);
    if (update("sprites")) graphics.sprites(machine);
    if (update("palettes")) graphics.palettes(machine);
    run.disabled = step.disabled = frame.disabled = !runnable;
    power.disabled = unavailable || running;
    const color = "color" in machine ? machine.color : undefined;
    model.value = session.model;
    model.disabled = unavailable || running || !!session.peer || !!battery?.detached;
    model.options[0]!.disabled = rom?.image.compatibility === "color-only";
    vram.hidden = !color || color.compatibility();
    linkToggle.disabled = !runnable || !!color || machine.clock.ticks !== 0 || !!peerBattery?.detached;
    linkToggle.textContent = session.peer ? "Unlink" : "Link two";
    linkToggle.setAttribute("aria-pressed", String(!!session.peer));
    linkToggle.title = color ? "Link two requires the original Game Boy" : machine.clock.ticks ? "Power on first to change the cable"
      : peerBattery?.detached ? "Keep the P2 preview or power on before unlinking" : "Connect or disconnect player two";
    nextBit.disabled = nextByte.disabled = !runnable || !session.peer;
    if (update("serial")) serial();
    pause.disabled = !running; load.disabled = browseLibrary.disabled = busy || running;
    const ticks = machine.clock.ticks;
    at("start").hidden = running || ticks !== 0 || !!error;
    at("console-name").textContent = color ? "Game Boy Color" : "Game Boy";
    start.disabled = busy;
    start.textContent = rom ? "Run cartridge" : "Choose cartridge…";
    at("start-hint").textContent = selecting ? "Checking cartridge…" : rom?.name ?? "ROM-only, MBC1, MBC2, MBC3 or MBC5 cartridge";
    at("players").hidden = !session.peer;
    p1.disabled = p2.disabled = busy;
    p1.setAttribute("aria-pressed", String(player === 1));
    p2.setAttribute("aria-pressed", String(player === 2));
    at("rom-name").textContent = selectedRom()?.name ?? "Empty";
    const mode = !color ? "DMG" : color.compatibility() ? "CGB · DMG mode" : color.doubleSpeed() ? "CGB 2×" : "CGB 1×";
    at("machine-status").textContent = `${running ? "Running" : "Paused"} · ${mode} · ${ticks.toLocaleString()} clocks · Frame ${session.frame.toLocaleString()}`;
    at("machine-error").textContent = error ?? "";
    at("debug-status").textContent = at("debug-detail").textContent = debuggerStatus(debug.stop, undefined, running, gameBoyLocation);
    joypad(running && !session.sequence);
    walkthrough(runnable);
    audio.refresh({ running, normal: speed.normal, unavailable });
    const selected = player === 1 ? battery : peerBattery;
    at("battery").hidden = !selected;
    at("battery-status").textContent = selected?.status ?? "";
    keep.hidden = !selected?.detached;
    keep.disabled = importSave.disabled = exportSave.disabled = !selected || running || busy;
    button("show-banks").hidden = player !== 1 || !machine.cartridge.controller;
    if (update("banks")) history(debug.switches);
    if (update("rom")) cartridge(player === 1 ? machine : session.peer!, player === 1);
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
      if (wantMemory) {
        // A pinned inspector bank must never change the debugger's instruction stream.
        const pinned = vram.value && !vram.hidden ? Number(vram.value) : undefined;
        const view = pinned === undefined ? image : captureMemory(address => readGameBoyStorage(machine, address, pinned));
        memory.refreshImage(view, cpu.pc);
      }
      if (wantCode) {
        const { banks } = machine.cartridge;
        code.refresh(cpu, image, debug.recent, address => gameBoyBank(banks, address));
      }
    }
  }

  function replace(next: typeof session, first: BatterySource = "power", second: BatterySource = "power") {
    flush();
    battery = connectBattery(next.machine.cartridge, first);
    peerBattery = next.peer && connectPeer(next.peer.cartridge, second);
    execution.reset(); debug.reset(); memory.reset(); intervals.clearStep();
    session = next;
    vram.value = "";
    if (!session.peer) player = 1;
    romStatus.textContent = "";
  }

  function preferred(file: GameBoyFile): GameBoyModel {
    if (file.image.compatibility === "color-only") return "cgb";
    try {
      const saved = localStorage.getItem("dromaios:game-boy:model:" + file.image.sha256);
      if (saved === "dmg" || saved === "cgb") return saved;
    } catch { /* Run without a remembered model. */ }
    return file.image.compatibility === "dual" ? "cgb" : "dmg";
  }
  function fresh(first = rom, second = peerRom, linked = !!session.peer, hardware?: GameBoyModel) {
    const current = first && first === rom && session.machine.cartridge.loaded;
    const choice = linked || !first ? "dmg" : hardware ?? (current ? session.model : preferred(first));
    return createGameBoySession(first?.image ?? null, guide, undefined, linked && first ? (second ?? first)?.image : undefined, choice);
  }

  // Changing one slot restarts the pair. Keep the other player's unsaved
  // preview in memory without adopting it as that player's local battery.
  function changeSlot(next: typeof session, imported?: Uint8Array, changed = player) {
    function source(slot: 1 | 2, target: typeof session.machine | undefined): BatterySource {
      if (!target) return "power";
      const other = slot === 1 ? session.machine : session.peer;
      const preview = slot === 1 ? battery : peerBattery;
      let bytes = slot === changed ? imported : undefined;
      if (slot !== changed && preview?.detached && other && other.cartridge.image?.sha256 === target.cartridge.image?.sha256) {
        bytes = other.cartridge.batteryBytes(unixSeconds());
      }
      if (!bytes) return "power";
      target.cartridge.loadBattery(bytes, unixSeconds());
      return "import";
    }
    replace(next, source(1, next.machine), source(2, next.peer));
  }

  function select(slot: 1 | 2) {
    player = slot;
    romStatus.textContent = slot === 1 ? "" : "P2 · independent save. Memory and debugger follow P1.";
    refresh("rom");
  }
  p1.onclick = () => select(1);
  p2.onclick = () => select(2);
  button("show-serial").onclick = () => workspace.show("serial");
  run.onclick = () => { resume(); screen.focus({ preventScroll: true }); };
  pause.onclick = () => execution.stop();
  step.onclick = () => { intervals.begin("step"); debug.run(); execution.step(); };
  frame.onclick = () => resume({ kind: "frame", frame: (session.frame + 1) >>> 0 });
  power.onclick = () => { replace(fresh()); refresh(); };
  model.onchange = () => {
    if (!rom || model.disabled) return;
    const hardware = model.value === "cgb" ? "cgb" : "dmg";
    replace(fresh(rom, peerRom, false, hardware));
    try { localStorage.setItem("dromaios:game-boy:model:" + rom.image.sha256, hardware); }
    catch { romStatus.textContent = "Console selection is for this session only."; }
    refresh();
  };
  linkToggle.onclick = () => {
    if (!rom || linkToggle.disabled) return;
    changeSlot(fresh(rom, peerRom, !session.peer), undefined, 2);
    refresh();
  };
  nextByte.onclick = () => resume({ kind: "byte" });
  nextBit.onclick = () => resume({ kind: "bit" });
  window.addEventListener("blur", () => execution.stop());
  window.addEventListener("pagehide", flush);
  keep.onclick = () => { (player === 1 ? battery : peerBattery)?.useSave(); romStatus.textContent = ""; refresh(); };
  importSave.onclick = () => saveFile.click();
  saveFile.onchange = async () => {
    const chosen = saveFile.files?.[0];
    const selected = selectedRom();
    if (!chosen || !selected || importSave.disabled) return;
    selecting = true; refresh();
    try {
      const bytes = await readGameBoySave(chosen, selected.image);
      changeSlot(fresh(), bytes);
      romStatus.textContent = (player === 1 ? battery : peerBattery)?.detached
        ? "Use this save to keep it. Power on discards the preview." : "Imported save matches local RAM.";
    } catch (error) { romStatus.textContent = (error as Error).message; }
    finally { selecting = false; saveFile.value = ""; refresh(); }
  };
  exportSave.onclick = () => {
    const selected = selectedRom(), board = player === 1 ? session.machine : session.peer;
    if (!selected || !board) return;
    const suffix = session.peer ? `-p${player}.sav` : ".sav";
    downloadImage(selected.name.replace(/\.[^.]*$/, "") + suffix, board.cartridge.batteryBytes(unixSeconds()));
  };
  start.onclick = () => rom ? run.click() : load.click();
  load.onclick = () => file.click();
  file.onchange = () => {
    const chosen = file.files?.[0];
    if (chosen) void insert(player, chosen);
    file.value = "";
  };
  const showLibrary = createCartridgeLibraryView(at("library"), library, {
    insert, removed(message) { romStatus.textContent = message; },
  });
  browseLibrary.onclick = () => showLibrary(rom?.image.sha256, session.peer?.cartridge.image?.sha256);

  async function insert(slot: 1 | 2, source: File | string) {
    if (load.disabled || (slot === 2 && !session.peer)) return;
    selecting = true; romStatus.textContent = "Checking cartridge…"; refresh();
    try {
      const { file: next, remember } = await library.prepare(source);
      // When the consoles started with one shared image, changing P1
      // leaves that image inserted in P2, even across a reload.
      const shared = slot === 1 && session.peer && !peerRom ? rom : undefined;
      const first = slot === 1 ? next : rom;
      const second = slot === 2 ? next : peerRom ?? shared;
      changeSlot(fresh(first, second), undefined, slot);
      rom = first;
      peerRom = second;
      player = slot;
      try {
        await remember(slot, shared?.image.sha256);
        romStatus.textContent = "Remembered in this browser";
      } catch {
        romStatus.textContent = "Loaded for this session. Check the cartridge selections after a reload.";
      }
    } catch (error) { romStatus.textContent = (error as Error).message; }
    finally { selecting = false; refresh(); }
  }

  refresh();
  void (async () => {
    const warnings = new Set<string>();
    try {
      for (const slot of [1, 2] as const) {
        try {
          const restored = await library.restore(slot);
          if (slot === 1) rom = restored.file;
          else peerRom = restored.file;
          if (restored.warning) warnings.add(restored.warning);
        } catch { warnings.add(`Reselect the P${slot} cartridge.`); }
      }
      if (rom) replace(fresh());
      if (warnings.size) romStatus.textContent = [...warnings].join(" ");
      else if (rom) romStatus.textContent = "Remembered in this browser";
    } finally { selecting = false; refresh(); }
  })();
}
