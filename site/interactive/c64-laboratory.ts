import { create6510Commodore64 } from "../../src/machines/generated/6510/commodore-64.js";
import type { C64Firmware } from "../../src/machines/6510/commodore-64/bus.js";
import { c64SampleRate } from "../../src/machines/6510/commodore-64/sound.js";
import { createSampledMachineSound } from "./machine-sound-view.js";
import { createCallStack } from "./call-stack-view.js";
import { c64Breakpoints, createC64Debugger, inspectC64, type C64RunTarget, type C64Stop, type MemoryView } from "./c64-debugger.js";
import { createIecView } from "./c64-iec-view.js";
import { createC64FilesView } from "./c64-files-view.js";
import { driveSpace } from "./c64-drive-debugger.js";
import { createDriveView } from "./c64-drive-view.js";
import { createDrive8 } from "./c64-drive.js";
import { createTrackView } from "./c64-track-view.js";
import { createSectorWritesView } from "./c64-sector-writes-view.js";
import type { TrackCondition } from "./c64-track.js";
import { createC64Hardware } from "./c64-hardware.js";
import { createC64Screen } from "./c64-screen.js";
import { c64Checkpoints, c64Firmware, createC64Session, restartC64, type C64Session } from "./c64-session.js";
import { createC64Walkthrough } from "./c64-walkthrough.js";
import { c64Layout } from "./c64-workspace.js";
import { create6502Inspectors } from "./6502-inspectors.js";
import { hex, type InstructionCatalogue } from "./6502-disassembly.js";
import { preview6502 } from "./6502-instruction-preview.js";
import { createBytePoints } from "./byte-points.js";
import { createCheckpointView } from "./checkpoint-view.js";
import { debuggerStatus } from "./debugger-status.js";
import { createExecutionController } from "./execution-controller.js";
import { createExecutionIntervalView } from "./execution-interval-view.js";
import { createExecutionSpeedControls } from "./execution-speed-controls.js";
import { mountInspectorWorkspace } from "./inspector-workspace.js";
import { createMemoryInspector } from "./memory-inspector.js";
import { captureMemory } from "./memory-window.js";
import { createRefreshCadence } from "./refresh-cadence.js";

for (const root of document.querySelectorAll<HTMLElement>("[data-c64-laboratory]")) mountC64(root);

