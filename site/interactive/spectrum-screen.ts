import { inspectSpectrumPixel, renderSpectrumScreen } from "../../src/machines/z80/spectrum/display.js";
import type { SpectrumKey } from "../../src/machines/z80/spectrum/keyboard.js";
import { keywords, spectrumRows, spectrumScreenKey, symbols, type SpectrumChord } from "./spectrum-input.js";
import type { createSpectrumSession } from "./spectrum-session.js";
import { createSpectrumJoystick } from "./spectrum-joystick.js";
import { hex } from "./hex.js";
import { rasterPixelAt } from "./raster-pixel.js";
import { spectrumColour, type SpectrumTarget } from "./spectrum-debugger.js";

const colours = Array.from({ length: 16 }, (_, index) => {
  const high = index & 8 ? 255 : 205;
  return [index & 2 ? high : 0, index & 4 ? high : 0, index & 1 ? high : 0] as const;
});

// The Elite viewer samples vertical strips of the displayed image. These
// columns correspond to the LensKey prism positions at the 48K default size
// (centre x=127, half-width 60). The spaces between characters stay dark.
// https://simonowen.com/spectrum/lenskey/
const lensColumns = [null, 102, 93, 81, 133, 110, 116, null, null, 153, 121, 140, 146, 173, 162, null];

