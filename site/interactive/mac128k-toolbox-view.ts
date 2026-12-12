import type { Mac128k } from "../../src/machines/68000/mac-128k/board.js";
import { hex } from "./hex.js";
import { macCallLabel } from "./mac128k-call-stack.js";
import { inspectMacWindows, macWindowLabel } from "./mac128k-inspection.js";
import { macGlyphLabels, type MacBitPreview, type MacDrawingRect } from "./mac128k-quickdraw.js";
import type { MacToolboxHistory } from "./mac128k-toolbox-history.js";
import type { MacToolboxTrap, TrapReading } from "./mac128k-toolbox.js";
import type { MacResourceKey, MacResourceLocation } from "./mac-resources.js";
import { memoryLink } from "./memory-link.js";

export interface TrapLinks {
  ram(address: number): void;
  window(record: number): void;
  resource(key: MacResourceKey, capturedHandle?: number): void;
  disk(location: MacResourceLocation): void;
  drawing(rect: MacDrawingRect, historical: boolean): void;
}

function link(text: string, open: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button"; button.className = "lab-memory-link";
  button.textContent = text; button.onclick = open;
  return button;
}

function glyphLinks({ file, id, bytes, truncated }: NonNullable<TrapReading["glyphs"]>, links: TrapLinks): HTMLElement {
  const text = document.createElement("span");
  text.className = "mac-text-glyphs";
  text.setAttribute("role", "toolbar");
  text.setAttribute("aria-label", `Glyphs in ${file} / FONT ${id}. Use left and right arrows to choose a character.`);
  for (const [i, label] of macGlyphLabels(bytes).entries()) {
    const glyph = bytes[i]!;
    const button = link(label, () => links.disk({ file, type: "FONT", id, offset: 0, glyph, text: truncated ? undefined : bytes }));
    button.title = `Inspect ${glyph === 32 ? "space" : label} ($${hex(glyph, 2)}) in ${file} / FONT ${id}`;
    button.setAttribute("aria-label", button.title);
    button.tabIndex = i === 0 ? 0 : -1;
    text.append(button);
  }
  // Keep even a 255-byte preview to a single tab stop.
  text.onkeydown = event => {
    if (!(event.target instanceof HTMLButtonElement)) return;
    const next = event.key === "ArrowRight" ? event.target.nextElementSibling
      : event.key === "ArrowLeft" ? event.target.previousElementSibling : null;
    if (!(next instanceof HTMLButtonElement)) return;
    event.preventDefault();
    text.querySelector<HTMLButtonElement>('[tabindex="0"]')!.tabIndex = -1;
    next.tabIndex = 0; next.focus();
  };
  return text;
}

function bitPreview(name: string, { width, height, bytes }: MacBitPreview): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  canvas.style.width = `${width * (Math.max(width, height) <= 8 ? 4 : 2)}px`;
  canvas.title = `${name} · ${width} × ${height} · 1 is black`;
  canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", canvas.title);
  const ink = canvas.getContext("2d")!, stride = Math.ceil(width / 8);
  ink.fillStyle = "white"; ink.fillRect(0, 0, width, height);
  ink.fillStyle = "black";
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (bytes[y * stride + (x >> 3)]! & (0x80 >> (x & 7))) ink.fillRect(x, y, 1, 1);
    }
  }
  return canvas;
}

/** History shares the live decoder's links, but its values can outlive a window or stack slot. */
export function showTrapReadings(container: HTMLElement, readings: readonly TrapReading[], links: TrapLinks,
  diskAvailable = false, history?: { windows: ReadonlyMap<number, string> }): void {
  container.replaceChildren();
  container.hidden = !readings.length;
  let inline = false;
  for (const { name, value, slot, target, windowTitle, resource, glyphs, bitmap, baseTarget, preview, drawing } of readings) {
    const line = bitmap || drawing || preview ? document.createElement("span") : container;
    if (line !== container) {
      const row = document.createElement("span");
      row.className = "mac-drawing-argument";
      if (preview) row.append(bitPreview(name, preview));
      row.append(line); container.append(row);
    } else if (inline) line.append(name === "font" ? "\n" : " · ");
    inline = line === container;
    line.append(name + " = ");
    if (glyphs && diskAvailable) line.append("“", glyphLinks(glyphs, links), glyphs.truncated ? "”…" : "”");
    else line.append(target === undefined ? value : memoryLink(target, links.ram, value));
    if (bitmap) {
      const address = "$" + hex(bitmap.base, 6);
      line.append(" · base ", baseTarget === undefined ? address : memoryLink(baseTarget, links.ram, address));
    }
    if (windowTitle && target !== undefined) {
      if (history && history.windows.get(target) !== windowTitle) line.append(" ", windowTitle);
      else {
        const title = link(windowTitle, () => links.window(target));
        title.title = "Show this record in Windows";
        line.append(" ", title);
      }
    }
    if (slot !== undefined) line.append(" at ", memoryLink(slot, links.ram, `$${hex(slot, 6)}`));
    if (drawing) line.append(" · ", link("Regions", () => links.drawing(drawing, !!history)));
    if (resource && diskAvailable) {
      // The first GetResource reading holds the returned handle. A7 may have moved since then.
      if (!history) line.append(" · ", link("Compare with disk", () => links.resource(resource)));
      else {
        const handle = readings[0]?.target;
        if (handle !== undefined) line.append(" · ", link("Find on disk", () => links.resource(resource, handle)));
      }
    }
  }
}

