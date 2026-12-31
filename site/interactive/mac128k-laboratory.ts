import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import type { MacDrive } from "../../src/machines/68000/mac-128k/floppy.js";
import { macSoundSampleRate, macViaHz } from "../../src/machines/68000/mac-128k/timing.js";
import { createSampledMachineSound } from "./machine-sound-view.js";
import { renderMac128kScreen } from "../../src/machines/68000/mac-128k/board.js";
import { romImages } from "../../src/machines/generated/68000/mac-128k.js";
import { readRomFile } from "./rom-file.js";
import { localMediaStorage, packLocalFile } from "./rom-storage.js";
import { downloadDiskImage } from "./disk-download.js";
import { Mac128kSession, readMacDisk, type LabDisk, type MacCheckpoint } from "./mac128k-session.js";
import { bindMacKeyboard, commandKey } from "./mac128k-keyboard.js";
import { queueMacButton } from "./mac128k-pointer.js";
import { createExecutionController } from "./execution-controller.js";
import { createExecutionSpeedControls } from "./execution-speed-controls.js";
import { createExecutionIntervalView } from "./execution-interval-view.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";
import { createCheckpointView } from "./checkpoint-view.js";
import { createScreenComparisonView } from "./screen-comparison-view.js";
import { compareMacScreens } from "./mac128k-screen-comparison.js";
import { createWorkspace } from "./workspace/dock.js";
import { mountWorkspaceControls } from "./workspace/controls.js";
import { createInstructionDebugger } from "./instruction-debugger.js";
import { macBreakpointRegister, macCodeAddress } from "./mac128k-breakpoints.js";
import { stepOverMac128k } from "./mac128k-step-over.js";
import { macCallStackView } from "./mac128k-call-stack-view.js";
import { macTrapBreakpoint, macTrapCatalogue, type MacToolboxTrap } from "./mac128k-toolbox.js";
import type { MacFileTrap } from "./mac128k-file-manager.js";
import { macTrapHistoryView, type TrapLinks } from "./mac128k-toolbox-view.js";
import { expand68000Names } from "./68000-disassembly.js";
import { macDisassembly, macRegisters, macWindows } from "./mac128k-inspector-view.js";
import { macEventView } from "./mac128k-event-view.js";
import { createMacEventStops } from "./mac128k-event-stops.js";
import { describeMacPixelChange, watchMacPixel } from "./mac128k-pixel.js";
import { createMacPixelInspector } from "./mac128k-pixel-view.js";
import { createMacRegionView } from "./mac128k-region-view.js";
import { createMacMemoryView } from "./mac128k-memory-view.js";
import { diskHeapResource } from "./mac128k-heap.js";
import { MacHeapHistory, type PendingReload } from "./mac128k-heap-history.js";
import { macHeapView } from "./mac128k-heap-view.js";
import { macClipboardView } from "./mac128k-clipboard-view.js";
import { createMacMfsView } from "./mac128k-mfs-view.js";
import { blockText, changeText, creationText, diskCompletionText, fileTransferText, macDiskIOView, sectorWriteText } from "./mac128k-disk-io-view.js";
import { matchesSectorWrite } from "./mac128k-sector-writes.js";
import { createMacMemoryWatches } from "./mac128k-memory-watches.js";
import type { DataReadObserver } from "../../src/components/cpus/word-memory.js";
import { macBoundaryText, macStorage, macStopMatches, type MacLabStop } from "./mac128k-inspection.js";
import { hex } from "./hex.js";
import { memoryAddressText, memoryLink } from "./memory-link.js";
import { macLayout, macWorkspaceKey, migrateMacWorkspace } from "./mac128k-workspace.js";

type LabCheckpoint = MacCheckpoint & { pendingReload?: PendingReload };

for (const root of document.querySelectorAll<HTMLElement>("[data-mac-laboratory]")) mount(root);

