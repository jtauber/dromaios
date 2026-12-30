import type { FetchedInstruction } from "../../src/components/cpus/execution-records.js";
import { disassemblyRows, type DisassemblyRow } from "./disassembly.js";
import { hex } from "./hex.js";
import { createInspectorChoices } from "./inspector-controls.js";
import type { InstructionControlFlow } from "./instruction-shape.js";

/** Live and held disassemblies use the observed image. History always uses the actual fetched bytes. */
type ExecutedInstruction = FetchedInstruction & { readonly bank?: string };

type DecodeRow = (address: number, read: (address: number) => number | undefined) =>
  DisassemblyRow & { controlFlow: InstructionControlFlow };

export function createCodeView(panel: HTMLElement, decode: DecodeRow,
  memory: { readonly address: number; browse(address: number): void },
  breaks: { at(address: number, bank?: string): { enabled: boolean } | undefined; toggle(address: number, bank?: string): void },
  haltMessage = "HALT, awaiting interrupt") {
  const body = panel.querySelector<HTMLTableSectionElement>("[data-code-rows]")!;
  const status = panel.querySelector<HTMLElement>("[data-code-status]")!;
  let pc = 0, halted = false, image: Int16Array = new Int16Array(0x10000).fill(-1);
  let history: readonly ExecutedInstruction[] = [];
  let bankAt: ((address: number) => string | undefined) | undefined;
  const mode = createInspectorChoices("Disassembly source", [
    { value: "pc", label: "PC", title: "Follow PC and show the last three executed instructions" },
    { value: "mem", label: "MEM", title: "Follow the selected Memory address" },
  ], "pc", draw);
  const views = Array.from({ length: 32 }, () => {
    const row = body.insertRow(), pointer = row.insertCell(), address = row.insertCell();
    const bytes = row.insertCell(), assembly = row.insertCell();
    const link = document.createElement("button"); link.type = "button"; address.append(link);
    const target: { address: number; bank?: string } = { address: 0 };
    link.onclick = () => memory.browse(target.address);
    const marker = document.createElement("button"), arrow = document.createElement("span");
    marker.type = "button"; marker.className = "lab-breakpoint-marker";
    marker.onclick = () => breaks.toggle(target.address, target.bank);
    pointer.append(marker, arrow);
    return { row, marker, arrow, link, bytes, assembly, target };
  });
  function draw() {
    const start = mode.value === "pc" ? pc : memory.address;
    const recent = mode.value === "pc" ? history.map(({ address, bytes }) =>
      decode(address, at => bytes[(at - address) & 0xffff])) : [];
    const rows = [...recent, ...disassemblyRows(start, views.length - recent.length, address =>
      decode(address, at => image[at]! < 0 ? undefined : image[at]))];
    const bank = bankAt?.(start);
    const origin = (bank ? bank + ":" : "$") + hex(start, 4);
    status.textContent = `${mode.value.toUpperCase()} · ${origin}` + (halted ? " · " + haltMessage : "");
    views.forEach(({ row, marker, arrow, link, bytes, assembly, target }, i) => {
      const item = rows[i]; row.hidden = !item;
      if (!item) return;
      const executed = i < recent.length, current = !executed && pc === item.address;
      row.className = `flow-${item.controlFlow}` + (current ? " is-current" : executed ? " is-executed" : "");
      arrow.textContent = current ? "→" : executed ? "·" : "";
      target.address = item.address;
      target.bank = executed ? history[i]!.bank : bankAt?.(item.address);
      const label = (target.bank ? target.bank + ":" : "") + hex(item.address, 4);
      const active = !!breaks.at(item.address, target.bank)?.enabled;
      marker.textContent = active ? "●" : "○";
      marker.setAttribute("aria-pressed", String(active));
      marker.title = `Toggle breakpoint at ${target.bank ? label : "$" + label}`;
      marker.setAttribute("aria-label", marker.title);
      link.textContent = label;
      link.title = `View $${hex(item.address, 4)} in Memory`
        + (target.bank && target.bank !== bankAt?.(item.address) ? " (current mapping)" : "");
      bytes.textContent = item.bytes.map(b => b === undefined ? "--" : hex(b, 2)).join(" ");
      assembly.textContent = item.assembly;
    });
  }
  return {
    controls: mode.element,
    browse(address: number) { mode.select("mem"); memory.browse(address); draw(); },
    draw,
    moved() { if (mode.value === "mem") draw(); },
    refresh(cpu: { pc: number; halted?: boolean }, captured: Int16Array, recent: readonly ExecutedInstruction[],
      mapping?: (address: number) => string | undefined) {
      pc = cpu.pc; halted = !!cpu.halted; image = captured; history = recent.slice(); bankAt = mapping; draw();
    },
  };
}
