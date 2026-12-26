import { createCodeView } from "./code-view.js";
import type { CpuZ80Snapshot } from "../../src/components/cpus/generated/z80-cpu.js";
import { createInspectorChoices } from "./inspector-controls.js";
import { registerFields } from "./register-fields.js";
import { decodeZ80, type Z80Catalogue } from "./z80-disassembly.js";

export function createZ80Registers(panel: HTMLElement) {
  const registers = registerFields<CpuZ80Snapshot>(panel);
  const interrupts = panel.querySelector<HTMLElement>("[data-interrupts]")!;
  let state: CpuZ80Snapshot | undefined, before: CpuZ80Snapshot | undefined;
  const bank = createInspectorChoices("Register bank", [
    { value: "main", label: "Main", title: "Active register bank" },
    { value: "alternate", label: "Alt", title: "Alternate register bank" },
  ], "main", () => { if (state) registers.show(state, before); });
  const selected = (cpu: CpuZ80Snapshot) => bank.value === "main" ? cpu : cpu.alternate;
  for (const name of ["pc", "sp"] as const) registers.field(name.toUpperCase(), cpu => cpu[name], 4);
  registers.field("A", cpu => selected(cpu).a, 2);
  for (const name of ["bc", "de", "hl"] as const) registers.field(name.toUpperCase(), cpu => selected(cpu)[name], 4);
  for (const name of ["ix", "iy", "wz"] as const) registers.field(name.toUpperCase(), cpu => cpu[name], 4);
  registers.field("IM", cpu => cpu.im, 1);
  for (const name of ["i", "r"] as const) registers.field(name.toUpperCase(), cpu => cpu[name], 2);
  for (const name of ["s", "z", "y", "h", "x", "pv", "n", "c"] as const) {
    registers.field(name === "pv" ? "P/V" : name.toUpperCase(), cpu => Number(selected(cpu).flags[name]), 1, true);
  }
  return {
    controls: bank.element,
    refresh(cpu: CpuZ80Snapshot, previous?: CpuZ80Snapshot) {
      state = cpu; before = previous; registers.show(cpu, previous);
      interrupts.textContent = `IFF1 ${+cpu.iff1} · IFF2 ${+cpu.iff2}` +
        (cpu.interruptDeferred ? " · IRQ deferred" : "") + (cpu.halted ? " · HALT" : "");
    },
  };
}

export function createZ80Code(panel: HTMLElement, catalogue: Z80Catalogue,
  memory: { readonly address: number; browse(address: number): void },
  breaks: { at(address: number, bank?: string): { enabled: boolean } | undefined; toggle(address: number, bank?: string): void },
  haltMessage = "HALT, awaiting interrupt") {
  return createCodeView(panel, (address, read) => decodeZ80(catalogue, address, read), memory, breaks, haltMessage);
}
