import type { Cpu68000Snapshot } from "../../src/components/cpus/generated/68000-cpu.js";
import { sourceReaders } from "../../src/components/cpus/generated/68000-state.js";
import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import { decode68000, decodeCaptured68000 } from "./68000-disassembly.js";
import { createBreakpointView } from "./breakpoint-view.js";
import type { createInstructionDebugger, DebugLocation } from "./instruction-debugger.js";
import { macBreakpoints, macCodeAddress, macGeneralRegisters } from "./mac128k-breakpoints.js";
import {
  inspectMacWindows, macEventKind, macQueuedEvent, macStopMatches, macStorage, macWindowLabel, macWindowList, readMacStorage, type MacLabStop,
} from "./mac128k-inspection.js";
import { memoryLink } from "./memory-link.js";
import type { MacCall } from "./mac128k-call-stack.js";
import { showTrapReadings, type TrapLinks } from "./mac128k-toolbox-view.js";
import { inspectMacTrapArguments, inspectMacTrapReturn, type MacTrapCatalogue } from "./mac128k-toolbox.js";
import { hex } from "./hex.js";
import { registerFields } from "./register-fields.js";
import type { DisassemblyRow } from "./disassembly.js";

export function macRegisters(panel: HTMLElement) {
  const { field, show } = registerFields<Cpu68000Snapshot>(panel);
  for (const key of [...macGeneralRegisters, "usp", "ssp", "pc"] as const) {
    field(key.toUpperCase(), state => state[key], 8);
  }
  field("IR", state => state.ir, 4);
  field("SR", state => sourceReaders(state).views.SR(), 4);
  field("IPL", state => state.interruptMask, 1);
  for (const key of ["t", "s", "x", "n", "z", "v", "c"] as const) field(key.toUpperCase(), state => +state.flags[key], 1, true);
  return show;
}

export function macWindows(panel: HTMLElement, browseRam: (address: number) => void, openRegions: (record?: number) => void) {
  const table = panel.querySelector("table")!, body = table.tBodies[0]!;
  const status = panel.querySelector<HTMLElement>("[data-windows-status]")!;
  const current = panel.querySelector<HTMLButtonElement>("[data-current-regions]")!;
  current.onclick = () => openRegions();
  function addressCell(row: HTMLTableRowElement, address?: number): void {
    const cell = row.insertCell();
    if (address === undefined) cell.textContent = "—";
    else cell.append(memoryLink(address, browseRam, `$${hex(address, 6)}`));
  }
  return (board: Mac128k | undefined, running: boolean) => {
    if (panel.hidden) return;
    current.disabled = !board || running;
    const { windows, notice } = board && !running ? inspectMacWindows(board)
      : { windows: [], notice: running ? "Pause to inspect windows." : "Load the Macintosh ROM to inspect windows." };
    const message = notice ?? (windows.length ? "" : "WindowList is empty.");
    if (status.textContent !== message) status.textContent = message;
    status.hidden = !message;
    table.hidden = !windows.length;
    if (!windows.length && !body.childElementCount) return;
    body.replaceChildren();
    for (const window of windows) {
      const row = body.insertRow();
      row.dataset.windowRecord = String(window.record);
      row.insertCell().textContent = macWindowLabel(window);
      addressCell(row, window.record);
      addressCell(row, window.handle);
      addressCell(row, window.titleAddress);
      const regions = document.createElement("button");
      regions.type = "button"; regions.className = "lab-memory-link"; regions.textContent = "Regions";
      regions.onclick = () => openRegions(window.record);
      row.insertCell().append(regions);
    }
  };
}

