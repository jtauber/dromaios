import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { renderMac128kScreen } from "../../src/machines/68000/mac-128k/board.js";
import { romImages } from "../../src/machines/generated/68000/mac-128k.js";
import { readRomFile } from "./rom-file.js";
import { localMediaStorage, packLocalFile } from "./rom-storage.js";
import { Mac128kSession, readMacDisk, type MacCheckpoint } from "./mac128k-session.js";
import { queueMacButton } from "./mac128k-pointer.js";
import { createExecutionController } from "./execution-controller.js";
import { compressCheckpoint, expandCheckpoint, namedCheckpoints } from "./checkpoint-storage.js";
import { createCheckpointView } from "./checkpoint-view.js";
import { createWorkspace } from "./workspace/dock.js";
import { mountWorkspaceControls } from "./workspace/controls.js";
import type { TabGroup, WorkspaceLayout } from "./workspace/layout.js";

const group = (id: string): TabGroup => ({ kind: "tabs", id: "mac-" + id, active: id, panels: [id], collapsed: false });
const layout: WorkspaceLayout = { root: { kind: "split", id: "mac-columns", axis: "horizontal", items: [
  { weight: .7, node: group("screen") },
  { weight: .3, node: { kind: "split", id: "mac-tools", axis: "vertical", items: [
    { weight: .23, node: group("execution") }, { weight: .38, node: group("media") }, { weight: .39, node: group("session") },
  ] } },
] } };

for (const root of document.querySelectorAll<HTMLElement>("[data-mac-laboratory]")) mount(root);

function mount(root: HTMLElement): void {
  const at = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-${name}]`)!;
  const button = (name: string) => at<HTMLButtonElement>(name);
  const session = new Mac128kSession(), storage = () => localStorage;
  const romStore = localMediaStorage(storage, "dromaios:mac128k:rom:1", romImages.firmware.size, file => readRomFile(file, romImages.firmware));
  const diskStore = localMediaStorage(storage, "dromaios:mac128k:disk:1", Mac400kDisk.size, readMacDisk);
  const saves = namedCheckpoints<MacCheckpoint>(storage, "dromaios:mac128k:checkpoint:1",
    state => compressCheckpoint(JSON.stringify(state)), async text => {
      const limit = 3_000_000;
      const decoded = await expandCheckpoint(text, limit);
      if (decoded.length > limit) throw new RangeError("Macintosh checkpoint is too large.");
      return JSON.parse(decoded);
    });
  const canvas = at<HTMLCanvasElement>("screen"), context = canvas.getContext("2d", { alpha: false })!;
  const frame = context.createImageData(canvas.width, canvas.height);
  frame.data.fill(255);
  const message = at("message"), status = at("execution"), notice = at("screen-notice");
  let loading = true, lastDraw = -Infinity, captured: number | null = null;
  const execution = createExecutionController({
    step: () => session.step(), canStep: () => !!session.board,
    batchSize: 10_000, batchTimeMs: 16,
    schedule(callback, ms) { const id = window.setTimeout(callback, ms); return () => clearTimeout(id); },
    onChange: refresh,
  });
  execution.setDelay(1);
  function remember(action: () => void): void {
    try { action(); } catch { message.textContent = "The loaded media is available for this visit. Browser storage is unavailable."; }
  }
  const checkpoints = createCheckpointView(at("session"), saves, {
    capture: () => session.capture(),
    restore(state) {
      session.restore(state); execution.reset();
      const disk = session.disk;
      remember(() => disk ? diskStore.remember(packLocalFile(disk.name, disk.bytes)) : diskStore.forget());
    },
    refresh,
  });
  const run = button("run"), pause = button("pause"), power = button("power"), eject = button("eject");
  const loadRom = button("load-rom"), loadDisk = button("load-disk");
  const romName = at("rom-name"), diskName = at("disk-name");
  function refresh(): void {
    const running = execution.running, paused = !running && !loading && !checkpoints.busy;
    run.disabled = !paused || !session.board || !!execution.error;
    pause.disabled = !running;
    power.disabled = !paused || !session.rom;
    loadRom.disabled = loadDisk.disabled = !paused;
    eject.disabled = !paused || !session.disk;
    checkpoints.refresh(paused && !!session.board, paused);
    status.textContent = execution.error ?? (running ? "Running" : session.board ? "Paused" : "Waiting for ROM");
    romName.textContent = session.rom?.name ?? "No ROM loaded";
    diskName.textContent = session.disk?.name ?? "Drive empty";
    notice.hidden = !!session.board;
    canvas.hidden = !session.board;
    if (session.board && (!running || performance.now() - lastDraw >= 40)) {
      const pixels = renderMac128kScreen(session.board);
      for (let i = 0, rgb = 0; i < pixels.length; i++, rgb += 4) {
        frame.data[rgb] = frame.data[rgb + 1] = frame.data[rgb + 2] = pixels[i]!;
      }
      context.putImageData(frame, 0, 0); lastDraw = performance.now();
    }
  }

  run.onclick = () => execution.run();
  pause.onclick = () => { release(); execution.stop(); };
  power.onclick = () => { execution.reset(); session.powerOn(); message.textContent = ""; refresh(); };
  eject.onclick = () => { session.eject(); remember(() => diskStore.forget()); refresh(); };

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
  loader(loadRom, at<HTMLInputElement>("rom-file"), romStore, rom => { session.rom = rom; session.powerOn(); execution.reset(); });
  loader(loadDisk, at<HTMLInputElement>("disk-file"), diskStore, disk => session.mount(disk));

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
  }));
  const layoutStatus = document.createElement("span");
  layoutStatus.setAttribute("role", "status"); layoutStatus.className = "workspace-status";
  const workspace = createWorkspace(at("workspace-root"), at("workspace-panels"), panels, {
    defaults: layout, storageKey: "dromaios:workspace:mac128k:1", onShow: refresh,
    onStatus: text => { layoutStatus.textContent = text; },
  });
  mountWorkspaceControls(document.querySelector<HTMLElement>("[data-workspace-controls]")!, workspace, layoutStatus);
  refresh();
  void Promise.allSettled([romStore.restore(), diskStore.restore()] as const).then(([rom, disk]) => {
    if (disk.status === "fulfilled" && disk.value) session.mount(disk.value);
    if (rom.status === "fulfilled" && rom.value) { session.rom = rom.value; session.powerOn(); }
    if (rom.status === "rejected" || disk.status === "rejected") message.textContent = "Remembered media unavailable. Choose the local file again.";
    loading = false; refresh();
  });
}
