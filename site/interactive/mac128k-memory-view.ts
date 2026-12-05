import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { createMemoryInspector } from "./memory-inspector.js";
import { macStorage } from "./mac128k-inspection.js";
import { hex } from "./hex.js";
import type { createMacMemoryWatches, MacWatchMode } from "./mac128k-memory-watches.js";

/** Browse the same physical RAM bank the display reads, through either CPU mapping. */
export function createMacMemoryView(panel: HTMLElement, watches: ReturnType<typeof createMacMemoryWatches>) {
  const modes = ["read", "write"] as const;
  const tools = modes.map(mode => ({
    mode, toggle: panel.querySelector<HTMLButtonElement>(`[data-memory-watch-${mode}s]`)!,
    hit: panel.querySelector<HTMLElement>(`[data-memory-${mode}-hit]`)!,
  }));
  const status = panel.querySelector<HTMLElement>("[data-memory-watch-address]")!;
  const memory = createMemoryInspector(panel, "dromaios:inspectors:mac128k:memory", showWatch, {
    size: 0x20000, addressDigits: 6, initialAddress: 0, selectOnClick: true,
  });
  let paused = false;
  let sampledBoard: Mac128k | undefined, sampledStep = -1;

  function showWatch(): void {
    const address = memory.inputAddress;
    const labels: string[] = [];
    for (const { mode, toggle } of tools) {
      const watched = watches.address(mode);
      toggle.disabled = !paused || address === undefined;
      toggle.setAttribute("aria-pressed", String(watched !== undefined && watched === address));
      if (watched !== undefined) labels.push(`${mode === "read" ? "Reads" : "Writes"} at $${hex(watched, 6)}`);
    }
    status.textContent = labels.join(" · ");
  }
  memory.controls.addEventListener("input", showWatch);
  for (const { mode, toggle } of tools) toggle.onclick = () => {
    const address = memory.applyAddress();
    if (address === undefined) return;
    watches.toggle(mode, address); showWatch();
  };
  return {
    controls: memory.controls, browse: memory.browse,
    showHit(mode: MacWatchMode, detail: string): void {
      const { hit } = tools.find(tool => tool.mode === mode)!;
      hit.hidden = false; hit.textContent = detail;
    },
    refresh(board: Mac128k | undefined, steps: number, pc: number | undefined): void {
      paused = !!board;
      showWatch();
      if (!board || (board === sampledBoard && steps === sampledStep)) return;
      if (board !== sampledBoard) {
        memory.reset();
        for (const { hit } of tools) { hit.hidden = true; hit.textContent = ""; }
      }
      const location = pc === undefined ? undefined : macStorage(board, pc);
      memory.refresh(a => board.ram.read(a), location?.space === "ram" ? location.address % board.ram.size : undefined);
      sampledBoard = board; sampledStep = steps;
    },
  };
}