export function macDisassembly(panel: HTMLElement, names: readonly (string | null)[], stops: readonly MacLabStop[],
  catalogue: MacTrapCatalogue, links: TrapLinks, debug: ReturnType<typeof createInstructionDebugger>) {
  const body = panel.querySelector("tbody")!, event = panel.querySelector<HTMLElement>("[data-event]")!;
  const details = panel.querySelector<HTMLTableRowElement>("[data-trap-details]")!;
  const argumentsLine = panel.querySelector<HTMLElement>("[data-trap-arguments]")!;
  const resultLine = panel.querySelector<HTMLElement>("[data-trap-result]")!;
  const stack = panel.querySelector<HTMLElement>("[data-stack-top]")!;
  const keyMap = panel.querySelector<HTMLElement>("[data-key-map]")!;
  const windowList = panel.querySelector<HTMLElement>("[data-window-list]")!;
  // A loop may show the same address several times. Update every marker without replacing the focused button.
  const markers = new Map<HTMLButtonElement, DebugLocation>();
  const breakpoints = createBreakpointView(panel.querySelector("[data-mac-breakpoints]"), {
    ...macBreakpoints, kind: "breakpoint", key: "dromaios:debugger:mac128k:breakpoints",
    values: () => debug.breakpoints, set: debug.setBreakpoints, changed: showMarkers,
  })!;
  function showMarkers(): void {
    for (const [button, location] of markers) {
      const point = breakpoints.at(location.address, location.space);
      button.setAttribute("aria-pressed", String(!!point?.enabled));
      button.title = "Toggle breakpoint at " + macCodeAddress(point ?? location);
      button.setAttribute("aria-label", button.title);
      button.classList.toggle("is-conditional", !!point?.condition);
    }
  }
  function addressButton(location: DebugLocation): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button"; button.className = "mac-code-address";
    button.textContent = macCodeAddress(location);
    button.onclick = () => breakpoints.toggle(location.address, location.space);
    markers.set(button, location);
    return button;
  }
  function render(board: Mac128k, row: DisassemblyRow, kind: "executed" | "current" | "ahead", overlay: boolean,
    cpu?: Cpu68000Snapshot, diskAvailable = false): HTMLTableRowElement {
    const tr = document.createElement("tr");
    tr.className = "is-" + kind;
    tr.insertCell().textContent = kind === "current" ? "→" : kind === "executed" ? "·" : "";
    const location = macStorage(row.address, overlay);
    const stop = stops.find(stop => stop.address === location.address && stop.space === location.space
      && (kind === "current" || !(stop.ramWord || stop.ramLong)) && macStopMatches(board, stop, { cpu, bytes: row.bytes }));
    const label = tr.insertCell(); label.textContent = stop?.label ?? ""; label.title = stop?.description ?? "";
    const cell = tr.insertCell();
    if (row.complete && location.space !== "unavailable") cell.append(addressButton(location));
    else cell.textContent = hex(location.address, 6);
    tr.insertCell().textContent = row.bytes.map(b => b === undefined ? "??" : hex(b, 2)).join(" ");
    const [high, low] = row.bytes;
    const opcode = row.complete && high !== undefined && low !== undefined ? (high << 8) | low : undefined;
    tr.insertCell().textContent = (opcode === undefined ? undefined : catalogue.labels.get(opcode)) ?? row.assembly;
    if (kind === "current" && cpu) {
      showTrapReadings(argumentsLine, opcode === undefined ? [] : inspectMacTrapArguments(board, opcode, cpu.a7, catalogue, cpu.a0), links, diskAvailable);
    }
    return tr;
  }
  return (board: Mac128k, cpu: Cpu68000Snapshot, records: readonly { record: ReturnType<typeof stepMac128k>; overlay: boolean }[],
    returnedTrap?: MacCall, diskAvailable = false) => {
    showTrapReadings(resultLine, returnedTrap ? inspectMacTrapReturn(board, returnedTrap, cpu.a7, catalogue) : [], links, diskAvailable);
    markers.clear();
    const history = records.filter(({ record }) => record.instruction).slice(-3);
    const rows = history.map(({ record, overlay }) =>
      render(board, decodeCaptured68000(record.instruction!, names), "executed", overlay, record.before));
    const overlay = board.via.overlay();
    const read = (a: number) => readMacStorage(board, a);
    for (let i = 0, address = cpu.pc; i < 7; i++) {
      const row = decode68000(read, address, names);
      rows.push(i === 0 ? render(board, row, "current", overlay, cpu, diskAvailable) : render(board, row, "ahead", overlay));
      if (i === 0) {
        details.hidden = argumentsLine.hidden && resultLine.hidden;
        rows.push(details);
      }
      if (!row.complete) break;
      address = (address + row.bytes.length) >>> 0;
    }
    showMarkers();
    body.replaceChildren(...rows);
    const bytes = Array.from({ length: 4 }, (_, i) => read(cpu.a7 + i));
    stack.textContent = bytes.every(byte => byte !== undefined)
      ? `Stack (A7) $${hex(cpu.a7, 8)} → $${bytes.map(byte => hex(byte, 2)).join("")}` : "";
    const head = macWindowList(board);
    windowList.hidden = head === undefined;
    windowList.textContent = head === undefined ? "" : `WindowList $09D6 → $${hex(head, 6)}`;
    const tail = macQueuedEvent(board);
    keyMap.textContent = head === undefined ? "" : `KeyMap $017A · Command ${board.ram.read(0x17a) & 0x80 ? "down" : "up"}`;
    event.textContent = tail ? `Event queue tail $${hex(tail.address, 6)} · ${macEventKind(tail.kind)} ($${hex(tail.kind, 4)}) · (${tail.x},${tail.y}) · tick ${tail.ticks}` : "Event queue empty or unavailable";
    if (tail && tail.kind >= 3 && tail.kind <= 5) event.textContent += ` · message $${hex(tail.message, 8)} · modifiers $${hex(tail.modifiers, 4)}`;
  };
}
