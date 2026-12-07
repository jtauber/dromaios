import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacPoint } from "./mac128k-pointer.js";
import { inspectMacRegions } from "./mac128k-regions.js";
import { memoryLink } from "./memory-link.js";
import { hex } from "./hex.js";

export function createMacRegionView(panel: HTMLElement, browse: (address: number) => void, selectPixel: (x: number, y: number) => void) {
  const x = panel.querySelector<HTMLInputElement>("[data-region-x]")!, y = panel.querySelector<HTMLInputElement>("[data-region-y]")!;
  const status = panel.querySelector<HTMLElement>("[data-region-status]")!;
  const current = panel.querySelector<HTMLButtonElement>("[data-region-current]")!;
  const table = panel.querySelector("table")!, body = table.tBodies[0]!;
  let selected: number | undefined;
  x.onchange = y.onchange = () => {
    if (Number.isInteger(x.valueAsNumber) && Number.isInteger(y.valueAsNumber) && x.validity.valid && y.validity.valid) {
      selectPixel(x.valueAsNumber, y.valueAsNumber);
    }
  };
  return {
    select(record?: number) { selected = record; },
    refresh(board: Mac128k | undefined, busy: boolean, point: MacPoint): void {
      if (panel.hidden) return;
      current.hidden = selected === undefined;
      current.onclick = () => { selected = undefined; this.refresh(board, busy, point); };
      x.value = String(point.x); y.value = String(point.y);
      x.disabled = y.disabled = !board || busy;
      if (!board || busy) {
        table.hidden = true;
        status.textContent = board ? "Pause to inspect QuickDraw regions." : "Load the Macintosh ROM to inspect regions.";
        return;
      }
      const result = inspectMacRegions(board, selected, point);
      const label = result.fill ? "FillRect" : "Drawable area";
      const membership = result.inside === undefined ? "membership unknown for" : result.inside ? "includes" : "excludes";
      const parts = [result.title];
      if (result.port !== undefined) parts.push("GrafPort $" + hex(result.port, 6), label + " " + membership + " (" + point.x + "," + point.y + ")");
      if (result.notice) parts.push(result.notice);
      status.textContent = parts.join(" · ");
      body.replaceChildren();
      for (const shape of result.rows) {
        const row = body.insertRow();
        row.insertCell().textContent = shape.name;
        row.insertCell().textContent = shape.bounds ? shape.bounds.join(", ") + " (" + shape.coordinates + ")" : "—";
        row.insertCell().textContent = shape.inside === undefined ? "Unknown" : shape.inside ? "Inside" : "Outside";
        const cell = row.insertCell();
        if (shape.address !== undefined) cell.append(memoryLink(shape.address, browse, "$" + hex(shape.address, 6)));
        if (shape.size !== undefined) cell.append(" · " + shape.size + " bytes");
      }
      table.hidden = !result.rows.length;
    },
  };
}
