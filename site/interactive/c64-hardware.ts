import type { Cpu6510SampledRecord } from "../../src/components/cpus/generated/6510-cpu.js";
import type { C64Bus } from "../../src/machines/6510/commodore-64/bus.js";
import { hex } from "./6502-disassembly.js";
import type { MemoryView } from "./c64-debugger.js";
import { paintC64 } from "./c64-screen.js";

const word = (value: number) => "$" + hex(value);
const byte = (value: number) => "$" + hex(value, 2);
const bits = (value: number) => value.toString(2).padStart(8, "0");

export function createC64Hardware(panel: (id: string) => HTMLElement, browse: (address: number, view?: MemoryView) => void) {
  function link(button: HTMLButtonElement, address: number, text: string, view: MemoryView = "cpu") {
    button.textContent = text;
    button.title = "Inspect " + word(address) + " in Memory";
    button.onclick = () => browse(address, view);
  }
  function adapter(id: "cia1" | "cia2", base: number) {
    const root = panel(id);
    function row(name: string, register: number, table: string) {
      const row = root.querySelector<HTMLTableSectionElement>(`[data-${table}]`)!.insertRow();
      const button = document.createElement("button");
      button.className = "lab-memory-link";
      link(button, base + register, name);
      row.insertCell().append(button);
      const cells = Array.from({ length: 4 }, () => row.insertCell());
      return (...values: string[]) => values.forEach((value, i) => { cells[i]!.textContent = value; });
    }
    const ports = [row("PA", 0, "ports"), row("PB", 1, "ports")];
    const timers = [row("A", 4, "timers"), row("B", 6, "timers")];
    link(root.querySelector("[data-icr]")!, base + 13, word(base + 13));
    const events = root.querySelector<HTMLElement>("[data-events]")!;
    return (bus: Pick<C64Bus, "cia1" | "cia2">) => {
      const cia = bus[id], state = cia.snapshot();
      for (const i of [0, 1]) {
        const pins = cia.inspect(i), control = state.control[i]!;
        ports[i]!(byte(state.port[i]!), byte(state.ddr[i]!), byte(pins), bits(pins));
        timers[i]!(word(state.counter[i]!), word(state.period[i]!), byte(control),
          !(control & 1) ? "Stopped" : control & 8 ? "One-shot" : "Running");
      }
      events.textContent = `Events ${byte(state.events)} · mask ${byte(state.mask)} · ${id === "cia1" ? "IRQ" : "NMI"} ${+cia.irq()}`;
    };
  }
  const vic = panel("video");
  const glyph = vic.querySelector<HTMLCanvasElement>("[data-glyph]")!.getContext("2d")!;
  const image = glyph.createImageData(8, 8), dots = new Uint8Array(64);
  let cell = 7 * 40 + 1; // first digit in the walkthrough
  function video(bus: C64Bus) {
    const chip = bus.video, bank = bus.videoBank;
    const screen = bank + chip.screenBase(), font = bank + chip.characterBase();
    const code = bus.videoRead(screen + cell), ink = bus.colour.read(cell);
    const address = font + 8 * code;
    vic.querySelector("[data-raster]")!.textContent =
      `Line ${chip.raster()} · cycle ${chip.cycle()} · BA ${+chip.available()} · AEC ${+chip.addressEnabled()} · IRQ ${+chip.irq()}` +
      (chip.badLine() ? " · bad line" : "");
    vic.querySelector("[data-bases]")!.textContent = `Bank ${word(bank)} · screen ${word(screen)} · font ${word(font)}`;
    vic.querySelector("[data-pen]")!.textContent = `Light pen ${byte(chip.read(0x13))} ${byte(chip.read(0x14))} · events ${byte(chip.read(0x19))} · mask ${byte(chip.read(0x1a))}`;
    vic.querySelector("[data-cell-label]")!.textContent = `Row ${Math.floor(cell / 40)}, col ${cell % 40}`;
    link(vic.querySelector("[data-cell-code]")!, screen + cell, word(screen + cell) + " = " + byte(code), "vic");
    link(vic.querySelector("[data-cell-ink]")!, 0xd800 + cell, word(0xd800 + cell) + " = " + byte(ink));
    link(vic.querySelector("[data-cell-glyph]")!, address, word(address) + " = " + byte(bus.videoRead(address)), "vic");
    for (let y = 0; y < 8; y++) {
      const row = bus.videoRead(address + y);
      for (let x = 0; x < 8; x++) dots[8*y+x] = row & (128 >> x) ? ink : chip.paper();
    }
    paintC64(glyph, image, dots);
  }

  return {
    select(index: number) { cell = index; },
    video, cia1: adapter("cia1", 0xdc00), cia2: adapter("cia2", 0xdd00),
    bus(bus: C64Bus, records: readonly { record: Cpu6510SampledRecord; bank: string }[]) {
      const root = panel("bus");
      root.querySelector("[data-banks]")!.textContent = [0xa000, 0xd000, 0xe000].map(address =>
        word(address) + " " + bus.readSpace(address)).join(" · ");
      root.querySelector("[data-transfers]")!.textContent = records.slice(-3).reverse().map(({ record, bank }) => {
        const lines = [`${bank}:${hex(record.before.pc)} · ${record.clocks} clocks`];
        let waits = 0;
        for (const cycle of record.cycles) {
          if (cycle.kind === "wait") { waits++; continue; }
          if (waits) lines.push(`  Wait  ${word(cycle.address)} × ${waits}`);
          waits = 0;
          lines.push(`  ${cycle.kind === "write" ? "Write" : "Read "} ${word(cycle.address)}  ${byte(cycle.value)}`);
        }
        return lines.join("\n");
      }).join("\n\n") || "Step to see processor bus cycles.";
    },
  };
}
