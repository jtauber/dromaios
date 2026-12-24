import type { CpuSm83Snapshot } from "../../src/components/cpus/generated/sm83-cpu.js";
import { renderGameBoyScreen } from "../../src/machines/sm83/display.js";
import { gameBoyButtons, type GameBoy, type GameBoyButton } from "../../src/machines/sm83/runtime.js";
import type { GameBoySession } from "./game-boy-session.js";
import { hex } from "./hex.js";
import { registerFields } from "./register-fields.js";

const palette = [[238, 245, 197], [171, 197, 115], [85, 120, 77], [25, 54, 47]] as const;

export function createGameBoyScreen(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d", { alpha: false })!;
  const image = context.createImageData(canvas.width, canvas.height);
  return (machine: GameBoy) => {
    const shades = renderGameBoyScreen(machine);
    for (let n = 0; n < shades.length; n++) {
      const [r, g, b] = palette[shades[n]!]!;
      const offset = n * 4;
      image.data[offset] = r; image.data[offset + 1] = g; image.data[offset + 2] = b; image.data[offset + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  };
}

const keys: Readonly<Record<string, GameBoyButton>> = {
  ArrowLeft: "Left", ArrowRight: "Right", ArrowDown: "Down", ArrowUp: "Up",
  KeyX: "A", KeyZ: "B", ShiftLeft: "Select", ShiftRight: "Select", Enter: "Start",
};

export function createGameBoyJoypad(root: HTMLElement, screen: HTMLCanvasElement, current: () => GameBoySession) {
  const controls = [...root.querySelectorAll<HTMLButtonElement>("[data-gb-key]")];
  let enabled = false;
  function show() {
    const held = current().machine.chip.snapshot().keys;
    for (const control of controls) {
      const bit = gameBoyButtons.indexOf(control.dataset.gbKey as GameBoyButton);
      control.setAttribute("aria-pressed", String(Boolean(held & (1 << bit))));
    }
  }
  function release() { current().release(); show(); }
  screen.addEventListener("blur", release);
  screen.onkeydown = event => {
    const button = keys[event.code];
    if (!button || !enabled || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    if (!event.repeat) { current().hold(event.code, button); show(); }
  };
  screen.onkeyup = event => { if (keys[event.code]) { current().lift(event.code); show(); } };
  for (const control of controls) {
    const button = control.dataset.gbKey as GameBoyButton;
    control.onpointerdown = event => {
      if (!enabled || event.button !== 0) return;
      event.preventDefault();
      screen.focus({ preventScroll: true });
      control.setPointerCapture(event.pointerId);
      current().hold(event.pointerId, button);
      show();
    };
    control.onlostpointercapture = control.onpointercancel = control.onpointerup = event => {
      current().lift(event.pointerId); show();
    };
    control.onkeydown = event => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (enabled && !event.repeat) { current().hold(event.code, button); show(); }
    };
    control.onkeyup = event => { current().lift(event.code); show(); };
    control.onblur = release;
  }
  return (active: boolean) => {
    enabled = active;
    for (const control of controls) control.disabled = !active;
    show();
  };
}

export function createSm83Registers(panel: HTMLElement) {
  const fields = registerFields<CpuSm83Snapshot>(panel);
  const interrupts = panel.querySelector<HTMLElement>("[data-interrupts]")!;
  for (const name of ["pc", "sp", "af", "bc", "de", "hl"] as const) {
    fields.field(name.toUpperCase(), cpu => cpu[name], 4);
  }
  for (const flag of ["z", "n", "h", "c"] as const) {
    fields.field(flag.toUpperCase(), cpu => +cpu.flags[flag], 1, true);
  }
  return (cpu: CpuSm83Snapshot, before?: CpuSm83Snapshot) => {
    fields.show(cpu, before);
    interrupts.textContent = `IME ${+cpu.ime}` + (cpu.imePending ? " · EI pending" : "")
      + (cpu.stopped ? " · STOP" : cpu.halted ? " · HALT" : cpu.haltBug ? " · HALT bug" : "");
  };
}

export function createGameBoyHardware(panel: HTMLElement, browse: (address: number) => void) {
  const device = (name: string) => panel.querySelector<HTMLElement>(`[data-device="${name}"]`)!;
  const joypad = device("JOYP"), lcd = device("LCD"), dma = device("DMA");
  const registers = panel.querySelector<HTMLElement>("[data-lcd-registers]")!;
  const names = ["LCDC", "STAT", "SCY", "SCX", "LY", "LYC", "DMA", "BGP", "OBP0", "OBP1", "WY", "WX"];
  const values = names.map((name, offset) => {
    const button = document.createElement("button"), value = document.createElement("span");
    button.type = "button"; button.append(name, value);
    button.title = `Show $${hex(0xff40 + offset, 4)} in Memory`;
    button.onclick = () => browse(0xff40 + offset);
    registers.append(button);
    return value;
  });
  const rows = ["Both rows", "Buttons", "Directions", "Neither row"];
  const modes = ["HBlank", "VBlank", "OAM search", "Pixel transfer"];
  return ({ chip }: GameBoy) => {
    const state = chip.snapshot();
    const held = gameBoyButtons.filter((_, n) => state.keys & (1 << n));
    joypad.textContent = `$${hex(chip.read(0), 2)} · ${rows[state.rows >> 4]} · ${held.join(" + ") || "Released"}`;
    lcd.textContent = chip.lcdEnabled()
      ? `LY ${chip.ly()} · dot ${state.dot} · ${modes[chip.mode()]}` : "Off";
    dma.textContent = chip.copying()
      ? `$${hex(chip.dmaAddress(), 4)} → $${hex(0xfe00 + state.index, 4)} · ${state.index}/160`
      : state.starting || state.written ? `Page $${hex(state.dma, 2)} · starting` : "Idle";
    values.forEach((value, i) => { value.textContent = "$" + hex(chip.read(0x40 + i) as number, 2); });
  };
}
