import { renderSpectrumScreen } from "../../src/machines/z80/spectrum/display.js";
import type { Spectrum } from "../../src/machines/z80/spectrum/runtime.js";
import type { SpectrumKey } from "../../src/machines/z80/spectrum/keyboard.js";
import { keywords, spectrumRows, spectrumScreenKey, symbols, type SpectrumChord } from "./spectrum-input.js";

const colours = Array.from({ length: 16 }, (_, index) => {
  const high = index & 8 ? 255 : 205;
  return [index & 2 ? high : 0, index & 4 ? high : 0, index & 1 ? high : 0] as const;
});

export function createSpectrumDisplay(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d", { alpha: false })!;
  const image = context.createImageData(256, 192);
  return (machine: Spectrum) => {
    const pixels = renderSpectrumScreen(machine);
    for (let i = 0; i < pixels.length; i++) {
      const [red, green, blue] = colours[pixels[i]!]!;
      image.data[i * 4] = red;
      image.data[i * 4 + 1] = green;
      image.data[i * 4 + 2] = blue;
      image.data[i * 4 + 3] = 255;
    }
    context.fillStyle = `rgb(${colours[machine.ula.border()]!.join(",")})`;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.putImageData(image, 32, 24);
  };
}

/** Select a shift key for one tap. The ULA receives the pair together. */
export function createSpectrumKeyboard(root: HTMLElement, screen: HTMLCanvasElement, send: (keys: SpectrumChord) => void) {
  const keyboard = root.querySelector<HTMLElement>("[data-keyboard]")!;
  const message = root.querySelector<HTMLElement>("[data-key-message]")!;
  const buttons = new Map<SpectrumKey, HTMLButtonElement>();
  let shift: SpectrumKey | undefined, enabled = false;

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
    try { send(keys); }
    catch (error) { message.textContent = (error as Error).message; }
  }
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
      button.onclick = event => {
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
    if (!enabled) return;
    const chord = spectrumScreenKey(event);
    if (!chord) return;
    event.preventDefault();
    if (!event.repeat) type(chord);
  });
  return {
    clear() { select(); },
    refresh(available: boolean, held: SpectrumChord) {
      if (enabled !== available) {
        enabled = available;
        for (const button of buttons.values()) button.disabled = !available;
      }
      for (const [key, button] of buttons) button.classList.toggle("is-held", held.includes(key));
    },
  };
}
