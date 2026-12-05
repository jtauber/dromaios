import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { createMemoryInspector } from "./memory-inspector.js";
import { macStorage } from "./mac128k-inspection.js";
import { hex } from "./hex.js";

/** Browse the same physical RAM bank the display reads, through either CPU mapping. */
export function createMacMemoryView(panel: HTMLElement, watch: (addresses: readonly number[]) => void) {
  const toggle = panel.querySelector<HTMLButtonElement>("[data-memory-watch-writes]")!;
  const status = panel.querySelector<HTMLElement>("[data-memory-watch-address]")!;
  const hit = panel.querySelector<HTMLElement>("[data-memory-write-hit]")!;
  const memory = createMemoryInspector(panel, "dromaios:inspectors:mac128k:memory", showWatch, {
    size: 0x20000, addressDigits: 6, initialAddress: 0, selectOnClick: true,
  });
  let watched: number | undefined, paused = false;
  let sampledBoard: Mac128k | undefined, sampledStep = -1;

  function showWatch(): void {
    const address = memory.inputAddress;
    toggle.disabled = !paused || address === undefined;
    toggle.setAttribute("aria-pressed", String(watched !== undefined && watched === address));
    status.textContent = watched === undefined ? "" : `Watching RAM $${hex(watched, 6)}`;
  }
  memory.controls.addEventListener("input", showWatch);
  toggle.onclick = () => {
    const address = memory.applyAddress();
    if (address === undefined) return;
    watched = address === watched ? undefined : address;
    watch(watched === undefined ? [] : [watched]); showWatch();
  };
  return {
    controls: memory.controls, browse: memory.browse,
    showHit(detail: string): void { hit.hidden = false; hit.textContent = detail; },
    refresh(board: Mac128k | undefined, steps: number, pc: number | undefined): void {
      paused = !!board;
      showWatch();
      if (!board || (board === sampledBoard && steps === sampledStep)) return;
      if (board !== sampledBoard) { memory.reset(); hit.hidden = true; hit.textContent = ""; }
      const location = pc === undefined ? undefined : macStorage(board, pc);
      memory.refresh(a => board.ram.read(a), location?.space === "ram" ? location.address % board.ram.size : undefined);
      sampledBoard = board; sampledStep = steps;
    },
  };
}