function mountC64(root: HTMLElement) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const panels = [...root.querySelectorAll<HTMLElement>("[data-workspace-panel]")];
  const panel = (id: string) => panels.find(item => item.dataset.workspacePanel === id)!;
  const run = button("machine-run"), pause = button("machine-pause"), step = button("machine-step");
  const over = button("machine-over"), out = button("machine-out"), power = button("machine-power");
  const reset = button("machine-reset"), start = button("start-action");
  const file = at<HTMLInputElement>("rom-file"), load = button("rom-load"), forget = button("rom-forget");
  const catalogue: InstructionCatalogue = JSON.parse(at("instructions").textContent!);
  const guide: C64Stop[] = JSON.parse(at("guide").textContent!);
  const files = c64Firmware(() => localStorage);
  // Physical RAM and device reset state can be inspected with empty sockets.
  const idle = create6510Commodore64({ basic: null, kernal: null, characters: null });
  let session: C64Session | undefined, roms: C64Firmware | undefined, selecting = true;
  const sound = createSampledMachineSound(root, c64SampleRate);
  const debug = createC64Debugger(() => session!, catalogue);
  const execution = createExecutionController({
    canStep: () => !!session && !selecting && !checkpoints.busy,
    pauseBeforeStep: debug.beforeStep, step: debug.step,
    batchSize: 10_000, batchTimeMs: 8, scheduleAhead: true,
    schedule(callback, delay) {
      const id = window.setTimeout(callback, delay);
      return () => clearTimeout(id);
    },
    onChange() { sound.flush(); refresh(); },
  });
  execution.setDelay(1);
  const clock = () => session?.bus.timing ?? idle.clock;
  const speed = createExecutionSpeedControls(root, { clock, setPacing: execution.setPacing, changed: () => refresh("execution") });
  const intervals = createExecutionIntervalView(root, clock, "clocks", idle.clock.hertz);

  let view: MemoryView = "cpu";
  const views = [...root.querySelectorAll<HTMLButtonElement>("[data-view]")];
  const memory = createMemoryInspector(panel("memory"), "dromaios:c64:memory", () => {
    code.moved(); unit.code.moved(); points.refresh(); unit.points.refresh(); showSource();
  }, { initialAddress: 0x400, selectOnClick: true });
  function showSource() {
    if (!session) return;
    const { bus } = session, address = memory.address;
    let device: string;
    switch (view) {
      case "cpu": device = bus.readSpace(address); break;
      case "drive": device = "1541 " + driveSpace(address); break;
      case "ram": device = "RAM"; break;
      case "colour":
        device = inspectC64(bus, address, view) === undefined ? "Outside colour RAM" : "Colour RAM";
        break;
      case "vic":
        if ((address & 0xc000) !== bus.videoBank) device = "Outside bank";
        else device = (address & 0x7000) === 0x1000 ? "CHAR" : "RAM";
        break;
    }
    at("memory-source").textContent = "$" + hex(address) + " · " + device;
  }
  function changeView(next: MemoryView) {
    if (view !== next) memory.reset();
    view = next;
    at("cpu-addresses").hidden = view === "drive";
    at("drive-addresses").hidden = view !== "drive";
    for (const button of views) button.setAttribute("aria-pressed", String(button.dataset.view === view));
  }
  for (const button of views) button.onclick = () => {
    changeView(button.dataset.view as MemoryView);
    if (view === "drive" && session?.bus.drive) memory.browse(session.bus.drive.machine.cpu.snapshot().pc);
    if (view === "vic" && session && (memory.address & 0xc000) !== session.bus.videoBank) {
      memory.browse(session.bus.videoBank + session.bus.video.screenBase());
    }
    if (view === "colour" && session && inspectC64(session.bus, memory.address, view) === undefined) {
      memory.browse(0xd800);
    }
    refresh("memory");
  };
  function browse(address: number, next: MemoryView = "cpu") {
    changeView(session ? next : "ram");
    memory.browse(address);
    workspace.show("memory");
    refresh("memory");
  }
  for (const link of root.querySelectorAll<HTMLButtonElement>("[data-address]")) {
    link.onclick = () => browse(parseInt(link.dataset.address!, 16));
  }
  const points = createBytePoints(panel("debugger"), debug, memory, () => { code.draw(); points.refresh(); },
    "c64", 0, c64Breakpoints, at("cpu-addresses"));
  const unitMemory = (address: number) => browse(address, "drive");
  const unit = createDriveView(panel, catalogue, memory, unitMemory, debug.drive);
  memory.controls.addEventListener("input", unit.points.refresh);
  memory.controls.addEventListener("input", points.refresh);
  const { code, instruction, registers } = create6502Inspectors(panel, catalogue, memory, browse, points.breaks);
  const calls = createCallStack(root, {
    stackName: "SP", stackWidth: 2, label: point => point.space,
    browse(address) { browse(address); workspace.show("code"); },
  })!;
  const hardware = createC64Hardware(panel, browse);
  const screen = createC64Screen(root, () => session, () => refresh("screen"), cell => {
    hardware.select(cell); workspace.show("video"); refresh("video");
  });
  function powerOn() {
    const next = restartC64(roms!, session);
    replace(next);
    return next;
  }
  const elite = JSON.parse(at("elite-guide").textContent!);
  const drive = createDrive8(panel("drive"), JSON.parse(at("disk-guide").textContent!), {
    current: () => session, power: powerOn, resume, browse,
    loader() { workspace.show("walkthrough"); resume(elite.loader[0]); },
    loadRom() {
      if (roms?.drive) { powerOn(); refresh(); }
      else file.click();
    },
    select(busy) { selecting = busy; refresh(); },
  });
  const directory = createC64FilesView(panel("files"), debug.files, browse, edge => {
    showIec();
    serial.select(edge);
  }, showTrack, (address, drive) => {
    if (drive) { unit.code.browse(address); showDrive(); }
    else { code.browse(address); workspace.show("code"); refresh("code"); }
  });
  const track = createTrackView(panel("gcr"), debug.drive.track, showFile, unitMemory);
  const sectorWrites = createSectorWritesView(panel("drive"), debug.drive.track, showTrack,
    pc => { unit.code.browse(pc); showDrive(); });
  function showTrack(point?: TrackCondition) {
    workspace.show("gcr");
    refresh("gcr");
    if (point) track.select(point);
  }
  for (const link of root.querySelectorAll<HTMLButtonElement>("[data-show-gcr]")) link.onclick = () => showTrack();
  button("gcr-hit").onclick = () => showTrack(debug.drive.track.hit);
  button("disk-files").onclick = button("debug-files").onclick = () => {
    workspace.show("files"); refresh("files");
  };
  button("files-drive").onclick = () => { workspace.show("drive"); refresh("drive"); };
  function showFile(name: string, offset: number) {
    directory.select(name, offset);
    workspace.show("files");
    refresh("files");
  }
  button("file-hit").onclick = () => {
    const hit = debug.files.hit!;
    showFile(hit.name, hit.offset);
  };
  const serial = createIecView(panel("iec"), debug.iec, showFile);
  function showIec() {
    workspace.show("iec");
    refresh("iec");
    if (debug.iec.hit) serial.select(debug.iec.hit);
  }
  button("disk-iec").onclick = button("cable").onclick = button("iec-hit").onclick = showIec;
  button("debug-iec").onclick = () => { showIec(); serial.showStops(); };
  button("iec-cia").onclick = () => browse(0xdd00);
  button("iec-drive").onclick = () => { workspace.show("drive"); refresh("drive"); };
  function showDrive() { workspace.show("drive-cpu"); refresh("drive-cpu"); }
  for (const link of root.querySelectorAll<HTMLButtonElement>("[data-show-drive]")) link.onclick = showDrive;
  for (const link of root.querySelectorAll<HTMLButtonElement>("[data-show-via]")) link.onclick = () => {
    const id = link.dataset.showVia!;
    workspace.show(id); refresh(id);
  };
  for (const link of root.querySelectorAll<HTMLButtonElement>("[data-show-drive-stops]")) link.onclick = () => workspace.show("drive-stops");
  for (const link of root.querySelectorAll<HTMLButtonElement>("[data-show-iec]")) link.onclick = showIec;
  button("gcr-drive").onclick = button("unit-disk").onclick = button("files-drive").onclick;
  for (const action of ["step", "over", "out"] as const) {
    button("unit-" + action).onclick = () => { intervals.begin(action); debug.startDrive(action); execution.run(); };
  }
  const walkthrough = createC64Walkthrough(panel("walkthrough"), {
    guide, tone: JSON.parse(at("tone-guide").textContent!), elite,
    ultima: JSON.parse(at("ultima-guide").textContent!),
  }, {
    current: () => session!,
    boot(stop) { powerOn().traceDisk("bootDisk"); resume(stop); },
    sound() { workspace.show("sid"); refresh("sid"); },
    drive() { workspace.show("drive"); refresh("drive"); },
    iec: showIec,
    track: showTrack,
    driveCode(address) { unitMemory(address); showDrive(); },
    driveMemory(address) {
      unitMemory(address);
      const space = driveSpace(address);
      if (space.startsWith("VIA")) workspace.show(space.toLowerCase());
    },
    files({ name, offset }) { showFile(name, offset); },
    start(stop, text) {
      powerOn().trace(text);
      if (text) workspace.show("sid");
      else hardware.select(7 * 40 + 1);
      resume(stop);
    },
    cancel() { session!.cancel(); session!.stop = ""; refresh(); },
    resume, browse,
  });
  const checkpoints = createCheckpointView(panel("states"), c64Checkpoints(() => localStorage), {
    capture: () => session!.snapshot(),
    restore: saved => replace(createC64Session(roms!, saved)), refresh,
  });
  const { workspace, updates } = mountInspectorWorkspace(root, panels, {
    machine: "c64", storageKey: "dromaios:workspace:c64:1", defaults: c64Layout,
    controls: new Map([["memory", memory.controls], ["code", code.controls], ["drive-cpu", unit.code.controls]]), refresh,
  });

  const screenCadence = createRefreshCadence(40), inspectors = createRefreshCadence(100);
  function refresh(requested?: string) {
    const { running, error } = execution, bus = session?.bus;
    const busy = selecting || checkpoints.busy, unavailable = busy || !session;
    const now = performance.now(), started = running && pause.disabled;
    const visible = (id: string) => requested === id || updates.shouldUpdate(id, running) && panel(id).getClientRects().length > 0;
    if (bus && (screenCadence.due(now, running) || requested === "screen") && visible("screen")) screen.draw(bus);
    if (!inspectors.due(now, running) && !requested && !started) return;
    const records = execution.records.filter(record => record !== undefined);
    const runnable = !unavailable && !running && !error;
    pause.disabled = !running;
    run.disabled = step.disabled = over.disabled = !runnable;
    out.disabled = !runnable || !debug.canStepOut;
    power.disabled = unavailable || running;
    reset.disabled = power.disabled || !!bus?.interrupted;
    reset.title = bus?.interrupted ? "Finish the current 6510 instruction before resetting" : "";
    button("drive-open").hidden = !bus?.drive;
    at("interrupted").hidden = !bus?.interrupted;
    if (bus?.interrupted) at("interrupted").textContent =
      `6510 $${hex(debug.cpu.pc)} in progress · ${bus.interrupted.cycles.length} clocks elapsed · Step to finish`;
    unit.refresh(bus?.drive, visible, runnable);
    const hasDrive = !!files.name("drive");
    load.disabled = busy || running || files.ready && hasDrive;
    forget.disabled = busy || running || files.missing.length === 3 && !hasDrive;
    drive(busy, running, hasDrive, visible("drive"));
    sectorWrites(session, busy || running);
    button("file-hit").hidden = running || !debug.files.hit || debug.files.hit.disk !== bus?.drive?.disk;
    if (visible("files")) directory.refresh(session, running);
    const trackHit = debug.drive.track.hit;
    button("gcr-hit").hidden = running || !trackHit || !session?.track?.recent.includes(trackHit);
    if (visible("gcr")) track.refresh(session);
    button("iec-hit").hidden = running || !bus?.drive || !debug.iec.hit;
    if (visible("iec")) serial.refresh(session, running);
    start.disabled = busy;
    at("start").hidden = running || (bus !== undefined && bus.clock !== 6) || !!error;
    start.textContent = files.ready ? "Start BASIC" : "Load ROMs…";
    at("start-hint").textContent = files.ready ? "PAL · BASIC V2 · 64 KiB" : "Choose the missing ROMs\n" +
      files.missing.map(slot => ({ basic: "basic-901226-01.bin", kernal: "kernal-901227-03.bin", characters: "chargen-901225-01.bin", drive: "dos1541-325302-01+901229-05.bin" })[slot]).join("\n");
    for (const slot of ["basic", "kernal", "characters", "drive"] as const) at(`slot="${slot}"`).textContent = files.name(slot) ?? "Empty";
    at("machine-status").textContent = bus ? `${running ? "Running" : "Paused"} · ${bus.clock.toLocaleString()} clocks` : "Waiting for ROMs";
    const detail = bus ? debuggerStatus(debug.stop, debug.request, running) : "";
    at("debug-status").textContent = at("debug-detail").textContent = detail;
    at("machine-error").textContent = error ?? "";
    screen.enable(!unavailable && !error && bus?.clock !== 6, running);
    walkthrough.refresh(session, runnable, running, debug.target);
    checkpoints.refresh(!unavailable && !running, !busy && !running);
    points.refresh(); speed.refresh(busy);
    sound.refresh({ running, normal: speed.normal, unavailable });
    intervals.refresh({ running, unavailable, stop: error ? "error" : debug.stop?.kind ?? "step" });
    if (!session || !bus) {
      registers.show(idle.cpu.snapshot());
      at("interrupts").textContent = "Initial state · before reset";
      at("last-transfer").textContent = "";
      if (visible("memory")) memory.refresh(address => idle.ram.read(address), undefined);
      at("memory-source").textContent = "64 KiB · before reset";
      for (const id of ["cia1", "cia2"] as const) if (visible(id)) hardware[id](idle);
      return;
    }
    const cpu = debug.cpu;
    if (visible("keyboard")) screen.keyboard(session);
    for (const id of ["video", "sid", "cia1", "cia2"] as const) if (visible(id)) hardware[id](bus);
    if (visible("bus")) hardware.bus(bus, records);
    if (visible("registers")) {
      registers.show(cpu, records.at(-1)?.record.before);
      const pending = cpu.pendingInterrupt ? ` · ${cpu.pendingInterrupt.toUpperCase()} pending` : "";
      at("interrupts").textContent = `DDR $${hex(cpu.ddr, 2)} · port $${hex(cpu.port, 2)} · pins $${hex(bus.peek(1), 2)}${pending}`;
      at("last-transfer").textContent = `IRQ ${+(bus.video.irq() || bus.cia1.irq())} · CIA2 NMI ${+bus.cia2.irq()} · PC in ${bus.readSpace(cpu.pc)}`;
    }
    if (visible("stack")) calls.refresh(debug.frames, debug.trackingNote, address => ({ address, space: bus.readSpace(address) }));
    if (visible("instruction")) {
      at("preview").hidden = !!cpu.pendingInterrupt || !!bus.interrupted;
      at("pending").textContent = bus.interrupted ? "6510 instruction in progress. Step to finish." : cpu.pendingInterrupt ? `${cpu.pendingInterrupt.toUpperCase()} entry precedes the next opcode fetch.` : "";
      const { ddr, port, ...core } = cpu;
      if (!cpu.pendingInterrupt && !bus.interrupted) instruction(preview6502(core, address => bus.peek(address), catalogue, 0xa000));
    }
    const wantMemory = visible("memory"), wantCode = visible("code");
    if (wantMemory || wantCode) {
      const image = wantCode || view === "cpu" ? captureMemory(address => bus.peek(address)) : undefined;
      if (wantMemory) {
        memory.refreshImage(view === "cpu" ? image! : captureMemory(address => inspectC64(bus, address, view)), view === "drive" ? bus.drive?.machine.cpu.snapshot().pc : cpu.pc);
        showSource();
      }
      if (wantCode) code.refresh(cpu, image!, records.flatMap(({ record, bank }) =>
        record.instruction ? [{ ...record.instruction, bank }] : []).slice(-3), address => bus.readSpace(address));
    }
  }

  function replace(next?: C64Session) {
    screen.release(); session = next; execution.reset(); intervals.clearStep(); memory.reset();
    if (session) {
      session.bus.audio.sample = value => sound.observer?.(value);
      debug.reset();
    } else { screen.keyboard(undefined); debug.files.reset(undefined); debug.drive.reset(); }
    root.classList.toggle("c64-empty", !session);
    for (const button of views) button.disabled = button.dataset.view === "drive" ? !session?.bus.drive : !session && button.dataset.view !== "ram";
    changeView(session ? "cpu" : "ram");
    walkthrough.select(session?.stop ?? "");
    at("input-error").textContent = at("screen-status").textContent = "";
  }
  function resume(target?: C64RunTarget) {
    intervals.clearStep(); debug.start(target); execution.run();
  }
  run.onclick = () => { resume(); screen.focus(); };
  pause.onclick = () => execution.stop();
  step.onclick = () => { intervals.begin("step"); debug.start(); execution.step(); };
  over.onclick = () => { intervals.begin("over"); debug.over(); execution.run(); };
  out.onclick = () => { intervals.begin("out"); debug.out(); execution.run(); };
  reset.onclick = () => {
    session!.cancel(); session!.stop = ""; session!.bus.cpu.reset(); replace(session); refresh();
  };
  power.onclick = () => { powerOn(); refresh(); };
  start.onclick = () => files.ready ? resume(walkthrough.prompt) : load.click();
  load.onclick = () => file.click();
  async function firmware(work: () => Promise<boolean>) {
    selecting = true; refresh();
    at("disk-error").textContent = at("start-error").textContent = "";
    try {
      const stored = await work();
      roms = files.ready ? await files.roms() : undefined;
      replace(roms ? createC64Session(roms) : undefined);
      at("rom-status").textContent = !stored ? "Browser storage is unavailable or a saved ROM failed verification."
        : files.missing.length === 3 ? "" : "Files verified and remembered locally.";
    } catch (cause) { at("disk-error").textContent = at("rom-status").textContent = at("start-error").textContent = (cause as Error).message; }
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