function mount(root: HTMLElement): void {
  const at = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-${name}]`)!;
  const button = (name: string) => at<HTMLButtonElement>(name);
  const toolboxEntries: MacToolboxTrap[] = JSON.parse(at("mac-toolbox").textContent!);
  const fileEntries: MacFileTrap[] = JSON.parse(at("mac-files").textContent!);
  const catalogue = macTrapCatalogue(toolboxEntries, fileEntries);
  const session = new Mac128kSession(catalogue), storage = () => localStorage;
  const romStore = localMediaStorage(storage, "dromaios:mac128k:rom:1", romImages.firmware.size, file => readRomFile(file, romImages.firmware));
  const saves = namedCheckpoints<LabCheckpoint>(storage, "dromaios:mac128k:checkpoint:1",
    state => compressCheckpoint(JSON.stringify(state)), async text => {
      const limit = 10_000_000; // Up to four 400 KiB disks, sector tags and 512 KiB RAM as JSON byte arrays.
      const decoded = await expandCheckpoint(text, limit);
      if (decoded.length > limit) throw new RangeError("Macintosh checkpoint is too large.");
      return JSON.parse(decoded);
    });
  const canvas = at<HTMLCanvasElement>("screen"), context = canvas.getContext("2d", { alpha: false })!;
  const command = button("command");
  const showCommand = () => command.setAttribute("aria-pressed", String(session.board?.via.keyHeld(commandKey) ?? false));
  const forgetHostKeys = bindMacKeyboard(canvas, () => session.board?.via, showCommand);
  const frame = context.createImageData(canvas.width, canvas.height);
  frame.data.fill(255);
  const message = at("message"), status = at("execution"), notice = at("screen-notice");
  let loading = true, lastDraw = -Infinity, captured: number | null = null;
  // Stepping through a disk request can take as long as running to a named stop.
  let latest: ReturnType<Mac128kSession["step"]> | undefined;
  const currentCpu = () => latest?.after ?? session.board!.cpu.snapshot();
  const debug = createInstructionDebugger(20_000_000, name => macBreakpointRegister(currentCpu(), name));
  const stops: MacLabStop[] = JSON.parse(at("mac-stops").textContent!);
  const showRegisters = macRegisters(at("register-panel"));
  const names = expand68000Names(JSON.parse(at("mac-opcodes").textContent!));
  const trapStop = at<HTMLSelectElement>("trap-stop");
  for (const { opcode, name } of catalogue.traps) trapStop.add(new Option(name, String(opcode)));
  let trapBreakpoint: ReturnType<typeof macTrapBreakpoint> | undefined;
  trapStop.onchange = () => {
    trapBreakpoint = trapStop.value ? macTrapBreakpoint(Number(trapStop.value), catalogue.labels, () => session.board!) : undefined;
  };
  const trapLinks: TrapLinks = {
    ram: browseRam,
    window(record) {
      workspace.show("windows");
      at("mac-windows").querySelector<HTMLButtonElement>(`[data-window-record="${record}"] button`)?.focus();
    },
    resource(key, handle) {
      inspectDrive("internal"); files.browseStackResource(key, handle);
    },
    disk(location) {
      inspectDrive("internal"); files.browseResource(location);
    },
    drawing(rect, historical) {
      regions.selectDrawing(rect, historical); workspace.show("regions"); refreshRegions();
    },
  };
  const showCode = macDisassembly(at("code-panel"), names, stops, catalogue, trapLinks, debug);
  const showHistory = macTrapHistoryView(at("mac-toolbox-history"), catalogue, trapLinks);
  const heapHistory = new MacHeapHistory(names);
  const heap = macHeapView(at("mac-heap"), browseRam, heapHistory, (drive, fileNumber, entry) => {
    inspectDrive(drive === 1 ? "internal" : "external");
    files.compareHeapResource(fileNumber, entry, entry.handle);
  });
  function showHeap() {
    if (workspace.isOpen("heap")) workspace.show("heap");
    else workspace.move("heap", "tab", workspace.isOpen("registers") ? "registers" : "code");
  }
  button("show-heap").onclick = showHeap;
  for (const id of ["toolbox-history", "disk-io"]) {
    button("show-" + id).onclick = () => {
      if (workspace.isOpen(id)) workspace.show(id);
      else workspace.move(id, "tab", "code");
    };
  }
  const raster = at("raster");
  const chooseStop = at<HTMLSelectElement>("rom-stop"), runTo = button("run-to");
  const selectedStop = () => stops[chooseStop.selectedIndex]!;
  let runTarget = selectedStop();
  const resourceLink = button("stop-resource"), pixelLink = button("stop-pixel");
  function browseRam(address: number): void { workspace.show("memory"); memory.browse(address); }
  const eventStops = createMacEventStops();
  const showEvent = macEventView(at("mac-events"), browseRam, eventStops);
  button("show-events").onclick = () => workspace.show("events");
  const regions = createMacRegionView(at("mac-regions"), at("region-overlay"), button("region-clear"), catalogue,
    browseRam, (x, y) => pixels.select(x, y));
  const showWindows = macWindows(at("mac-windows"), browseRam, record => {
    regions.select(record); workspace.show("regions"); refreshRegions();
  });
  button("window-list").onclick = () => workspace.show("windows");
  function showStopDescription(): void {
    const { description, pointer, resource } = selectedStop();
    const output = at("stop-description");
    const pixel = /^Inspect pixel \((\d+),(\d+)\)/.exec(description);
    pixelLink.hidden = !pixel;
    if (pixel) {
      pixelLink.textContent = pixel[0];
      pixelLink.onclick = () => { workspace.show("screen"); pixels.inspect(Number(pixel[1]), Number(pixel[2])); };
    }
    const text = pixel ? description.slice(pixel[0].length) : description;
    output.replaceChildren(memoryAddressText(text, browseRam, /\bRAM \$(0[0-7][0-9A-F]{4})\b/g));
    if (pointer && pointer.address < (session.board?.ram.size ?? 0x20000)) {
      output.append(" ", memoryLink(pointer.address, browseRam, `${pointer.register.toUpperCase()} → $${hex(pointer.address, 6)}`));
    }
    resourceLink.hidden = !resource;
    if (resource) resourceLink.textContent = `${resource.file} / ${resource.type} ${resource.id} +$${hex(resource.offset, 4)}`;
  }
  chooseStop.onchange = showStopDescription;
  showStopDescription();
  const step = button("step"), over = button("over"), out = button("out");
  const calls = macCallStackView(at("mac-calls"), catalogue, browseRam);
  button("show-calls").onclick = () => workspace.show("calls");
  const location = () => macStorage(currentCpu().physicalPc, session.board!.via.overlay());
  const watches = createMacMemoryWatches(() => session.board!);
  const memory = createMacMemoryView(at("mac-memory"), watches);
  const files = createMacMfsView(at("mac-mfs"), () => {
    const board = session.board;
    if (board && !execution.running && !board.via.overlay()) return { ram: board.ram, address: currentCpu().a7 & 0xffffff };
  }, browseRam, (fileNumber, key) => {
    const resource = diskHeapResource(session.board!, mfsDrive.value === "external" ? 2 : 1, fileNumber, key);
    if (!resource) throw new Error("No matching resource in the open maps on this drive.");
    heap.select(session.board!, resource);
    showHeap();
  }, session);
  const mfsDrive = at<HTMLSelectElement>("mfs-drive");
  mfsDrive.onchange = () => refreshFiles();
  function refreshFiles(): void {
    const drive = mfsDrive.value === "external" ? "external" : "internal";
    const ramAvailable = !execution.running && !loading && !checkpoints.busy && !!session.board && !session.board.via.overlay();
    files.refresh(session.diskIn(drive)?.medium, {
      otherDrive: session.diskIn(drive === "internal" ? "external" : "internal")?.medium,
      setAside: session.setAsideDisk(drive)?.medium,
    }, execution.running, ramAvailable, execution.steps);
  }
  function inspectDrive(drive: MacDrive): void {
    mfsDrive.value = drive;
    workspace.show("mfs");
    refreshFiles();
  }
  const stopCompletion = at<HTMLInputElement>("stop-completion");
  const stopWrite = at<HTMLSelectElement>("stop-write"), stopSector = at<HTMLInputElement>("stop-sector");
  stopWrite.onchange = () => { stopSector.hidden = stopWrite.value !== "sector"; };
  const showDiskIO = macDiskIOView(at("mac-disk-io"), names, browseRam, (drive, offset, expected) => {
    inspectDrive(drive); files.browseImageOffset(offset, expected);
  });
  const showClipboard = macClipboardView(at("mac-clipboard"), browseRam, (file, offset) => {
    inspectDrive("internal"); files.browseData(file, offset);
  });
  resourceLink.onclick = () => {
    const resource = selectedStop().resource;
    if (resource) trapLinks.disk(resource);
  };
  const sound = createSampledMachineSound(root, macSoundSampleRate);
  const advance = (onRead?: DataReadObserver) => session.step(onRead, sound.observer);
  let pixelWatch: ReturnType<typeof watchMacPixel> | undefined;
  const execution = createExecutionController({
    step() {
      const previousEvent = session.events.last;
      const capture = watches.capture(advance);
      const { record, caller, read, write } = capture;
      latest = record;
      debug.observeBoundary();
      const change = pixelWatch?.observe();
      const pixelDetail = change && describeMacPixelChange(change, latest, names);
      const deliveryDetail = eventStops.hit(previousEvent, session.events.last);
      const { completed, files: transfers, creations, changes, sectors } = session.diskIO;
      const sector = sectors.committed;
      const sectorDetail = sector && matchesSectorWrite(sector, stopWrite.value, stopSector.valueAsNumber)
        ? sectorWriteText(sector) : undefined;
      const fileDetail = changes.blocks.hit ? blockText(changes.blocks.hit)
        : changes.hit ? changeText(changes.hit) : creations.hit ? creationText(creations.hit)
        : completed && (completed.hits.length || stopCompletion.checked)
        ? diskCompletionText(completed, names) : transfers.completed && fileTransferText(transfers.completed);
      const diskDetail = sectorDetail && fileDetail ? sectorDetail + " · " + fileDetail : sectorDetail ?? fileDetail;
      const heapDetail = heapHistory.observe(session.board!, record);
      if (read || write) {
        const operation = macBoundaryText(record, names), details: string[] = [];
        if (read) {
          const mirror = read.busAddress === read.address ? "" : ` via $${hex(read.busAddress, 6)}`;
          const detail = `Read RAM $${hex(read.address, 6)}${mirror} = $${hex(read.value, 2)}`;
          memory.showHit(read, caller, `${detail} · ${operation}`); details.push(detail);
        }
        if (write) {
          const detail = `RAM $${hex(write.address, 6)} · $${hex(write.before, 2)} → $${hex(write.value, 2)}`;
          memory.showHit(write, caller, `${detail} · ${operation}`); details.push(detail);
        }
        if (pixelDetail) details.push(pixelDetail);
        else if (!heapDetail) details.push(operation); // The heap event already identifies the writer.
        if (deliveryDetail) details.push(deliveryDetail);
        if (diskDetail) details.push(diskDetail);
        if (heapDetail) details.push(heapDetail);
        debug.watchpoint(location(), details.join(" · "));
        pixelWatch = undefined;
      } else if (deliveryDetail || pixelDetail || diskDetail || heapDetail) {
        debug.event(location(), [deliveryDetail, pixelDetail, diskDetail, heapDetail].filter(Boolean).join(" · "));
        pixelWatch = undefined;
      }
      return capture;
    },
    canStep: () => !!session.board, pauseBeforeStep: () => debug.beforeStep(location, trapBreakpoint),
    batchSize: 10_000, batchTimeMs: 16,
    schedule(callback, ms) { const id = window.setTimeout(callback, ms); return () => clearTimeout(id); },
    onChange: refresh,
  });
  execution.setDelay(1);
  const clock = () => session.clock;
  const clockUnit = "VIA E periods";
  const intervals = createExecutionIntervalView(root, clock, clockUnit, macViaHz);
  const speed = createExecutionSpeedControls(root, {
    unit: clockUnit, clock, setPacing: execution.setPacing, changed: refresh,
  });
  const pixels = createMacPixelInspector(root, (x, y) => {
    pixelWatch = watchMacPixel(session.board!, x, y);
    debug.run(location()); execution.run(); canvas.focus({ preventScroll: true });
  }, browseRam, refreshRegions);
  function refreshRegions(): void {
    regions.refresh(session.board, execution.running || loading || checkpoints.busy, pixels.point);
  }
  function resetTools(restored?: LabCheckpoint): void {
    forgetHostKeys(); execution.reset(); debug.reset(); comparison.clear(); regions.reset();
    heapHistory.follow(session.board, restored ? heapHistory.resource : undefined, restored?.pendingReload);
    latest = undefined; pixelWatch = undefined;
  }
  function remember(action: () => void): void {
    try { action(); } catch { message.textContent = "The loaded media is available for this visit. Browser storage is unavailable."; }
  }
  const sessionPanel = at("session");
  const comparison = createScreenComparisonView(sessionPanel, (x, y) => {
    if (execution.running || loading || checkpoints.busy) { at("saved").textContent = "Pause to inspect this dot."; return; }
    workspace.show("screen"); pixels.inspect(x, y);
  });
  const checkpoints = createCheckpointView(sessionPanel, saves, {
    comparison: {
      clear: comparison.clear,
      show(name, saved) {
        comparison.show(`“${name}” → $${hex(currentCpu().physicalPc, 6)}`, () => {
          if (saved.version !== 1) throw new Error("Unknown Macintosh checkpoint version.");
          return compareMacScreens(saved.hardware, session.board!);
        });
      },
    },
    capture: () => ({ ...session.capture(), pendingReload: heapHistory.pendingReload }),
    restore(state) {
      session.restore(state); resetTools(state);
      ramSize.value = String(session.board!.ram.size / 1024);
      for (const drive of drives) remember(drive.rememberDisk);
    },
    refresh,
  });
  const run = button("run"), pause = button("pause"), power = button("power");
  const ramSize = at<HTMLSelectElement>("ram-size");
  const powerOn = () => session.powerOn(ramSize.value === "512" ? 512 : 128);
  const model = document.querySelector<HTMLElement>("[data-mac-model]")!;
  const loadRom = button("load-rom"), romName = at("rom-name");
  const drives = [driveControls("internal"), driveControls("external")];
  function refresh(): void {
    const running = execution.running, paused = !running && !loading && !checkpoints.busy;
    const unavailable = !session.board || loading || checkpoints.busy;
    speed.refresh(unavailable);
    intervals.refresh({ running, unavailable, stop: execution.error ? "error" : debug.stop?.kind });
    sound.refresh({ running, normal: speed.normal, unavailable });
    run.disabled = !paused || !session.board || !!execution.error;
    step.disabled = over.disabled = runTo.disabled = run.disabled;
    calls.refresh(session.calls.frames, paused, session.board);
    showHistory(session.calls.history, session.board, paused, !!session.disk, execution.steps);
    showDiskIO(session.diskIO, session.board, paused);
    heap.refresh(session.board, paused);
    out.disabled = run.disabled || !calls.selected;
    chooseStop.disabled = trapStop.disabled = !paused;
    resourceLink.disabled = !paused || !session.disk;
    pixelLink.disabled = !paused;
    pause.disabled = !running;
    power.disabled = !paused || !session.rom;
    ramSize.disabled = !paused;
    if (session.board) {
      model.textContent = `${session.board.ram.size / 1024}K`;
      at("ram-end").textContent = `$${hex(session.board.ram.size - 1, 6)}`;
    }
    loadRom.disabled = !paused;
    for (const drive of drives) drive.refresh(paused);
    checkpoints.refresh(paused && !!session.board, paused);
    status.textContent = execution.error ?? (running ? "Running" : session.board ? "Paused" : "Waiting for ROM");
    if (running && debug.request === "target") status.textContent = `Running to ${runTarget.label}…`;
    if (running && debug.request === "over") status.textContent = "Stepping over…";
    if (running && debug.request === "out") status.textContent = "Stepping out…";
    if (running && pixelWatch) status.textContent = `Waiting for pixel (${pixelWatch.x},${pixelWatch.y}) to change…`;
    const stop = debug.stop;
    if (stop?.kind === "breakpoint") status.textContent = stop.detail
      ? `Stopped before ${stop.detail} · $${hex(stop.location.address, 6)}`
      : `Breakpoint at ${macCodeAddress({ ...stop.location, condition: stop.condition })}`;
    if (stop?.kind === "target") {
      status.textContent = `Stopped at ${runTarget.label} · $${hex(stop.location.address, 6)}`;
    }
    if (stop?.kind === "over" || stop?.kind === "out") status.textContent = `${stop.detail} · $${hex(stop.location.address, 6)}`;
    if (stop?.kind === "pause" && stop.detail) status.textContent = stop.detail;
    if (stop?.kind === "limit") status.textContent = "Stop not reached within the instruction limit.";
    if (stop?.kind === "event" || stop?.kind === "watchpoint") status.textContent = stop.detail!;
    if (!running) release();
    command.disabled = !session.board || loading || checkpoints.busy;
    showCommand();
    romName.textContent = session.rom?.name ?? "No ROM loaded";
    mfsDrive.disabled = !paused;
    refreshFiles();
    showClipboard(session.board, paused);
    showWindows(session.board, running);
    showEvent(session.events.last, paused);
    refreshRegions();
    notice.hidden = !!session.board;
    raster.hidden = !session.board;
    pixels.refresh(paused ? session.board : undefined, !step.disabled);
    const draw = session.board && (!running || performance.now() - lastDraw >= 40);
    const cpu = draw ? (execution.error ? session.board!.cpu.snapshot() : currentCpu()) : undefined;
    memory.refresh(paused ? session.board : undefined, execution.error ? -1 : execution.steps, cpu?.physicalPc);
    if (session.board && cpu) {
      showRegisters(cpu, execution.error ? undefined : latest?.before);
      showCode(session.board, cpu, execution.records, session.calls.returnedTrap, paused && !!session.disk);
      const pixels = renderMac128kScreen(session.board);
      for (let i = 0, rgb = 0; i < pixels.length; i++, rgb += 4) {
        frame.data[rgb] = frame.data[rgb + 1] = frame.data[rgb + 2] = pixels[i]!;
      }
      context.putImageData(frame, 0, 0); lastDraw = performance.now();
    }
  }

  run.onclick = () => { debug.run(location()); execution.run(); canvas.focus({ preventScroll: true }); };
  step.onclick = () => { debug.run(location()); execution.step(); };
  over.onclick = () => {
    stepOverMac128k(session.board!, debug, () => latest!);
    intervals.begin("over"); execution.run(); canvas.focus({ preventScroll: true });
  };
  out.onclick = () => {
    session.calls.stepOut(session.board!, debug, calls.selected!, catalogue.labels);
    intervals.begin("out"); execution.run(); canvas.focus({ preventScroll: true });
  };
  runTo.onclick = () => {
    runTarget = selectedStop();
    debug.runTo(location(), runTarget.address, runTarget.space, {
      when: () => macStopMatches(session.board!, runTarget, { cpu: currentCpu() }) });
    execution.run(); canvas.focus({ preventScroll: true });
  };
  pause.onclick = () => { release(); pixelWatch = undefined; debug.pause(location()); execution.stop(); };
  power.onclick = () => { resetTools(); powerOn(); message.textContent = ""; refresh(); };

  function loader<T>(control: HTMLButtonElement, input: HTMLInputElement,
    store: { prepare(file: File): Promise<{ media: T; stored: string }>; remember(stored: string): void }, install: (media: T) => void): void {
    control.onclick = () => input.click();
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file || control.disabled) return;
      loading = true; message.textContent = `Checking ${file.name}…`; refresh();
      try {
        const { media, stored } = await store.prepare(file);
        install(media); message.textContent = `Loaded ${file.name}.`; remember(() => store.remember(stored));
      } catch (error) { message.textContent = error instanceof Error ? error.message : String(error); }
      finally { input.value = ""; loading = false; refresh(); }
    };
  }
  loader(loadRom, at<HTMLInputElement>("rom-file"), romStore, rom => { session.rom = rom; powerOn(); resetTools(); });

  function driveControls(drive: MacDrive) {
    const prefix = drive === "internal" ? "" : "external-";
    const store = localMediaStorage(storage, `dromaios:mac128k:${prefix}disk:1`, Mac400kDisk.size, readMacDisk);
    const load = button(prefix + "load-disk"), eject = button(prefix + "eject"), inspect = button(prefix + "inspect-disk");
    const copy = button(prefix + "disk-copy"), save = button(prefix + "disk-export");
    const name = at(prefix + "disk-name"), mode = at(prefix + "disk-mode");
    const aside = at(prefix + "set-aside"), asideName = at(prefix + "aside-name");
    const insert = button(prefix + "aside-insert"), remove = button(prefix + "aside-remove"), exportCopy = button(prefix + "aside-export");
    let wasEjected = false;
    function rememberDisk() {
      const disk = session.diskIn(drive);
      if (disk) store.remember(packLocalFile(disk.name, disk.medium.exportImage()));
      else store.forget();
    }
    loader(load, at<HTMLInputElement>(prefix + "disk-file"), store, disk => session.mount(disk, drive));
    inspect.onclick = () => inspectDrive(drive);
    function changeDisk(choice?: "ejected" | "setAside") {
      if (choice) session.reinsert(drive, choice);
      else session.eject(drive);
      message.textContent = "";
      remember(rememberDisk);
      refresh();
    }
    eject.onclick = () => changeDisk(session.ejectedDisk(drive) ? "ejected" : undefined);
    insert.onclick = () => changeDisk("setAside");
    remove.onclick = () => {
      const other = session.setAsideDisk(drive)!;
      if (other.medium.writable && !confirm(`Remove the writable copy of ${other.name}? Unexported edits will be lost.`)) return;
      session.forgetSetAside(drive);
      refresh();
    };
    copy.onclick = () => {
      session.diskIn(drive)!.medium.enableWrites();
      message.textContent = "Choose Fresh power-on to boot with writing enabled.";
      refresh();
    };
    function exportDisk(disk: LabDisk) {
      const filename = downloadDiskImage(disk.name, ".img", disk.medium.exportImage());
      message.textContent = `Exported ${filename}.`;
    }
    save.onclick = () => exportDisk((session.diskIn(drive) ?? session.ejectedDisk(drive))!);
    exportCopy.onclick = () => exportDisk(session.setAsideDisk(drive)!);
    return {
      refresh(paused: boolean) {
        const inserted = session.diskIn(drive), ejected = session.ejectedDisk(drive);
        const disk = inserted ?? ejected, other = session.setAsideDisk(drive);
        if (ejected && !wasEjected) {
          message.textContent = "";
          remember(store.forget);
        }
        wasEjected = !!ejected;
        load.disabled = !paused || !!(disk && other);
        eject.textContent = ejected ? "Reinsert" : "Eject";
        eject.setAttribute("aria-label", ejected ? `Reinsert ${ejected.name}` : "Eject");
        eject.disabled = !paused || !disk;
        inspect.disabled = !paused || !inserted;
        copy.disabled = inspect.disabled || !!inserted?.medium.writable;
        save.disabled = !paused || !disk?.medium.writable;
        name.textContent = ejected ? `Ejected ${ejected.name}` : inserted?.name ?? "Drive empty";
        mode.textContent = disk ? (disk.medium.writable ? "Writable copy" : "Write-protected") : "";
        aside.hidden = !other;
        if (other) {
          asideName.textContent = `Set aside · ${other.name}`;
          insert.setAttribute("aria-label", `Reinsert ${other.name}`);
          insert.disabled = !paused || !!inserted;
          remove.disabled = !paused;
          exportCopy.hidden = !other.medium.writable;
          exportCopy.disabled = !paused;
        }
      },
      rememberDisk,
      async restore() {
        const disk = await store.restore();
        if (disk) session.mount(disk, drive);
      },
    };
  }

  command.onclick = () => {
    const via = session.board!.via;
    via.setKey(commandKey, !via.keyHeld(commandKey));
    canvas.focus({ preventScroll: true }); refresh();
  };

  function point(event: PointerEvent) {
    const box = canvas.getBoundingClientRect();
    const scale = (offset: number, length: number, dots: number) => Math.max(0, Math.min(dots - 1, Math.floor(offset * dots / length)));
    return { x: scale(event.clientX - box.left, box.width, canvas.width), y: scale(event.clientY - box.top, box.height, canvas.height) };
  }
  canvas.onpointermove = event => {
    if (execution.running && event.isPrimary) session.pointer.target = point(event);
  };
  canvas.onpointerdown = event => {
    if (!execution.running || !event.isPrimary || event.button !== 0 || captured !== null) return;
    canvas.focus({ preventScroll: true });
    captured = event.pointerId; canvas.setPointerCapture(captured);
    queueMacButton(session.pointer, point(event), true); event.preventDefault();
  };
  function release(): void {
    if (captured === null) return;
    const id = captured; captured = null;
    queueMacButton(session.pointer, session.pointer.target!, false);
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  canvas.onpointerup = event => {
    if (event.pointerId === captured && event.button === 0) { session.pointer.target = point(event); release(); }
  };
  canvas.onpointercancel = canvas.onlostpointercapture = event => { if (event.pointerId === captured) release(); };
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", () => { if (document.hidden) release(); });

  const panels = [...root.querySelectorAll<HTMLElement>("[data-workspace-panel]")].map(content => ({
    content, id: content.dataset.workspacePanel!, title: content.dataset.panelTitle!, detail: content.dataset.panelDetail,
    ...(content.dataset.workspacePanel === "memory" && { controls: memory.controls }),
  }));
  const layoutStatus = document.createElement("span");
  layoutStatus.setAttribute("role", "status"); layoutStatus.className = "workspace-status";
  try { migrateMacWorkspace(localStorage); } catch { /* The default layout also works without storage. */ }
  const workspace = createWorkspace(at("workspace-root"), at("workspace-panels"), panels, {
    defaults: macLayout, storageKey: macWorkspaceKey, onShow: refresh,
    onStatus: text => { layoutStatus.textContent = text; },
  });
  mountWorkspaceControls(document.querySelector<HTMLElement>("[data-workspace-controls]")!, workspace, layoutStatus);
  refresh();
  void Promise.allSettled([romStore.restore(), ...drives.map(drive => drive.restore())] as const).then(([rom, ...disks]) => {
    if (rom.status === "fulfilled" && rom.value) { session.rom = rom.value; powerOn(); }
    if (rom.status === "rejected" || disks.some(disk => disk.status === "rejected")) message.textContent = "Remembered media unavailable. Choose the local file again.";
    loading = false; refresh();
  });
}
