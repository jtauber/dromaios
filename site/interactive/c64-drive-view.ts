import type { Drive1541 } from "../../src/machines/6502/commodore-1541/drive.js";
import { hex, type InstructionCatalogue } from "./6502-disassembly.js";
import { create6502Code, create6502Registers } from "./6502-inspectors.js";
import { createBytePoints } from "./byte-points.js";
import { driveSpace, type createDriveDebugger } from "./c64-drive-debugger.js";
import type { createMemoryInspector } from "./memory-inspector.js";
import { captureMemory } from "./memory-window.js";

const byte = (value: number) => "$" + hex(value, 2);
const word = (value: number) => "$" + hex(value);
const irqNames = ["CA2", "CA1", "SR", "CB2", "CB1", "T2", "T1"];

function viaView(panel: HTMLElement, serial: boolean, browse: (address: number) => void) {
  const base = serial ? 0x1800 : 0x1c00;
  const at = (key: string) => panel.querySelector<HTMLElement>(`[data-via-${key}]`)!;
  function link(parent: HTMLElement, offset: number, label: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lab-memory-link";
    button.title = "Inspect 1541 " + word(base + offset);
    button.onclick = () => browse(base + offset);
    parent.append(button);
    return (value: string) => { button.textContent = label + value; };
  }
  const ports = [1, 0].map(index => {
    const row = panel.querySelector("tbody")!.insertRow();
    link(row.insertCell(), index, index ? "PA" : "PB")("");
    const output = row.insertCell(), direction = link(row.insertCell(), index + 2, "");
    const input = row.insertCell(), read = row.insertCell(), bits = row.insertCell();
    return (latch: number, ddr: number, pins: number, value: number) => {
      output.textContent = byte(latch);
      direction(byte(ddr));
      input.textContent = byte(pins);
      read.textContent = byte(value);
      bits.textContent = value.toString(2).padStart(8, "0");
    };
  });
  const first = link(at("timers"), 4, "T1 "), second = link(at("timers"), 8, "T2 ");
  const latch = link(at("timers"), 6, "Latch ");
  const acr = link(at("mode"), 11, "ACR "), pcr = link(at("mode"), 12, "PCR "), shift = link(at("mode"), 10, "SR ");
  const flags = link(at("flags"), 13, "IFR "), mask = link(at("flags"), 14, "IER ");
  return (drive: Drive1541) => {
    const { board, serial: cable, controller } = drive.machine;
    const chip = serial ? cable : controller;
    const { r, input_a, input_b } = chip.snapshot();
    const pair = (offset: number) => word(chip.inspect(offset) | chip.inspect(offset + 1) << 8);
    ports[0]!(r[1]!, r[3]!, input_a, chip.inspect(1));
    ports[1]!(r[0]!, r[2]!, input_b, chip.inspect(0));
    first(pair(4)); second(pair(8)); latch(pair(6));
    acr(byte(r[11]!)); pcr(byte(r[12]!)); shift(byte(r[10]!));
    flags(byte(chip.inspect(13))); mask(byte(chip.inspect(14)));
    const pending = irqNames.filter((_, bit) => r[13]! & 1 << bit);
    at("events").textContent = "IRQ " + +chip.irq() + " · Pending " + (pending.join(", ") || "none");
    at("lines").textContent = serial
      ? `ATN ${+!board.attention()} · CLK ${drive.computerPins >> 6 & 1} · DATA ${drive.computerPins >> 7 & 1}`
      : `Track ${drive.track} · ${drive.motor ? "Motor on" : "Motor off"} · ${board.reading(r[12]!) ? "Read" : "Write"}` +
        (board.sync() ? " · SYNC" : "");
  };
}

export function createDriveView(panel: (id: string) => HTMLElement, catalogue: InstructionCatalogue,
  memory: ReturnType<typeof createMemoryInspector>, browse: (address: number) => void,
  debug: ReturnType<typeof createDriveDebugger>) {
  const root = panel("drive-cpu");
  const at = (key: string) => root.querySelector<HTMLElement>(`[data-unit-${key}]`)!;
  const registers = create6502Registers(root);
  const points = createBytePoints(panel("drive-stops"), debug, memory, () => { code.draw(); points.refresh(); },
    "c64:drive8", 0, undefined, panel("memory").querySelector<HTMLElement>("[data-drive-addresses]")!);
  const code = create6502Code(root, catalogue, memory, browse, points.breaks);
  const via1 = viaView(panel("via1"), true, browse), via2 = viaView(panel("via2"), false, browse);
  function cpu(drive: Drive1541) {
    const state = drive.machine.cpu.snapshot();
    const previous = debug.recent.at(-1);
    registers.show(state, previous?.before);
    const { serial, controller } = drive.machine;
    at("clock").textContent = drive.clock.toLocaleString() + " drive clocks · " + driveSpace(state.pc);
    at("irq").textContent = "IRQ " + +(serial.irq() || controller.irq()) + (state.pendingInterrupt ? " · entry pending" : "");
    const access = previous?.accesses.at(-1);
    at("access").textContent = previous && access
      ? `${word(previous.before.pc)} · ${previous.clocks} clocks · last ${access.kind} ${word(access.address)} = ${byte(access.value)}`
      : "";
    code.refresh(state, captureMemory(address => drive.peek(address)),
      debug.recent.flatMap(record => record.instruction ? [record.instruction] : []));
  }
  return {
    code, points,
    refresh(drive: Drive1541 | undefined, visible: (name: string) => boolean, runnable: boolean) {
      for (const id of ["drive-cpu", "via1", "via2"]) {
        const tool = panel(id);
        tool.querySelector<HTMLElement>("[data-connected]")!.hidden = !drive;
        tool.querySelector<HTMLElement>("[data-disconnected]")!.hidden = !!drive;
      }
      if (!drive) return;
      for (const action of ["step", "over", "out"]) {
        root.querySelector<HTMLButtonElement>(`[data-unit-${action}]`)!.disabled =
          !runnable || action === "out" && !debug.canStepOut;
      }
      if (visible("drive-cpu")) cpu(drive);
      if (visible("via1")) via1(drive);
      if (visible("via2")) via2(drive);
      points.refresh();
    },
  };
}