export function createSpectrumDisplay(canvas: HTMLCanvasElement, lens: HTMLDetailsElement) {
  const context = canvas.getContext("2d", { alpha: false })!;
  const image = context.createImageData(canvas.width, canvas.height);
  const viewer = lens.querySelector("canvas")!.getContext("2d", { alpha: false })!;
  const left = (canvas.width - 256) / 2, top = (canvas.height - 192) / 2;
  function showLens() {
    if (!lens.open || lens.hidden) return;
    lensColumns.forEach((column, i) => {
      if (column !== null) viewer.drawImage(canvas, left + column, top + 57, 1, 16, i, 0, 1, 16);
    });
  }
  lens.ontoggle = showLens;
  return (session: ReturnType<typeof createSpectrumSession>) => {
    const pixels = session.border.frame(renderSpectrumScreen(session));
    for (let i = 0; i < pixels.length; i++) {
      const [red, green, blue] = colours[pixels[i]!]!;
      image.data[i * 4] = red;
      image.data[i * 4 + 1] = green;
      image.data[i * 4 + 2] = blue;
      image.data[i * 4 + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    showLens();
  };
}

export function createSpectrumPixelView(root: HTMLElement, screen: HTMLCanvasElement,
  run: (target: SpectrumTarget) => void, browse: (address: number) => void,
  writes: { at(address: number): { enabled: boolean } | undefined; toggle(address: number): void }) {
  const at = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>(`[data-${key}]`)!;
  const button = (key: string) => at<HTMLButtonElement>(key);
  const toggle = button("screen-inspect"), until = button("pixel-until"), marker = at("pixel-marker");
  const left = (screen.width - 256) / 2, top = (screen.height - 192) / 2;
  let enabled = false, paused: ReturnType<typeof createSpectrumSession> | undefined, runnable = false;
  let x = 4, y = 1;
  function field(key: string, address: number, value: number, detail: string) {
    const link = button("pixel-" + key), watch = button("watch-" + key);
    link.textContent = `$${hex(address, 4)}`;
    link.title = "Show in Memory"; link.onclick = () => browse(address);
    const ram = paused!.machine.ram.read(address - 0x4000);
    at(key + "-value").textContent = `= $${hex(value, 2)} · ${detail}`
      + (ram === value ? "" : ` · RAM now $${hex(ram, 2)}`);
    watch.setAttribute("aria-pressed", String(!!writes.at(address)?.enabled));
    watch.onclick = () => writes.toggle(address);
  }
  function draw() {
    toggle.disabled = !paused; toggle.setAttribute("aria-pressed", String(enabled));
    marker.hidden = at("pixel-tools").hidden = !enabled || !paused;
    screen.classList.toggle("is-inspecting", !marker.hidden);
    if (!enabled || !paused) return;
    until.disabled = !runnable;
    marker.style.left = `${100 * (left + x + .5) / screen.width}%`;
    marker.style.top = `${100 * (top + y + .5) / screen.height}%`;
    const dot = inspectSpectrumPixel(paused, x, y);
    at("pixel-readout").textContent = `(${x},${y}) · ${spectrumColour(dot.colour)} · frame ${dot.frame} · T ${dot.phase}`;
    field("bitmap", dot.bitmap, dot.byte, `bit ${dot.bit} = ${dot.byte >> dot.bit & 1}`);
    field("attribute", dot.attribute, dot.colours, `ink ${spectrumColour(dot.colours & 7)} · paper ${spectrumColour(dot.colours >> 3 & 7)}`
      + (dot.colours & 64 ? " · BRIGHT" : "") + (dot.colours & 128 ? " · FLASH" : ""));
  }
  toggle.onclick = () => { enabled = !enabled; draw(); screen.focus({ preventScroll: true }); };
  until.onclick = () => run({ kind: "pixel", x, y });
  screen.addEventListener("pointerdown", event => {
    if (!enabled || !paused || !event.isPrimary || event.button !== 0) return;
    const dot = rasterPixelAt(screen.getBoundingClientRect(), event.clientX, event.clientY, screen.width, screen.height);
    if (!dot || dot.x < left || dot.y < top || dot.x >= left + 256 || dot.y >= top + 192) return;
    x = dot.x - left; y = dot.y - top; draw();
  });
  screen.addEventListener("keydown", event => {
    if (!enabled || !paused) return;
    switch (event.key) {
      case "ArrowLeft": x = Math.max(0, x - 1); break;
      case "ArrowRight": x = Math.min(255, x + 1); break;
      case "ArrowUp": y = Math.max(0, y - 1); break;
      case "ArrowDown": y = Math.min(191, y + 1); break;
      case "Escape": enabled = false; break;
      default: return;
    }
    event.preventDefault(); draw();
  }, true);
  return (session: typeof paused, ready: boolean) => { paused = session; runnable = ready; draw(); };
}

/** Timed taps can be queued while paused. Live holds belong to the running display. */
export function createSpectrumKeyboard(root: HTMLElement, screen: HTMLCanvasElement,
  current: () => ReturnType<typeof createSpectrumSession>, changed: () => void) {
  const keyboard = root.querySelector<HTMLElement>("[data-keyboard]")!;
  const message = root.querySelector<HTMLElement>("[data-key-message]")!;
  const tap = root.querySelector<HTMLButtonElement>("[data-key-tap]")!;
  const hold = root.querySelector<HTMLButtonElement>("[data-key-hold]")!;
  const kempston = root.querySelector<HTMLButtonElement>("[data-kempston]")!;
  const joystick = createSpectrumJoystick(() => current().machine.joystick);
  const joystickStatus = root.querySelector<HTMLElement>("[data-joystick-status]")!;
  const buttons = new Map<SpectrumKey, HTMLButtonElement>();
  let shift: SpectrumKey | undefined, enabled = false, live = false, running = false;

  function select(key?: SpectrumKey) {
    shift = key;
    for (const name of ["Caps Shift", "Symbol Shift"] as const) {
      buttons.get(name)!.setAttribute("aria-pressed", String(shift === name));
    }
    message.textContent = shift ? `${shift} selected for the next key.` : "";
  }
  function type(chord: SpectrumChord) {
    const keys = shift && chord.length === 1 ? [shift, chord[0]!] : chord;
    select();
    try { current().keyboard.send([keys]); changed(); }
    catch (error) { message.textContent = (error as Error).message; }
  }
  function release() { current().holds.clear(); joystick.clear(); }
  function clear() { select(); release(); }
  kempston.onclick = () => {
    clear();
    const device = current().machine.joystick;
    if (device.attached()) device.disconnect();
    else device.connect();
    changed();
    screen.focus({ preventScroll: true });
  };
  function mode(value: boolean) {
    clear();
    live = value;
    tap.setAttribute("aria-pressed", String(!live));
    hold.setAttribute("aria-pressed", String(live));
    keyboard.classList.toggle("is-hold", live);
    root.querySelector<HTMLElement>("[data-tap-hint]")!.hidden = live;
    root.querySelector<HTMLElement>("[data-hold-hint]")!.hidden = !live;
    screen.focus({ preventScroll: true });
  }
  tap.onclick = () => mode(false);
  hold.onclick = () => mode(true);
  for (const keys of spectrumRows) {
    const row = document.createElement("div"); row.className = "spectrum-key-row";
    for (const key of keys) {
      const button = document.createElement("button");
      button.type = "button"; button.dataset.key = key; button.disabled = true;
      button.setAttribute("aria-label", key); button.append(key);
      if (key.length > 1) button.className = "spectrum-wide";
      const keyword = keywords[key], symbol = symbols[key];
      if (keyword) {
        const label = document.createElement("small"); label.textContent = keyword; button.append(label);
      }
      if (symbol) {
        button.title = [keyword, `Symbol Shift + ${key} gives ${symbol}`].filter(Boolean).join(" · ");
        if (symbol.length === 1) {
          const label = document.createElement("span"); label.textContent = symbol; button.append(label);
        }
      }
      button.onpointerdown = event => {
        if (!live || !running || !enabled || event.button !== 0) return;
        event.preventDefault();
        screen.focus({ preventScroll: true });
        button.setPointerCapture(event.pointerId);
        current().holds.down(event.pointerId, [key]);
      };
      button.onlostpointercapture = event => current().holds.up(event.pointerId);
      button.onclick = event => {
        if (live && event.detail) return;
        if (shift === key) select();
        else if (!shift && (key === "Caps Shift" || key === "Symbol Shift")) select(key);
        else type([key]);
        if (event.detail) screen.focus({ preventScroll: true });
      };
      row.append(button); buttons.set(key, button);
    }
    keyboard.append(row);
  }
  select();
  screen.addEventListener("keydown", event => {
    if (!enabled || event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (joystick.accepts(event.key)) {
      event.preventDefault();
      if (running && !event.repeat) joystick.key(event.key, true);
      return;
    }
    const chord = live && event.code === "ShiftRight" ? ["Symbol Shift"] as const : spectrumScreenKey(event);
    if (!chord) return;
    event.preventDefault();
    if (event.repeat) return;
    if (!live) type(chord);
    else if (running) current().holds.down(event.code, chord);
  });
  screen.addEventListener("keyup", event => {
    joystick.key(event.key, false);
    current().holds.up(event.code);
  });
  screen.addEventListener("blur", release);
  return {
    clear,
    refresh(available: boolean, isRunning: boolean) {
      running = isRunning;
      const { keyboard, holds } = current();
      if (!running || !available) release();
      const device = current().machine.joystick;
      const attached = device.attached();
      kempston.setAttribute("aria-pressed", String(attached));
      kempston.disabled = !available;
      joystickStatus.hidden = !attached;
      if (attached) {
        let blocked = false;
        if (running && document.activeElement === screen && document.hasFocus()) {
          let pads: (Gamepad | null)[] = [];
          try { pads = navigator.getGamepads?.() ?? []; }
          catch { blocked = true; }
          joystick.poll(pads);
        }
        joystickStatus.textContent = `IN 31 = ${device.read(0)} · Arrows and Space`
          + (blocked ? " · Gamepad access blocked" : " or gamepad");
      }
      if (enabled !== available) {
        enabled = available;
        for (const button of buttons.values()) button.disabled = !available;
      }
      for (const [key, button] of buttons) button.classList.toggle("is-held", keyboard.held.includes(key) || holds.keys.includes(key));
    },
  };
}