const pageSize = 32;

export function macToolboxHistoryView(panel: HTMLElement, traps: readonly MacToolboxTrap[],
  labels: ReadonlyMap<number, string>, links: TrapLinks) {
  const at = <T extends HTMLElement>(name: string) => panel.querySelector<T>(`[data-trap-${name}]`)!;
  const filter = at<HTMLSelectElement>("filter"), hideIdle = at<HTMLInputElement>("hide-idle");
  const older = at<HTMLButtonElement>("older"), newer = at<HTMLButtonElement>("newer");
  const clear = at<HTMLButtonElement>("clear"), status = at("status"), scroll = at("scroll");
  const body = panel.querySelector("tbody")!;
  for (const { opcode, name } of traps) filter.add(new Option(name, String(opcode)));
  let history: MacToolboxHistory, board: Mac128k | undefined, diskAvailable = false, steps = -1, page = 0;

  function display(): void {
    const choice = filter.value;
    const entries = history.matching(choice === "all" || choice === "windows" ? choice : Number(choice), hideIdle.checked);
    const end = entries.length - page * pageSize, start = Math.max(0, end - pageSize);
    older.disabled = start === 0;
    newer.disabled = page === 0;
    clear.disabled = !board;
    scroll.hidden = !entries.length;
    status.textContent = !board ? "Load the Macintosh ROM to record calls."
      : !entries.length ? "No matching calls in this history."
      : `${start + 1}–${end} of ${entries.length} · Newest last. Links show current contents.`;
    body.replaceChildren();
    if (!board || !entries.length) return;
    const current = { windows: new Map(inspectMacWindows(board).windows.map(w => [w.record, macWindowLabel(w)])) };
    for (const entry of entries.slice(start, end)) {
      const { frame, callerRam } = entry, { call } = frame;
      const row = body.insertRow(), source = row.insertCell(), details = row.insertCell();
      const trap = document.createElement("strong");
      trap.textContent = macCallLabel(call, labels);
      const pc = "$" + hex(call.caller & 0xffffff, 6);
      source.append(trap, document.createElement("br"), callerRam === undefined ? pc : memoryLink(callerRam, links.ram, pc));
      const destination = "$" + hex(call.returnPc & 0xffffff, 6);
      source.append(frame.status === "returned" ? " → " + destination : frame.status === "active" ? " · Active" : " · Return lost");
      const args = document.createElement("div"), result = document.createElement("div");
      showTrapReadings(args, entry.arguments, links, diskAvailable, current);
      showTrapReadings(result, entry.result, links, diskAvailable, current);
      details.append(args, result);
    }
    scroll.scrollTop = scroll.scrollHeight;
  }
  function latest(): void { page = 0; display(); }
  filter.onchange = hideIdle.onchange = latest;
  older.onclick = () => { page++; display(); };
  newer.onclick = () => { page--; display(); };
  clear.onclick = () => { history.clear(); latest(); };
  return (calls: MacToolboxHistory, machine: Mac128k | undefined, paused: boolean, disk: boolean, step: number) => {
    if (panel.hidden) return;
    filter.disabled = hideIdle.disabled = !paused;
    if (!paused) {
      clear.disabled = older.disabled = newer.disabled = scroll.hidden = true;
      status.textContent = "Pause to inspect Toolbox calls.";
      steps = -1;
      return;
    }
    if (history === calls && steps === step && diskAvailable === disk) return;
    history = calls; board = machine; steps = step; diskAvailable = disk;
    latest();
  };
}
