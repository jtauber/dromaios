import type { createApple2Session } from "./apple2-session.js";
import type { Cpu6502StepRecord } from "../../src/components/cpus/generated/6502-cpu.js";
import type { Apple2MemoryChange } from "./apple2-inspection.js";
import type { DebugLocation } from "./instruction-debugger.js";
import type { InstructionCatalogue } from "./apple2-explorer.js";
import { disassemble6502, hex } from "./apple2-explorer.js";
import { apple2HiresPixel, apple2LoresPixel, apple2ScreenCell, createApple2ScreenWrites, watchApple2HiresPixel, watchApple2LoresPixel } from "./apple2-screen-inspection.js";
import { createIntegerPlotTrace } from "./apple2-integer-plot.js";
import { rasterPixelAt } from "./raster-pixel.js";
import { memoryAddressText, memoryLink } from "./memory-link.js";

type HiresPixel = NonNullable<ReturnType<typeof apple2HiresPixel>>;
type PixelBoundary = (record: Cpu6502StepRecord, caller: DebugLocation) => string | undefined;

type Machine = ReturnType<typeof createApple2Session>["machine"];

/** Laboratory-only selection and provenance; the shared screen renderer remains a passive display. */
export function createApple2ScreenInspector(root: HTMLElement, machine: () => Machine, navigation: {
  readonly memory: (address: number) => void;
  readonly watch: (address: number) => void;
  readonly runUntilPixelChanges: (boundary: PixelBoundary) => void;
  readonly code: (location: DebugLocation) => string | undefined;
}) {
  const panel = root.querySelector<HTMLElement>("[data-screen-inspector]");
  if (!panel) return undefined;
  const screen = root.querySelector<HTMLElement>("[data-apple2-screen]")!;
  const toggle = root.querySelector<HTMLButtonElement>("[data-screen-inspect]")!;
  const cellInfo = panel.querySelector<HTMLElement>("[data-screen-cell]")!, writerInfo = panel.querySelector<HTMLElement>("[data-screen-writer]")!;
  const notice = panel.querySelector<HTMLElement>("[data-screen-notice]")!;
  const watch = panel.querySelector<HTMLButtonElement>("[data-screen-watch]")!;
  const until = panel.querySelector<HTMLButtonElement>("[data-screen-until]")!;
  const { instructions } = JSON.parse(root.querySelector<HTMLElement>("[data-rom-catalogue]")!.textContent!) as { instructions: InstructionCatalogue };
  const history = createApple2ScreenWrites(), plots = createIntegerPlotTrace();
  const monochrome = root.querySelector<HTMLInputElement>("[data-apple2-monochrome]")!;
  const canvas = screen.querySelector("canvas")!, marker = document.createElement("span");
  marker.className = "lab-pixel-marker"; marker.hidden = true; canvas.parentElement!.append(marker);
  let active = false, dotX = 0, dotY = 0, selected: HTMLElement | undefined;
  let rendered: string | undefined;
  let hit: { x: number; y: number; mono: boolean; caller: DebugLocation; instruction: string; detail: string } | undefined;
  function selection() {
    const { ram, video } = machine(), x = Math.floor(dotX / 7), y = Math.floor(dotY / 4);
    return apple2ScreenCell(ram, video, y >> 1, x) ?? apple2LoresPixel(ram, video, x, y)
      ?? apple2HiresPixel(ram, video, dotX, dotY, monochrome.checked);
  }
  function codeLink(caller: DebugLocation): HTMLButtonElement {
    const code = document.createElement("button"); code.type = "button"; code.className = "lab-memory-link";
    code.textContent = `$${hex(caller.address)}`;
    code.title = `Browse current code · observed ${caller.space}; bytes may have changed`;
    code.addEventListener("click", () => { notice.textContent = navigation.code(caller) ?? ""; });
    return code;
  }
  function showHires(pixel: HiresPixel): void {
    const { selected, partner } = pixel;
    cellInfo.append(`Pixel (${pixel.x},${pixel.y}) · page ${pixel.page} · ${partner ? "Colour pair" : "Monochrome"} · #${hex(pixel.rgb, 6)}`);
    for (const dot of [selected, partner]) {
      if (!dot) continue;
      cellInfo.append(` · x=${dot.x}: `, memoryLink(dot.address, navigation.memory), ` = $${hex(dot.byte, 2)}, bit ${dot.bit} = ${(dot.byte >> dot.bit) & 1}`,
        partner ? `, phase ${dot.byte >> 7}` : "");
    }
    if (hit && hit.x === pixel.x && hit.y === pixel.y && hit.mono === monochrome.checked) {
      writerInfo.append("Pixel stop · ", codeLink(hit.caller), ` ${hit.instruction} · ${hit.caller.space} · `, memoryAddressText(hit.detail, navigation.memory));
    }
  }
  function refresh(): void {
    if (!active) return;
    const cell = selection(), hires = cell && "selected" in cell, pixel = cell && "colour" in cell;
    const y = Math.floor(dotY / 4), x = Math.floor(dotX / 7);
    until.hidden = !pixel && !hires;
    const writer = cell && !hires ? (pixel ? history.colourChange(cell.address, y) : history.at(cell.address)) : undefined;
    const key = JSON.stringify([dotX, dotY, cell, writer, hires && hit]);
    if (key === rendered) return;
    rendered = key; notice.textContent = ""; cellInfo.replaceChildren(); writerInfo.replaceChildren(); watch.disabled = !cell;
    if (selected) delete selected.dataset.inspected;
    marker.hidden = !hires;
    if (hires) {
      marker.style.left = `${(dotX + 0.5) / canvas.width * 100}%`;
      marker.style.top = `${(dotY + 0.5) / canvas.height * 100}%`;
      watch.title = `Watch CPU writes to the selected dot’s byte at $${hex(cell.selected.address)}`;
      showHires(cell); return;
    }
    watch.removeAttribute("title");
    if (!cell) return;
    selected = screen.querySelector<HTMLElement>(`[data-screen-row="${y >> 1}"][data-screen-column="${x}"]`)!;
    selected.dataset.inspected = pixel ? (y & 1 ? "bottom" : "top") : "cell";
    const location = pixel ? `Pixel (${x},${y})` : `Row ${cell.row} · column ${cell.column}`;
    const detail = pixel ? `${y & 1 ? "high nibble (bits 7–4)" : "low nibble (bits 3–0)"} · colour ${cell.colour}`
      : `${cell.character === " " ? "space" : `“${cell.character}”`} · ${cell.attribute}`;
    cellInfo.append(`${location} · page ${cell.page} · `, memoryLink(cell.address, navigation.memory), ` · $${hex(cell.byte, 2)} · ${detail}`);
    if (!writer) { writerInfo.textContent = pixel ? "No change to these four bits observed since history reset." : "No CPU write observed for this cell since history reset."; return; }
    writerInfo.append(`${pixel ? "Last colour change" : "Last write"} #${writer.sequence.toLocaleString()} · `, codeLink(writer.caller),
      ` ${disassemble6502(writer.caller.address, writer.bytes, instructions)} · ${writer.caller.space} · $${hex(writer.before, 2)} → $${hex(writer.after, 2)}`,
      writer.before === writer.after ? " (unchanged)" : "",
      !pixel && cell.byte !== writer.after ? " · current byte differs" : "");
    if (pixel && writer.plot) writerInfo.append(` · Integer BASIC line ${writer.plot.line}, PLOT at `, memoryLink(writer.plot.token, navigation.memory));
  }
  function runUntilChanged(): void {
    const { ram, video } = machine(), x = dotX, y = dotY, mono = monochrome.checked;
    if (!video.visibleHiresRow(y)) {
      const changed = watchApple2LoresPixel(ram, video, Math.floor(x / 7), Math.floor(y / 4), mono);
      navigation.runUntilPixelChanges(record => changed(record.before.pc));
      return;
    }
    const changed = watchApple2HiresPixel(ram, video, x, y, mono);
    hit = undefined;
    navigation.runUntilPixelChanges((record, caller) => {
      if (mono !== monochrome.checked) return "The monitor changed during the pixel run.";
      const change = changed();
      if (!change || record.outcome !== "executed") return;
      const { before, after } = change, pc = record.before.pc;
      if (!after) return `Pixel (${x},${y}) left high-resolution graphics at $${hex(pc)}.`;
      const bytes = (p: HiresPixel) => [p.selected, ...(p.partner && p.partner.address !== p.selected.address ? [p.partner] : [])]
        .map(dot => `$${hex(dot.address)} = $${hex(dot.byte, 2)}`).join(", ");
      const detail = `#${hex(before.rgb, 6)} → #${hex(after.rgb, 6)} · ${bytes(before)} → ${bytes(after)}`;
      hit = { x, y, mono, caller, instruction: disassemble6502(pc, record.instruction.bytes, instructions), detail };
      return `Pixel (${x},${y}) changed at $${hex(pc)}. ${detail}.`;
    });
  }
  function setActive(value: boolean): void {
    active = value; panel!.hidden = !value; toggle.setAttribute("aria-pressed", String(value));
    screen.classList.toggle("is-inspecting", value);
    screen.setAttribute("aria-label", value ? "Inspect Apple II text cells or graphics pixels. Click or use the arrow keys. Escape returns to typing." : "Apple II display");
    rendered = undefined;
    if (!value) marker.hidden = true;
    if (!value && selected) { delete selected.dataset.inspected; selected = undefined; }
    refresh(); screen.focus({ preventScroll: true });
  }
  toggle.addEventListener("click", () => setActive(!active));
  screen.addEventListener("click", event => {
    if (!active) return;
    const dot = rasterPixelAt(canvas.getBoundingClientRect(), event.clientX, event.clientY, canvas.width, canvas.height);
    if (dot) { dotX = dot.x; dotY = dot.y; refresh(); }
  });
  screen.addEventListener("keydown", event => {
    if (!active) return;
    if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); setActive(false); return; }
    const direction = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
    if (!direction) return;
    event.preventDefault();
    const video = machine().video, hires = video.visibleHiresRow(dotY);
    const height = hires ? 1 : video.visibleRow(Math.floor(dotY / 8)) ? 8 : 4;
    const startY = dotY - dotY % height;
    if (direction[0]) dotY = Math.max(0, Math.min(191, direction[0] < 0 ? startY - 1 : startY + height));
    dotX = Math.max(0, Math.min(279, dotX + direction[1]! * (hires ? 1 : 7))); refresh();
  });
  watch.addEventListener("click", () => {
    const cell = selection();
    if (cell) navigation.watch("selected" in cell ? cell.selected.address : cell.address);
  });
  until.onclick = () => { runUntilChanged(); screen.focus({ preventScroll: true }); };
  return {
    get active() { return active; },
    selectPixel(column: number, row: number): void { dotX = column; dotY = row; setActive(true); },
    observe(record: Cpu6502StepRecord, caller: DebugLocation, writes: readonly Apple2MemoryChange[]) {
      history.observe(record, caller, writes, plots.observe(record, caller, machine().ram));
    },
    reset(): void { history.reset(); plots.reset(); hit = undefined; rendered = undefined; },
    refresh(running: boolean, runnable: boolean): void {
      until.disabled = running || !runnable;
      panel.setAttribute("aria-live", running ? "off" : "polite"); refresh();
    },
  };
}
