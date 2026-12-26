import { mode7Active, renderMode7 } from "../../src/machines/6502/bbc-micro/display.js";
import { bbcChord, bbcText, type BbcSession } from "./bbc-session.js";

export function createBbcScreen(root: HTMLElement, current: () => BbcSession, changed: () => void) {
  const screen = root.querySelector<HTMLCanvasElement>("[data-screen]")!;
  const status = root.querySelector<HTMLElement>("[data-screen-status]")!;
  const message = root.querySelector<HTMLElement>("[data-input-error]")!;
  const context = screen.getContext("2d", { alpha: false })!;
  let image = context.createImageData(screen.width, screen.height);
  let enabled = false, live = false;

  function release() { current().keyboard.holds.clear(); }
  screen.onblur = release;
  screen.onkeyup = event => current().keyboard.holds.up(event.code);
  screen.onkeydown = event => {
    if (!enabled || event.metaKey || event.altKey || event.ctrlKey || event.key === "Tab") return;
    const { machine, keyboard } = current();
    const held = live && !(machine.video.snapshot().ula & 2);
    if (!held && event.key === "Shift") return;
    event.preventDefault();
    if (event.repeat && (held || keyboard.pending >= 2)) return;
    try {
      const chord = event.key === "Shift" ? ["SHIFT" as const] : bbcChord(event.key);
      if (held) keyboard.holds.down(event.code, chord);
      else keyboard.send([chord]);
      message.textContent = "";
    } catch (error) { message.textContent = (error as Error).message; }
    changed();
  };
  screen.onpaste = event => {
    if (!enabled) return;
    event.preventDefault();
    try { current().keyboard.send(bbcText(event.clipboardData?.getData("text/plain") ?? "")); message.textContent = ""; }
    catch (error) { message.textContent = (error as Error).message; }
    changed();
  };

  function paint({ width, height, pixels }: { width: number; height: number; pixels: Uint8Array }) {
    if (width !== image.width || height !== image.height) {
      screen.width = width;
      screen.height = height;
      image = context.createImageData(width, height);
    }
    for (let i = 0, p = 0; i < pixels.length; i++) {
      const value = pixels[i]!;
      image.data[p++] = value & 1 ? 255 : 0;
      image.data[p++] = value & 2 ? 255 : 0;
      image.data[p++] = value & 4 ? 255 : 0;
      image.data[p++] = 255;
    }
    context.putImageData(image, 0, 0);
  }

  return {
    focus: () => screen.focus({ preventScroll: true }),
    release,
    enable(active: boolean, running: boolean) {
      enabled = active;
      live = active && running;
      if (!live) release();
    },
    draw(font: Uint8Array | undefined, running: boolean) {
      const { bbc, machine, keyboard } = current();
      const video = machine.video.snapshot();
      const bitmap = !(video.ula & 2) && bbc.ticks > 0;
      screen.toggleAttribute("data-bitmap", bitmap);
      const text = font && mode7Active(video) ? renderMode7(machine, font) : undefined;
      const frame = bitmap ? bbc.bitmap.frame() : text;
      if (!frame) {
        context.clearRect(0, 0, screen.width, screen.height);
        screen.textContent = "";
        status.textContent = !bbc.ticks ? "32 KiB RAM · 2 MHz" : "Waiting for video";
        return;
      }
      paint(frame);
      const transcript = text?.text.map(line => line.trimEnd()).join("\n").trimEnd() ?? "";
      if (screen.textContent !== transcript) screen.textContent = transcript;
      if (bitmap) {
        const keys = [...keyboard.held, ...keyboard.holds.keys];
        const hint = keys.length ? "Held " + keys.join(" + ") : running ? "Click to steer · F10 = f0" : "Run to use the keyboard";
        status.textContent = `${frame.width} × ${frame.height} dots · ${hint}`;
      } else {
        const hint = keyboard.pending ? `${keyboard.pending} queued${running ? "" : " · Run to type"}`
          : running ? "Click here to type or paste" : "Run to type or paste";
        status.textContent = `MODE 7 · ${hint}`;
      }
    },
  };
}
