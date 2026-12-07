import { inspectMacPixel, type Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { rasterPixelAt } from "./raster-pixel.js";
import { hex } from "./hex.js";

export function createMacPixelInspector(root: HTMLElement, run: (x: number, y: number) => void, browse: (address: number) => void, onSelect: () => void) {
  const canvas = root.querySelector<HTMLCanvasElement>("[data-screen]")!;
  const marker = root.querySelector<HTMLElement>("[data-pixel-marker]")!;
  const toggle = root.querySelector<HTMLButtonElement>("[data-screen-inspect]")!;
  const until = root.querySelector<HTMLButtonElement>("[data-pixel-until]")!;
  const readout = root.querySelector<HTMLOutputElement>("[data-pixel-readout]")!;
  const address = document.createElement("button");
  address.type = "button"; address.className = "lab-memory-link";
  let enabled = false, paused: Mac128k | undefined, runnable = false;
  let x = canvas.width >> 1, y = canvas.height >> 1;

  function render(): void {
    const active = enabled && !!paused;
    toggle.disabled = !paused;
    toggle.setAttribute("aria-pressed", String(enabled));
    canvas.classList.toggle("is-inspecting", active);
    marker.hidden = !active;
    until.hidden = readout.hidden = !enabled;
    until.disabled = !active || !runnable;
    if (!enabled) return;
    if (!paused) { readout.textContent = `Selected pixel (${x},${y})`; return; }
    const dot = inspectMacPixel(paused, x, y);
    address.textContent = `$${hex(dot.address, 6)}`;
    address.title = `Show ${address.textContent} in Memory`;
    address.onclick = () => browse(dot.address);
    marker.style.left = `${100 * (x + 0.5) / canvas.width}%`;
    marker.style.top = `${100 * (y + 0.5) / canvas.height}%`;
    readout.replaceChildren(`(${x},${y}) · RAM `, address, ` = $${hex(dot.byte, 2)} · bit ${dot.bit} · ${dot.colour}`);
  }
  toggle.onclick = () => { enabled = !enabled; render(); canvas.focus({ preventScroll: true }); };
  until.onclick = () => { if (enabled && paused && runnable) run(x, y); };
  function select(column: number, row: number): void { x = column; y = row; render(); onSelect(); }
  canvas.addEventListener("pointerdown", event => {
    if (!enabled || !paused || !event.isPrimary || event.button !== 0) return;
    const dot = rasterPixelAt(canvas.getBoundingClientRect(), event.clientX, event.clientY, canvas.width, canvas.height);
    if (dot) { select(dot.x, dot.y); canvas.focus({ preventScroll: true }); }
  });
  canvas.addEventListener("keydown", event => {
    if (!enabled || !paused) return;
    event.stopImmediatePropagation(); // Inspection keys belong to the host while paused.
    switch (event.key) {
      case "ArrowLeft": x = Math.max(0, x - 1); break;
      case "ArrowRight": x = Math.min(canvas.width - 1, x + 1); break;
      case "ArrowUp": y = Math.max(0, y - 1); break;
      case "ArrowDown": y = Math.min(canvas.height - 1, y + 1); break;
      case "Escape": enabled = false; break;
      default: return;
    }
    event.preventDefault(); render(); onSelect();
  }, true);
  return {
    get point() { return { x, y }; },
    select,
    inspect(column: number, row: number) { enabled = true; select(column, row); },
    refresh(board: Mac128k | undefined, canRun: boolean) {
      if (!board && !paused && runnable === canRun) return;
      paused = board; runnable = canRun; render();
    },
  };
}
