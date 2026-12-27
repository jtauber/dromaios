import type { IbmEga } from "../../src/components/devices/ibm-ega.js";
import { describeXtPixel, describeXtPixelStore, xtEgaPixelReadout, xtVideoDma } from "./xt-ega-pixel.js";
import { rasterPixelAt } from "./raster-pixel.js";
import { planeByteLabel } from "./xt-ega-plane-watch.js";
import { logical8088, xtHex, type Catalogue8088 } from "./8088-disassembly.js";
import type { XtPaletteEntry } from "./xt-ega-palette.js";
import type { DebugLocation } from "./instruction-debugger.js";
import { xtBoundaryEvent, xtHistoryAssembly } from "./xt-history.js";
import { xtDebugLocation, type createXtDebugger } from "./xt-debugger.js";

export function createXtEgaPixelInspector(panel: HTMLElement, debug: Pick<ReturnType<typeof createXtDebugger>, "pixelTarget" | "pixelHit">,
  cpu: Catalogue8088, run: (x: number, y: number) => void, browse: (location: DebugLocation) => void,
  showPaletteWrite: (entry: XtPaletteEntry) => void, browseMemory: (address: number) => void,
  watchPlane: (plane: number, offset: number) => void) {
  const screen = panel.querySelector<HTMLElement>("[data-screen]")!;
  const canvas = screen.querySelector("canvas")!;
  const toggle = panel.querySelector<HTMLButtonElement>("[data-screen-inspect]")!;
  const marker = screen.querySelector<HTMLElement>("[data-pixel-marker]")!;
  const readout = panel.querySelector<HTMLElement>("[data-pixel-readout]")!;
  const until = panel.querySelector<HTMLButtonElement>("[data-pixel-until]")!;
  const planeControls = panel.querySelector<HTMLElement>("[data-pixel-plane-controls]")!;
  const planeChoice = planeControls.querySelector("select")!, watchSelectedPlane = planeControls.querySelector("button")!;
  const waiting = panel.querySelector<HTMLElement>("[data-pixel-waiting]")!;
  const result = panel.querySelector<HTMLElement>("[data-pixel-result]")!;
  const writer = result.querySelector<HTMLButtonElement>("[data-pixel-instruction]")!, before = result.querySelector<HTMLElement>("[data-pixel-before]")!;
  const palette = result.querySelector<HTMLElement>("[data-pixel-palette]")!, paletteLink = palette.querySelector("button")!;
  const after = result.querySelector<HTMLElement>("[data-pixel-after]")!;
  const store = result.querySelector<HTMLElement>("[data-pixel-store]")!;
  const read = store.querySelector<HTMLElement>("[data-pixel-read]")!, readLink = read.querySelector("button")!;
  const transfer = store.querySelector<HTMLElement>("[data-pixel-transfer]")!;
  const sourceWatch = result.querySelector<HTMLElement>("[data-pixel-source-watch]")!, watchSource = sourceWatch.querySelector("button")!;
  const help = panel.querySelector<HTMLElement>("#xt-input-help")!, typingHelp = help.textContent;
  let selected = { x: 0, y: 0 }, enabled = false;
  let width = 0, height = 0;
  let pausedDisplay: IbmEga | undefined;

  function render(): void {
    const active = enabled && pausedDisplay !== undefined;
    const wasActive = !marker.hidden;
    if (active !== wasActive) {
      marker.hidden = until.hidden = planeControls.hidden = !active;
      toggle.setAttribute("aria-pressed", String(active));
      screen.classList.toggle("is-inspecting", active);
      help.textContent = active ? "Click a dot or use the arrow keys. Escape returns to typing." : typingHelp;
    }
    const target = debug.pixelTarget, hit = debug.pixelHit;
    waiting.hidden = !target;
    if (target) waiting.textContent = `Waiting for pixel (${target.x},${target.y}) to change…`;
    const showHit = active && hit?.x === selected.x && hit.y === selected.y;
    result.hidden = !showHit; readout.hidden = !active || showHit;
    if (!active) return;
    marker.style.left = `${(selected.x + 0.5) / width * 100}%`;
    marker.style.top = `${(selected.y + 0.5) / height * 100}%`;
    if (showHit) {
      const caller = xtDebugLocation(hit.record.before), bytes = hit.record.instruction?.bytes;
      const assembly = bytes ? xtHistoryAssembly(cpu, caller, bytes) : xtBoundaryEvent(hit.record);
      const dma = xtVideoDma(hit.record);
      writer.textContent = `${caller.space} · ${assembly}${dma ? ` (DMA${dma.channel} video write at this boundary)` : ""}`;
      before.textContent = `Pixel (${hit.x},${hit.y}) · ${hit.afterBlanking ? "Before blanking" : "Before"} · ${describeXtPixel(hit.before)}`;
      after.textContent = `${hit.afterBlanking ? "Display re-enabled" : "After"} · ${describeXtPixel(hit.after)}`;
      store.hidden = !hit.store;
      const operand = hit.store?.operand;
      const source = operand?.kind === "memory" ? operand.planeByte : undefined;
      sourceWatch.hidden = !source;
      if (source) watchSource.textContent = "Watch source byte · " + planeByteLabel(source.plane, source.offset);
      if (hit.store) {
        transfer.textContent = describeXtPixelStore(hit.store);
        read.hidden = operand?.kind !== "memory";
        if (operand?.kind === "memory") {
          readLink.textContent = logical8088(operand.segment, operand.offset);
          readLink.title = `View source byte at $${xtHex(operand.address, 5)} in Memory`;
        }
      }
      palette.hidden = !hit.paletteWrite;
      if (hit.paletteWrite) paletteLink.textContent = `Trace palette[${hit.paletteWrite.transfer.paletteIndex}] write in Ports`;
    } else {
      const detail = xtEgaPixelReadout(pausedDisplay!, selected.x, selected.y);
      if (readout.textContent !== detail) readout.textContent = detail;
    }
  }

  function canSelect(x: number, y: number): boolean {
    return Boolean(pausedDisplay) && x >= 0 && x < width && y >= 0 && y < height;
  }
  function select(x: number, y: number): void {
    if (!canSelect(x, y)) return;
    const packed = pausedDisplay?.inspectGraphicsPixel(x, y)?.packed;
    if (packed) planeChoice.value = String(packed.plane);
    selected = { x, y }; enabled = true;
    render(); screen.focus({ preventScroll: true });
  }

  toggle.onclick = () => {
    enabled = !enabled; render(); screen.focus({ preventScroll: true });
  };
  until.onclick = () => { if (pausedDisplay && enabled) run(selected.x, selected.y); };
  watchSelectedPlane.onclick = () => {
    const dot = pausedDisplay?.inspectGraphicsPixel(selected.x, selected.y);
    if (dot) watchPlane(Number(planeChoice.value), dot.offset);
  };
  watchSource.onclick = () => {
    const operand = debug.pixelHit?.store?.operand;
    if (operand?.kind === "memory" && operand.planeByte) watchPlane(operand.planeByte.plane, operand.planeByte.offset);
  };
  writer.onclick = () => { if (debug.pixelHit) browse(xtDebugLocation(debug.pixelHit.record.before)); };
  readLink.onclick = () => {
    const operand = debug.pixelHit?.store?.operand;
    if (operand?.kind === "memory") browseMemory(operand.address);
  };
  paletteLink.onclick = () => { if (debug.pixelHit?.paletteWrite) showPaletteWrite(debug.pixelHit.paletteWrite); };
  canvas.addEventListener("click", event => {
    if (!enabled || !pausedDisplay) return;
    const dot = rasterPixelAt(canvas.getBoundingClientRect(), event.clientX, event.clientY, width, height);
    if (dot) select(dot.x, dot.y);
  });

  return {
    get available() { return Boolean(pausedDisplay); },
    get active() { return enabled && Boolean(pausedDisplay); },
    canSelect,
    select,
    refresh(ega: IbmEga | undefined, runnable: boolean): void {
      pausedDisplay = ega?.videoEnabled && ega.graphicsSupported ? ega : undefined;
      if (pausedDisplay && (width !== pausedDisplay.displayWidth || height !== pausedDisplay.displayLines)) {
        width = pausedDisplay.displayWidth;
        height = pausedDisplay.displayLines;
        selected = { x: width / 2, y: height / 2 };
      }
      toggle.disabled = !pausedDisplay;
      until.disabled = !runnable || !pausedDisplay;
      render();
    },
    handleKey(event: KeyboardEvent): boolean {
      if (!this.active) return false;
      switch (event.key) {
        case "Escape": enabled = false; break;
        case "ArrowLeft": selected.x = Math.max(0, selected.x - 1); break;
        case "ArrowRight": selected.x = Math.min(width - 1, selected.x + 1); break;
        case "ArrowUp": selected.y = Math.max(0, selected.y - 1); break;
        case "ArrowDown": selected.y = Math.min(height - 1, selected.y + 1); break;
        default: return true;
      }
      event.preventDefault(); render(); return true;
    },
  };
}
