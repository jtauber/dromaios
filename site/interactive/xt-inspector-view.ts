import { registerFields } from "./register-fields.js";
import { cpu8088StateDescription as fields } from "../../src/components/cpus/generated/8088-cpu.js";
import type { Cpu8088Snapshot } from "../../src/components/cpus/generated/8088-cpu.js";
import type { FetchedInstruction } from "../../src/components/cpus/execution-records.js";
import { logical8088, physical8088, xtHex } from "./8088-disassembly.js";
import { readXtStorage, xtCodeRows } from "./xt-inspection.js";
import type { XtBoundary, XtCatalogue } from "./xt-inspection.js";
import type { XtMachine } from "./xt-session.js";
import type { createXtRomAnnotations } from "./xt-rom-guide.js";
import type { DebugLocation } from "./instruction-debugger.js";
import { xtLogicalLocation } from "./xt-debugger.js";

export function createXtRegisterView(panel: HTMLElement) {
  const { field, show } = registerFields<Cpu8088Snapshot>(panel);
  const pointers = panel.querySelector<HTMLElement>("[data-pointers]")!;
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const spec = fields[key];
    if (spec.kind === "unsigned") field(key.toUpperCase(), state => Number(state[key]), spec.bits / 4);
  }
  for (const key of Object.keys(fields.flags.fields) as (keyof Cpu8088Snapshot["flags"])[]) {
    field(key.toUpperCase(), state => Number(state.flags[key]), 1, true);
  }
  return (state: Cpu8088Snapshot, before?: Cpu8088Snapshot) => {
    show(state, before);
    pointers.textContent = `CS:IP ${logical8088(state.cs, state.ip)} → ${xtHex(state.pc, 5)}\nSS:SP ${logical8088(state.ss, state.sp)} → ${xtHex(physical8088(state.ss, state.sp), 5)}`;
  };
}

export function createXtCodeView(panel: HTMLElement, catalogue: XtCatalogue, annotations: ReturnType<typeof createXtRomAnnotations>, changed: () => void) {
  const body = panel.querySelector("tbody")!, status = panel.querySelector<HTMLElement>("[data-code-status]")!;
  const follow = panel.querySelector<HTMLButtonElement>("[data-code-follow]")!;
  let browsing: { readonly cs: number; readonly ip: number; readonly instruction?: FetchedInstruction } | undefined;
  follow.onclick = () => { browsing = undefined; changed(); };
  function refresh(machine: XtMachine, state: Cpu8088Snapshot, records: readonly XtBoundary[]): void {
    const rows = xtCodeRows(catalogue.cpu, browsing ?? state, address => readXtStorage(machine, catalogue.storage, address),
      browsing ? [] : records, browsing?.instruction);
    body.replaceChildren(...rows.map(({ row, kind }) => {
      if (browsing && kind !== "executed") kind = row.cs === state.cs && row.ip === state.ip ? "current" : "ahead";
      const tr = document.createElement("tr");
      const annotation = annotations.annotate(row, machine.bios.loaded);
      tr.classList.add("is-" + kind);
      if (row.flow) tr.classList.add("flow-" + row.flow);
      const pointer = tr.insertCell();
      pointer.textContent = kind === "current" ? "→" : kind === "executed" ? "·" : "";
      if (kind !== "ahead") pointer.setAttribute("aria-label", kind === "current" ? "Current CS:IP" : "Previously executed");
      const entry = tr.insertCell(); entry.textContent = annotation.entry?.name ?? ""; entry.title = annotation.entry?.description ?? "";
      tr.insertCell().textContent = logical8088(row.cs, row.ip);
      tr.insertCell().textContent = xtHex(physical8088(row.cs, row.ip), 5);
      tr.insertCell().textContent = row.bytes.map(b => b === undefined ? "--" : xtHex(b, 2)).join(" ");
      tr.insertCell().textContent = row.assembly;
      const destination = tr.insertCell(); destination.textContent = annotation.target?.name ?? ""; destination.title = annotation.target?.description ?? "";
      const note = tr.insertCell(); note.className = "lab-rom-note"; note.textContent = annotation.note ?? "";
      return tr;
    }));
    follow.hidden = !browsing;
    status.textContent = browsing ? `Browsing ${logical8088(browsing.cs, browsing.ip)} · ${browsing.instruction ? "captured instruction, following rows from current storage" : "current storage"}`
      : state.halted ? "Halted · CS:IP points past HLT" : state.waiting ? "Waiting for TEST" : "Following CS:IP";
  }
  return { refresh, reset(): void { browsing = undefined; },
    browse(location: DebugLocation, instruction?: FetchedInstruction): void {
      const logical = xtLogicalLocation(location);
      if (!logical) throw new Error("The captured code location has no valid CS:IP pair.");
      browsing = { ...logical, instruction };
      changed();
    },
  };
}
