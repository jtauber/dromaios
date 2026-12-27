import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { createMemoryInspector } from "./memory-inspector.js";
import { macStorage } from "./mac128k-inspection.js";
import { hex } from "./hex.js";
import type { createMacMemoryWatches, MacRamAccess } from "./mac128k-memory-watches.js";
import { createEventStopList } from "./event-stop-list.js";
import type { DebugLocation } from "./instruction-debugger.js";
import { accessStopHistoryActions } from "./mapped-access-stops.js";

/** Browse the same physical RAM bank the display reads, through either CPU mapping. */
export function createMacMemoryView(panel: HTMLElement, watches: ReturnType<typeof createMacMemoryWatches>) {
  const modes = ["read", "write"] as const;
  const list = panel.querySelector<HTMLDetailsElement>("[data-access-stops]")!;
  const stops = createEventStopList(list, { ...watches.accessStops, storageKey: "dromaios:debugger:mac128k:access:1" });
  const { stopOnAccess, stopOnValue } = accessStopHistoryActions(condition => {
    list.open = true;
    try { stops.add(condition); }
    catch (error) { list.querySelector<HTMLElement>("[data-event-status]")!.textContent = (error as Error).message; }
  });
  const tools = modes.map(mode => ({
    mode, toggle: panel.querySelector<HTMLButtonElement>(`[data-memory-watch-${mode}s]`)!,
    row: panel.querySelector<HTMLElement>(`[data-memory-${mode}-row]`)!,
    hit: panel.querySelector<HTMLElement>(`[data-memory-${mode}-hit]`)!,
    actions: panel.querySelector<HTMLElement>(`[data-memory-${mode}-actions]`)!,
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
    showHit(access: MacRamAccess, caller: DebugLocation | undefined, detail: string): void {
      const { row, hit, actions } = tools.find(tool => tool.mode === access.kind)!;
      row.hidden = false; hit.textContent = detail;
      actions.hidden = !caller;
      if (!caller) return;
      const entry = { ...access, caller };
      actions.querySelector<HTMLButtonElement>("[data-any-value]")!.onclick = () => stopOnAccess(entry);
      const exact = actions.querySelector<HTMLButtonElement>("[data-this-value]")!;
      exact.textContent = `This value ($${hex(entry.value, 2)})`;
      exact.onclick = () => stopOnValue(entry);
    },
    refresh(board: Mac128k | undefined, steps: number, pc: number | undefined): void {
      paused = !!board;
      showWatch();
      if (!board || (board === sampledBoard && steps === sampledStep)) return;
      if (board !== sampledBoard) {
        memory.reset(board.ram.size);
        for (const { row, hit } of tools) { row.hidden = true; hit.textContent = ""; }
      }
      const location = pc === undefined ? undefined : macStorage(pc, board.via.overlay());
      memory.refresh(a => board.ram.read(a), location?.space === "ram" ? location.address % board.ram.size : undefined);
      sampledBoard = board; sampledStep = steps;
    },
  };
}
