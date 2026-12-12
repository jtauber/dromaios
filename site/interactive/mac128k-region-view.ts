import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import type { MacPoint } from "./mac128k-pointer.js";
import { inspectMacRegions, type MacRegionRow } from "./mac128k-regions.js";
import type { MacDrawingRect } from "./mac128k-quickdraw.js";
import type { MacToolboxCatalogue } from "./mac128k-toolbox.js";
import { memoryLink } from "./memory-link.js";
import { hex } from "./hex.js";

export function createMacRegionView(panel: HTMLElement, overlay: HTMLCanvasElement, hideOverlay: HTMLButtonElement, toolbox: MacToolboxCatalogue,
  browse: (address: number) => void, selectPixel: (x: number, y: number) => void) {
  const x = panel.querySelector<HTMLInputElement>("[data-region-x]")!, y = panel.querySelector<HTMLInputElement>("[data-region-y]")!;
  const status = panel.querySelector<HTMLElement>("[data-region-status]")!;
  const current = panel.querySelector<HTMLButtonElement>("[data-region-current]")!;
  const table = panel.querySelector("table")!, body = table.tBodies[0]!;
  const ink = overlay.getContext("2d")!;
  let selected: number | MacDrawingRect | undefined, shown: string | undefined;
  function paint(shape?: MacRegionRow): void {
    const rectangles = shape?.screenInversions;
    overlay.hidden = hideOverlay.hidden = rectangles === undefined;
    if (!rectangles) return;
    hideOverlay.textContent = "Hide " + shape.name + " overlay";
    ink.clearRect(0, 0, overlay.width, overlay.height);
    ink.beginPath();
    for (const [top, left, bottom, right] of rectangles) ink.rect(left, top, right - left, bottom - top);
    ink.fillStyle = "#00b5d8";
    ink.fill("evenodd");
  }
  function show(shape?: MacRegionRow): void {
    shown = shape?.name;
    paint(shape);
    for (const control of body.querySelectorAll<HTMLInputElement>("[data-region-shape]")) {
      control.checked = control.dataset.regionShape === shown;
    }
  }
  hideOverlay.onclick = () => show();
  x.onchange = y.onchange = () => {
    if (Number.isInteger(x.valueAsNumber) && Number.isInteger(y.valueAsNumber) && x.validity.valid && y.validity.valid) {
      selectPixel(x.valueAsNumber, y.valueAsNumber);
    }
  };
  return {
    select(record?: number) {
      if (record !== selected) show();
      selected = record;
    },
    selectDrawing(rect: MacDrawingRect, historical: boolean) {
      selected = historical || rect.role === "Source" || rect.role === "Destination" ? rect : undefined;
      shown = rect.role + " rectangle";
    },
    reset() { selected = undefined; show(); },
    refresh(board: Mac128k | undefined, busy: boolean, point: MacPoint): void {
      const result = board && !busy && (shown || !panel.hidden) ? inspectMacRegions(board, selected, point, toolbox) : undefined;
      if (shown) {
        const active = result?.rows.find(shape => shape.name === shown);
        if (result && !active?.screenInversions) shown = undefined;
        paint(active);
      }
      if (panel.hidden) return;
      current.hidden = selected === undefined;
      current.onclick = () => { this.select(); this.refresh(board, busy, point); };
      x.value = String(point.x); y.value = String(point.y);
      x.disabled = y.disabled = !board || busy;
      if (!result) {
        table.hidden = true;
        status.textContent = board ? "Pause to inspect QuickDraw regions." : "Load the Macintosh ROM to inspect regions.";
        return;
      }
      const label = result.operation ?? "Drawable area";
      const membership = result.inside === undefined ? "membership unknown for" : result.inside ? "includes" : "excludes";
      const parts = [result.title];
      if (result.port !== undefined) parts.push("GrafPort $" + hex(result.port, 6));
      if (result.rows.length) parts.push(label + " " + membership + " (" + point.x + "," + point.y + ")");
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
        const control = document.createElement("input");
        control.type = "checkbox"; control.dataset.regionShape = shape.name;
        control.setAttribute("aria-label", "Show " + shape.name + " on screen");
        control.disabled = shape.screenInversions === undefined;
        control.checked = shown === shape.name;
        control.onchange = () => show(control.checked ? shape : undefined);
        row.insertCell().append(control);
      }
      table.hidden = !result.rows.length;
    },
  };
}
