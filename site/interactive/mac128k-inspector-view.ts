import type { Cpu68000Snapshot } from "../../src/components/cpus/generated/68000-cpu.js";
import { sourceReaders } from "../../src/components/cpus/generated/68000-state.js";
import type { Mac128k, stepMac128k } from "../../src/machines/68000/mac-128k/board.js";
import { decode68000 } from "./68000-disassembly.js";
import { readMacStorage, macQueuedEvent, macStopMatches, macWindowList, type MacLabStop } from "./mac128k-inspection.js";
import { hex } from "./hex.js";
import { registerFields } from "./register-fields.js";
import type { DisassemblyRow } from "./disassembly.js";

export function macRegisters(panel: HTMLElement) {
  const { field, show } = registerFields<Cpu68000Snapshot>(panel);
  for (const key of ["d0","d1","d2","d3","d4","d5","d6","d7","a0","a1","a2","a3","a4","a5","a6","a7","usp","ssp","pc"] as const) {
    field(key.toUpperCase(), state => state[key], 8);
  }
  field("IR", state => state.ir, 4);
  field("SR", state => sourceReaders(state).views.SR(), 4);
  field("IPL", state => state.interruptMask, 1);
  for (const key of ["t", "s", "x", "n", "z", "v", "c"] as const) field(key.toUpperCase(), state => +state.flags[key], 1, true);
  return show;
}

export function macDisassembly(panel: HTMLElement, names: readonly (string | null)[], stops: readonly MacLabStop[]) {
  const body = panel.querySelector("tbody")!, event = panel.querySelector<HTMLElement>("[data-event]")!;
  const stack = panel.querySelector<HTMLElement>("[data-stack-top]")!;
  const keyMap = panel.querySelector<HTMLElement>("[data-key-map]")!;
  const windowList = panel.querySelector<HTMLElement>("[data-window-list]")!;
  function render(board: Mac128k, row: DisassemblyRow, kind: "executed" | "current" | "ahead"): HTMLTableRowElement {
    const tr = document.createElement("tr");
    tr.className = "is-" + kind;
    tr.insertCell().textContent = kind === "current" ? "→" : kind === "executed" ? "·" : "";
    const stop = stops.find(stop => stop.address === (row.address & 0xffffff) && macStopMatches(board, stop, row.bytes));
    const label = tr.insertCell(); label.textContent = stop?.label ?? ""; label.title = stop?.description ?? "";
    tr.insertCell().textContent = hex(row.address, 6);
    tr.insertCell().textContent = row.bytes.map(b => b === undefined ? "??" : hex(b, 2)).join(" ");
    tr.insertCell().textContent = row.assembly;
    return tr;
  }
  return (board: Mac128k, cpu: Cpu68000Snapshot, records: readonly ReturnType<typeof stepMac128k>[]) => {
    const history = records.flatMap(record => record.instruction ? [record.instruction] : []).slice(-3);
    const rows = history.map(({ address, bytes }) => {
      const row = decode68000(a => bytes[(a - address) >>> 0], address, names);
      return render(board, { ...row, bytes }, "executed");
    });
    const read = (a: number) => readMacStorage(board, a);
    for (let i = 0, address = cpu.pc; i < 7; i++) {
      const row = decode68000(read, address, names);
      rows.push(render(board, row, i === 0 ? "current" : "ahead"));
      if (!row.complete) break;
      address = (address + row.bytes.length) >>> 0;
    }
    body.replaceChildren(...rows);
    const bytes = Array.from({ length: 4 }, (_, i) => read(cpu.a7 + i));
    stack.textContent = bytes.every(byte => byte !== undefined)
      ? `Stack (A7) $${hex(cpu.a7, 8)} → $${bytes.map(byte => hex(byte, 2)).join("")}` : "";
    const head = macWindowList(board);
    windowList.textContent = head === undefined ? "" : `WindowList $09D6 → $${hex(head, 6)}`;
    const tail = macQueuedEvent(board);
    keyMap.textContent = head === undefined ? "" : `KeyMap $017A · Command ${board.ram.read(0x17a) & 0x80 ? "down" : "up"}`;
    const kind = tail && (["", "mouseDown", "mouseUp", "keyDown", "keyUp", "autoKey"][tail.kind] || "event");
    event.textContent = tail ? `Event queue tail $${hex(tail.address, 6)} · ${kind} ($${hex(tail.kind, 4)}) · (${tail.x},${tail.y}) · tick ${tail.ticks}` : "Event queue empty or unavailable";
    if (tail && tail.kind >= 3 && tail.kind <= 5) event.textContent += ` · message $${hex(tail.message, 8)} · modifiers $${hex(tail.modifiers, 4)}`;
  };
}
