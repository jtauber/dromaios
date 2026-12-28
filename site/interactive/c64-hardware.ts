import type { Cpu6510SampledRecord } from "../../src/components/cpus/generated/6510-cpu.js";
import type { C64Bus } from "../../src/machines/6510/commodore-64/bus.js";
import { cutoffHz } from "../../src/machines/6510/commodore-64/sound.js";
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
  const sound = panel("sid");
  const rows = sound.querySelectorAll<HTMLTableRowElement>("tbody tr");
  function voiceColumn(index: number) {
    const cells = Array.from(rows, row => row.cells[index + 1]!);
    const base = 0xd400 + 7 * index;
    function register(row: number, offset: number) {
      const button = document.createElement("button");
      button.className = "lab-memory-link";
      cells[row]!.append(button);
      link(button, base + offset, "");
      return button;
    }
    const wave = register(0, 4), pitch = register(1, 0), adsr = register(4, 5), pulse = register(6, 2);
    cells[3]!.className = "level";
    return (bus: C64Bus, state: ReturnType<C64Bus["sid"]["snapshot"]>) => {
      const { sid } = bus, control = sid.control(index), level = state.level[index]!;
      const enabled = (bit: number) => !!(control & 1 << bit);
      wave.textContent = ["Triangle", "Saw", "Pulse", "Noise"].filter((_, bit) => enabled(bit + 4)).join("+") || "—";
      wave.title = word(base + 4) + " = " + byte(control) + " · output $" + hex(state.wave[index]!, 3);
      pitch.textContent = (sid.frequency(index) * bus.timing.hertz! / 2 ** 24).toFixed(1) + " Hz";
      pitch.title = word(base) + " · increment " + word(sid.frequency(index));
      const modes = ["Sync", "Ring", "Test"].filter((_, bit) => enabled(bit + 1));
      cells[2]!.textContent = [enabled(0) ? "On" : "Off", ...modes].join(" ");
      cells[2]!.classList.toggle("lit", enabled(0));
      const stage = state.stage[index]!;
      const envelope = stage === 0 ? (level ? "Release" : "Idle") : stage === 1 ? "Attack"
        : level === sid.sustain(index) ? "Sustain" : "Decay";
      cells[3]!.textContent = level + " " + envelope;
      cells[3]!.style.setProperty("--level", level / 255 * 100 + "%");
      adsr.textContent = byte(state.port[index * 7 + 5]!) + " " + byte(state.port[index * 7 + 6]!);
      cells[5]!.textContent = "$" + hex(state.phase[index]!, 6);
      pulse.textContent = "$" + hex(sid.width(index), 3);
      cells[7]!.textContent = sid.routing() & 1 << index ? "Filter" : index === 2 && sid.mode() & 128 ? "Muted" : "Direct";
    };
  }
  const voices = [0, 1, 2].map(voiceColumn);
  function sid(bus: C64Bus) {
    const { sid } = bus, state = sid.snapshot();
    for (const draw of voices) draw(bus, state);
    sound.querySelector("[data-osc]")!.textContent = byte(sid.inspect(27));
    sound.querySelector("[data-env]")!.textContent = byte(sid.inspect(28));
    sound.querySelector("[data-volume]")!.textContent = (sid.mode() & 15) + "/15";
    const outputs = ["Low", "Band", "High"].filter((_, bit) => sid.mode() & 16 << bit);
    sound.querySelector("[data-filter]")!.textContent = (outputs.join("+") || "Off") +
      " · ≈" + Math.round(cutoffHz(sid.cutoff())) + " Hz · resonance " + (sid.routing() >>> 4);
  }

  const sprite = vic.querySelector<HTMLSelectElement>("[data-sprite]")!;
  function spriteInfo(bus: C64Bus) {
    const chip = bus.video, index = sprite.selectedIndex, mask = 1 << index;
    const pointer = bus.videoBank + chip.spritePointer(index), block = bus.videoRead(pointer);
    const shape = bus.videoBank + block * 64;
    const size = (chip.inspect(0x1d) & mask ? 48 : 24) + " × " + (chip.inspect(0x17) & mask ? 42 : 21);
    const mode = chip.inspect(0x1c) & mask ? "Multicolour" : "Single colour";
    const enabled = chip.inspect(0x15) & mask ? "Enabled" : "Off";
    vic.querySelector("[data-sprite-info]")!.textContent =
      `${enabled} · X ${chip.spriteX(index)} Y ${chip.inspect(2 * index + 1)} · ${size}`;
    vic.querySelector("[data-sprite-mode]")!.textContent = mode + " · ink " + chip.spriteColour(index, 2);
    link(vic.querySelector("[data-sprite-pointer]")!, pointer, word(pointer) + " = " + byte(block), "vic");
    link(vic.querySelector("[data-sprite-shape]")!, shape, word(shape), "vic");
  }
  function video(bus: C64Bus) {
    sprite.onchange = () => spriteInfo(bus);
    spriteInfo(bus);
    const chip = bus.video, bank = bus.videoBank;
    const screen = bank + chip.screenBase(), bitmap = chip.bitmap();
    const base = bank + (bitmap ? chip.bitmapBase() : chip.characterBase());
    const code = bus.videoRead(screen + cell), colour = bus.colour.read(cell);
    const address = bank + chip.pattern(cell, code);
    const multicolour = chip.multicolourBitmap();
    const mode = multicolour ? "Multicolour bitmap" : bitmap ? "Bitmap" : "Text";
    vic.querySelector("[data-raster]")!.textContent =
      `Line ${chip.raster()} · cycle ${chip.cycle()} · BA ${+chip.available()} · AEC ${+chip.addressEnabled()} · IRQ ${+chip.irq()}` +
      (chip.badLine() ? " · bad line" : "");
    vic.querySelector("[data-bases]")!.textContent = `Bank ${word(bank)} · screen ${word(screen)} · ${bitmap ? "bitmap" : "font"} ${word(base)}`;
    const control = chip.inspect(0x11);
    vic.querySelector("[data-mode]")!.textContent =
      `${mode} · ${chip.fortyColumns() ? 40 : 38} × ${control & 8 ? 25 : 24} · scroll X ${chip.scroll()} Y ${control & 7}`;
    vic.querySelector("[data-pen]")!.textContent = `Light pen ${byte(chip.read(0x13))} ${byte(chip.read(0x14))} · events ${byte(chip.read(0x19))} · mask ${byte(chip.read(0x1a))}`;
    vic.querySelector("[data-cell-label]")!.textContent = `Row ${Math.floor(cell / 40)}, col ${cell % 40}`;
    link(vic.querySelector("[data-cell-code]")!, screen + cell, word(screen + cell) + " = " + byte(code), "vic");
    const colourRam = vic.querySelector<HTMLButtonElement>("[data-cell-ink]")!;
    colourRam.hidden = bitmap && !multicolour;
    if (!colourRam.hidden) link(colourRam, 0xd800 + cell, word(0xd800 + cell) + " = " + byte(colour), "colour");
    link(vic.querySelector("[data-cell-glyph]")!, address, word(address) + " = " + byte(bus.videoRead(address)), "vic");
    for (let y = 0; y < 8; y++) {
      bus.drawRow(dots, 8 * y, bus.videoRead(address + y), code, colour);
    }
    paintC64(glyph, image, dots);
  }

  return {
    select(index: number) { cell = index; },
    video, sid, cia1: adapter("cia1", 0xdc00), cia2: adapter("cia2", 0xdd00),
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
