import type { CpuSm83Snapshot } from "../../src/components/cpus/generated/sm83-cpu.js";
import type { Mbc3RtcSnapshot } from "../../src/components/devices/generated/mbc3-rtc.js";
import type { CartridgeBanks } from "../../src/machines/sm83/cartridge.js";
import { renderGameBoyColorScreen, renderGameBoyScreen } from "../../src/machines/sm83/display.js";
import type { GameBoyColor } from "../../src/machines/sm83/color.js";
import { rgb555, type DotBuffer } from "./game-boy-graphics.js";
import { gameBoyButtons, type GameBoy, type GameBoyButton } from "../../src/machines/sm83/runtime.js";
import type { BankSwitch } from "./game-boy-banks.js";
import type { GameBoySession } from "./game-boy-session.js";
import { hex } from "./hex.js";
import { registerFields } from "./register-fields.js";

export const gameBoyShades = [[238, 245, 197], [171, 197, 115], [85, 120, 77], [25, 54, 47]] as const;

export function shadeCanvas(canvas: HTMLCanvasElement, transparent = false) {
  const context = canvas.getContext("2d", { alpha: transparent })!;
  let image = context.createImageData(canvas.width, canvas.height);
  return (shades: DotBuffer) => {
    if (canvas.height !== image.height) image = context.createImageData(canvas.width, canvas.height);
    for (let n = 0; n < shades.length; n++) {
      const sample = shades[n]!;
      const rgb = shades instanceof Uint16Array ? (sample < 0x8000 ? rgb555(sample) : undefined) : gameBoyShades[sample];
      const offset = n * 4;
      if (!rgb) { image.data[offset + 3] = 0; continue; }
      const [r, g, b] = rgb;
      image.data[offset] = r; image.data[offset + 1] = g; image.data[offset + 2] = b; image.data[offset + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  };
}

export function createGameBoyScreen(canvas: HTMLCanvasElement) {
  const draw = shadeCanvas(canvas);
  return (machine: GameBoy | GameBoyColor) => draw("color" in machine
    ? renderGameBoyColorScreen(machine) : renderGameBoyScreen(machine));
}

const keys: Readonly<Record<string, GameBoyButton>> = {
  ArrowLeft: "Left", ArrowRight: "Right", ArrowDown: "Down", ArrowUp: "Up",
  KeyX: "A", KeyZ: "B", ShiftLeft: "Select", ShiftRight: "Select", Enter: "Start",
};

const peerKeys: Readonly<Record<string, GameBoyButton>> = {
  KeyA: "Left", KeyD: "Right", KeyS: "Down", KeyW: "Up",
  KeyV: "A", KeyC: "B", KeyQ: "Select", KeyE: "Start",
};

export function createGameBoyJoypad(root: HTMLElement, screen: HTMLCanvasElement, current: () => GameBoySession) {
  const controls = [...root.querySelectorAll<HTMLButtonElement>("[data-gb-key]")].map(control => ({
    control, button: control.dataset.gbKey as GameBoyButton,
    player: control.closest("[data-player='2']") ? 2 as const : 1 as const,
  }));
  let enabled = false;
  function show() {
    const { machine, peer } = current();
    const held = [machine.chip.snapshot().keys, peer?.chip.snapshot().keys ?? 0];
    for (const { control, button, player } of controls) {
      control.setAttribute("aria-pressed", String(Boolean(held[player - 1]! & (1 << gameBoyButtons.indexOf(button)))));
    }
  }
  function release() { current().release(); show(); }
  for (const canvas of [screen, root.querySelector<HTMLCanvasElement>("[data-peer-screen]")!]) {
    canvas.addEventListener("blur", release);
    canvas.onkeydown = event => {
      const button = keys[event.code] ?? (current().peer && peerKeys[event.code]);
      if (!button || !enabled || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      if (!event.repeat) { current().hold(event.code, button, keys[event.code] ? 1 : 2); show(); }
    };
    canvas.onkeyup = event => {
      if (keys[event.code] || peerKeys[event.code]) { current().lift(event.code); show(); }
    };
  }
  for (const { control, button, player } of controls) {
    control.onpointerdown = event => {
      if (!enabled || event.button !== 0) return;
      event.preventDefault();
      screen.focus({ preventScroll: true });
      control.setPointerCapture(event.pointerId);
      current().hold(event.pointerId, button, player);
      show();
    };
    control.onlostpointercapture = control.onpointercancel = control.onpointerup = event => {
      current().lift(event.pointerId); show();
    };
    control.onkeydown = event => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (enabled && !event.repeat) { current().hold(event.code, button, player); show(); }
    };
    control.onkeyup = event => { current().lift(event.code); show(); };
    control.onblur = release;
  }
  return (active: boolean) => {
    enabled = active;
    for (const { control, player } of controls) control.disabled = !active || (player === 2 && !current().peer);
    show();
  };
}

export function createGameBoyCable(root: HTMLElement) {
  const panel = root.querySelector<HTMLElement>("[data-cable]")!;
  const rows = [...panel.querySelectorAll<HTMLTableRowElement>("[data-port]")];
  const wire = panel.querySelector<HTMLElement>("[data-link-bit]")!;
  const display = root.querySelector<HTMLElement>("[data-peer-display]")!;
  const controls = root.querySelector<HTMLElement>("[data-player='2']")!;
  const screen = createGameBoyScreen(display.querySelector("canvas")!);
  function port(row: HTMLTableRowElement, { chip, clock }: GameBoy) {
    const control = chip.read(2) as number;
    const values = [clock.ticks.toLocaleString(), chip.frame().toLocaleString(),
      "$" + hex(chip.read(1) as number, 2), "$" + hex(control, 2),
      control & 1 ? "Internal" : "External", control & 0x80 ? chip.serialBits() + "/8" : "Idle"];
    values.forEach((value, i) => { row.cells[i + 1]!.textContent = value; });
  }
  return ({ machine, peer, lastShift }: GameBoySession, draw: boolean, inspect: boolean) => {
    panel.hidden = display.hidden = controls.hidden = !peer;
    if (!peer) return;
    if (draw) screen(peer);
    if (!inspect) return;
    port(rows[0]!, machine);
    port(rows[1]!, peer);
    wire.textContent = lastShift
      ? `P${lastShift.driver} clock · P1 sent ${lastShift.first} · P2 sent ${lastShift.second}`
      : "Cable connected · ready to trace";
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
  const extra = panel.querySelector<HTMLElement>("[data-color-hardware]")!;
  const speed = device("KEY1"), video = device("VBK"), work = device("SVBK"), transfer = device("HDMA5");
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
  return (machine: GameBoy | GameBoyColor) => {
    const { chip } = machine;
    const state = chip.snapshot();
    const held = gameBoyButtons.filter((_, n) => state.keys & (1 << n));
    joypad.textContent = `$${hex(chip.read(0), 2)} · ${rows[state.rows >> 4]} · ${held.join(" + ") || "Released"}`;
    lcd.textContent = chip.lcdEnabled()
      ? `LY ${chip.ly()} · dot ${state.dot} · ${modes[chip.mode()]}` : "Off";
    dma.textContent = chip.copying()
      ? `$${hex(chip.dmaAddress(), 4)} → $${hex(0xfe00 + state.index, 4)} · ${state.index}/160`
      : state.starting || state.written ? `Page $${hex(state.dma, 2)} · starting` : "Idle";
    values.forEach((value, i) => { value.textContent = "$" + hex(chip.read(0x40 + i) as number, 2); });
    const color = "color" in machine ? machine.color : undefined;
    extra.hidden = !color || color.compatibility();
    if (!color || extra.hidden) return;
    speed.textContent = (color.doubleSpeed() ? "2× · 8.389 MHz" : "1× · 4.194 MHz")
      + (color.switching() ? " · switching" : color.armed() ? " · armed" : "");
    video.textContent = `VRAM ${+color.highVideo()} · $8000–$9FFF`;
    work.textContent = `WRAM ${color.workBank()} · $D000–$DFFF`;
    const { blocks, horizontal, from } = color.snapshot();
    if (!color.videoActive()) {
      // Cancelling replaces the length bits. They no longer count bytes left.
      transfer.textContent = blocks ? `Cancelled · $${hex(color.read(0x55) as number, 2)}` : "Idle";
      return;
    }
    const remaining = blocks * 16 - (from & 15);
    const mode = horizontal ? "HBlank" : "General";
    const destination = 0x8000 + (color.videoDestination() & 0x1fff);
    transfer.textContent = `${mode} · $${hex(from, 4)} → $${hex(destination, 4)} · ${remaining} B left`;
  };
}
export function createGameBoySound(panel: HTMLElement, browse: (address: number) => void) {
  const device = (name: string) => panel.querySelector<HTMLElement>(`[data-device="${name}"]`)!;
  const power = device("NR52"), gains = device("NR50"), routes = device("NR51");
  const rows = [...panel.querySelectorAll<HTMLTableRowElement>("[data-channel]")];
  const wave = panel.querySelector<HTMLElement>("[data-wave-samples]")!;
  const samples = Array.from({ length: 32 }, (_, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.onclick = () => browse(0xff30 + (index >> 1));
    wave.append(button);
    return button;
  });
  const duty = ["12.5%", "25%", "50%", "75%"];
  const shifts = ["Mute", "Full", "½", "¼"];
  return ({ sound, clock }: GameBoy) => {
    const { port, running, dac, level, length, phase, position, wave, power: on } = sound.snapshot();
    const volume = port[20]!, switches = port[21]!;
    power.textContent = on ? `On · step ${phase}` : "Off";
    gains.textContent = `L${1 + (volume >> 4 & 7)} R${1 + (volume & 7)}`;
    routes.textContent = "$" + hex(switches, 2);
    rows.forEach((row, i) => {
      const [, route, amplitude, counter, detail] = row.cells;
      const base = i * 5, control = port[base + 2]!;
      const routed = (switches & (16 << i) ? "L" : "") + (switches & (1 << i) ? "R" : "");
      row.classList.toggle("gb-active", !!running[i]);
      route!.textContent = routed || "—";
      const envelope = control & 7 ? (control & 8 ? "↑" : "↓") : "";
      const setting = i === 2 ? shifts[control >> 5 & 3]! : String(level[i]) + envelope;
      amplitude!.textContent = !dac[i] ? "Off" : running[i] ? setting : "Idle";
      counter!.textContent = port[base + 4]! & 0x40 ? String(length[i]) : "Hold";
      if (i === 3) {
        const mode = port[18]!;
        const rate = Math.round(clock.hertz! / (4 * sound.noisePeriod()));
        detail!.textContent = `${mode & 8 ? 7 : 15}-bit · ${mode >= 0xe0 ? "Stopped" : rate + " Hz"}`;
      } else {
        const rate = clock.hertz! / ((i === 2 ? 64 : 32) * sound.period(i));
        const sweep = i === 0 && running[i] && (port[0]! & 0x70) && (port[0]! & 7) ? (port[0]! & 8 ? " ↘" : " ↗") : "";
        const shape = i === 2 ? `#${position[i]}` : duty[port[base + 1]! >> 6];
        detail!.textContent = `${shape} · ${Math.round(rate)} Hz${sweep}`;
      }
    });
    samples.forEach((button, index) => {
      const offset = index >> 1;
      const value = wave[offset]! >> (index & 1 ? 0 : 4) & 15;
      button.style.setProperty("--height", (value + 1) * 6.25 + "%");
      button.classList.toggle("gb-current", !!running[2] && index === position[2]);
      button.title = `Sample ${index} = ${value} · $${hex(0xff30 + offset, 4)} ${index & 1 ? "low" : "high"} nibble`;
    });
  };
}

function clockTime([s, m, h, low, control]: Mbc3RtcSnapshot["live"]) {
  const day = low + ((control & 1) << 8);
  const time = [h, m, s].map(value => String(value).padStart(2, "0")).join(":");
  return `Day ${day} · ${time}` + (control & 64 ? " · halted" : "") + (control & 128 ? " · carry" : "");
}

function externalWindow(banks: CartridgeBanks) {
  if (banks.rtc !== undefined) {
    const name = ["seconds", "minutes", "hours", "day low", "day high"][banks.rtc - 8];
    return `RTC ${hex(banks.rtc, 2)} · ${name}`;
  }
  return banks.ram === undefined ? "Unmapped" : `RAM ${hex(banks.ram, 2)}`;
}

export function createCartridgeInspector(panel: HTMLElement, browse: (address: number) => void) {
  const info = panel.querySelector<HTMLElement>("[data-cartridge-info]")!;
  const header = panel.querySelector<HTMLElement>("[data-cart-header]")!;
  const registers = panel.querySelector<HTMLElement>("[data-cart-registers]")!;
  const fields = [...registers.querySelectorAll("button")];
  const clockInfo = panel.querySelector<HTMLElement>("[data-cart-clock]")!;
  const live = panel.querySelector<HTMLElement>("[data-clock-live]")!;
  const latched = panel.querySelector<HTMLElement>("[data-clock-latched]")!;
  panel.querySelector<HTMLButtonElement>("[data-clock-command]")!.onclick = () => browse(0x6000);
  const windows = [...panel.querySelectorAll<HTMLButtonElement>("[data-window]")];
  for (const button of windows) button.onclick = () => browse(parseInt(button.dataset.window!, 16));
  const links = [...info.querySelectorAll("button")];
  return ({ cartridge }: GameBoy, inspect = true) => {
    for (const link of links) link.disabled = !inspect;
    const { image, controller } = cartridge;
    info.hidden = !image;
    if (!image) return;
    const mbc2 = image.controller === "MBC2";
    const ram = mbc2 ? "512 × 4-bit RAM" : image.ramBytes ? `${image.ramBytes / 1024} KiB RAM` : "No RAM";
    const motor = cartridge.motor;
    const rumble = motor === undefined ? "" : motor ? "Motor on" : "Motor off";
    header.textContent = [image.title, `${image.controller} $${hex(image.type, 2)}`,
      `${image.rom.size / 1024} KiB ROM`, ram, rumble].filter(Boolean).join(" · ");
    header.title = `Header $0147–$0149 · ${[0x147, 0x148, 0x149].map(at => hex(image.rom.read(at), 2)).join(" ")} · SHA-256 ${image.sha256}`;
    const clock = cartridge.clock;
    clockInfo.hidden = !clock;
    if (clock) {
      live.textContent = "Live · " + clockTime(clock.live);
      latched.textContent = "Latched · " + clockTime(clock.capture);
    }
    registers.hidden = !controller;
    if (controller) {
      const values: Readonly<Record<string, number | boolean | readonly number[]>> = controller.snapshot();
      for (const button of fields) {
        const name = button.dataset.cartRegister!;
        const value = values[name.toLowerCase()];
        button.hidden = value === undefined;
        if (value !== undefined) {
          if (name === "ROMB") button.dataset.address = mbc2 ? "2100" : "2000";
          button.title = `Show $${button.dataset.address} in Memory to watch writes to ${name}`;
          const digits = name === "BANK1" || name === "ROMB" || name === "ROMB0" ? 2 : 1;
          button.querySelector("span")!.textContent = hex(+value, digits);
        }
      }
    }
    for (const button of windows) {
      const at = parseInt(button.dataset.window!, 16), external = at === 0xa000;
      button.hidden = external && !image.ramBytes && !clock;
      if (button.hidden) continue;
      if (external && cartridge.banks?.ram === undefined) {
        const label = externalWindow(cartridge.banks!);
        button.querySelector("span")!.textContent = "→ " + label + (cartridge.ramEnabled ? " open" : " closed");
        button.title = "Show $A000 in Memory · " + label;
        continue;
      }
      const offset = external ? cartridge.ramOffset(at) : cartridge.romOffset(at);
      const bank = hex(offset / (external ? 0x2000 : 0x4000), 2);
      const gate = external ? (cartridge.ramEnabled ? " open" : " closed") : "";
      button.querySelector("span")!.textContent = `→ ${external ? "RAM" : "ROM"} ${bank}${gate}`;
      const target = external && mbc2 ? "Cell $000 · repeats every $0200 bytes"
        : `${external ? "RAM" : "File"} offset $${hex(offset, external ? 4 : 6)}`;
      button.title = `Show $${button.dataset.window} in Memory · ${target}`;
    }
  };
}

/** Addresses in history belong to the instruction as fetched, even if it replaced its own bank. */
export function createBankHistory(panel: HTMLElement, browse: (address: number) => void,
  breaks: { at(address: number, bank?: string): { enabled: boolean } | undefined; toggle(address: number, bank?: string): void }) {
  const list = panel.querySelector<HTMLOListElement>("[data-bank-history]")!;
  const status = panel.querySelector<HTMLElement>("[data-bank-status]")!;
  let latest: BankSwitch | undefined;
  function link(label: string, address: number) {
    const button = document.createElement("button");
    button.type = "button"; button.className = "lab-memory-link";
    button.textContent = label;
    button.title = `Show $${hex(address, 4)} in Memory (current mapping)`;
    button.onclick = () => browse(address);
    return button;
  }
  function row({ frame, pc, bank, instruction, writes, before, after }: BankSwitch) {
    const item = document.createElement("li"), heading = document.createElement("div");
    const address = (bank ? bank + ":" : "$") + hex(pc, 4);
    if (instruction !== "Interrupt") {
      const marker = document.createElement("button");
      marker.type = "button"; marker.className = "lab-breakpoint-marker";
      marker.title = `Toggle breakpoint at ${address}`;
      marker.setAttribute("aria-label", marker.title);
      marker.onclick = () => breaks.toggle(pc, bank);
      heading.append(marker);
    }
    const when = document.createElement("span");
    when.textContent = `Frame ${frame}`;
    heading.append(link(address, pc), " " + instruction, when);
    item.append(heading);
    for (const write of writes) item.append(link(`$${hex(write.address, 4)} ← $${hex(write.value, 2)}`, write.address));
    for (const [field, at] of [["lower", 0], ["upper", 0x4000]] as const) {
      const old = before[field], next = after[field];
      if (old !== next) item.append(link(`$${hex(at, 4)} · ROM ${hex(old, 2)} → ${hex(next, 2)}`, at));
    }
    if (before.ram !== after.ram || before.rtc !== after.rtc) {
      item.append(link(`$A000 · ${externalWindow(before)} → ${externalWindow(after)}`, 0xa000));
    }
    return item;
  }
  return (switches: readonly BankSwitch[]) => {
    status.textContent = switches.length ? "Newest first · up to 64 switches · select a dot to break on replay"
      : "No bank changes since power-on or restore.";
    if (switches[0] !== latest) {
      list.replaceChildren(...switches.map(row));
      latest = switches[0];
    }
    switches.forEach(({ pc, bank }, index) => {
      const marker = list.children[index]!.querySelector(".lab-breakpoint-marker");
      if (!marker) return;
      const active = !!breaks.at(pc, bank)?.enabled;
      marker.textContent = active ? "●" : "○";
      marker.setAttribute("aria-pressed", String(active));
    });
  };
}
/** A page of simultaneous wire samples. Short groups show just the bits observed. */
export function createSerialInspector(panel: HTMLElement, current: () => GameBoySession) {
  const count = panel.querySelector<HTMLElement>("[data-serial-count]")!;
  const rows = panel.querySelector<HTMLTableSectionElement>("[data-serial-bytes]")!;
  const newer = panel.querySelector<HTMLButtonElement>("[data-newer]")!;
  const older = panel.querySelector<HTMLButtonElement>("[data-older]")!;
  const size = 64;
  let offset = 0, last: GameBoySession["serial"][number] | undefined;
  let session: GameBoySession | undefined;
  function show() {
    const next = current();
    if (session !== next) offset = 0;
    else if (last === next.serial[0]) return;
    session = next;
    last = next.serial[0];
    const { serial, peer } = next;
    const end = Math.min(offset + size, serial.length);
    count.textContent = !peer ? "Link two cartridges first" : !serial.length ? "Waiting for a clock"
      : `${offset + 1}–${end} of ${serial.length} · newest first`;
    newer.disabled = offset === 0;
    older.disabled = end === serial.length;
    rows.replaceChildren();
    for (const { clock, driver, first, second, bits } of serial.slice(offset, end)) {
      const row = rows.insertRow();
      const data = (n: number) => bits === 8 ? "$" + hex(n, 2) : n.toString(2).padStart(bits, "0");
      for (const text of [clock.toLocaleString(), `P${driver}`, data(first), data(second), `${bits}/8`]) {
        row.insertCell().textContent = text;
      }
    }
  }
  newer.onclick = () => { offset -= size; last = undefined; show(); };
  older.onclick = () => { offset += size; last = undefined; show(); };
  return show;
}
