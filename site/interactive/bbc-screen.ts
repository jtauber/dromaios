import { mode7Active, renderMode7 } from "../../src/machines/6502/bbc-micro/display.js";
import { bbcChord, bbcText, type BbcSession } from "./bbc-session.js";

export function createBbcScreen(root: HTMLElement, current: () => BbcSession, changed: () => void) {
  const screen = root.querySelector<HTMLCanvasElement>("[data-screen]")!;
  const bitmap = root.querySelector<HTMLElement>("[data-bitmap]")!;
  const status = root.querySelector<HTMLElement>("[data-screen-status]")!;
  const message = root.querySelector<HTMLElement>("[data-input-error]")!;
  const context = screen.getContext("2d", { alpha: false })!;
  const image = context.createImageData(screen.width, screen.height);
  let enabled = false;

  function queue(keys: () => ReturnType<typeof bbcText>) {
    try { current().keyboard.send(keys()); message.textContent = ""; }
    catch (error) { message.textContent = (error as Error).message; }
    changed();
  }
  screen.onkeydown = event => {
    if (!enabled || event.metaKey || event.altKey || event.ctrlKey || event.key === "Shift" || event.key === "Tab") return;
    event.preventDefault();
    if (!event.repeat || current().keyboard.pending < 2) queue(() => [bbcChord(event.key)]);
  };
  screen.onpaste = event => {
    if (!enabled) return;
    event.preventDefault();
    queue(() => bbcText(event.clipboardData?.getData("text/plain") ?? ""));
  };

  return {
    focus: () => screen.focus({ preventScroll: true }),
    enable(active: boolean) { enabled = active; },
    draw(font: Uint8Array | undefined, running: boolean) {
      const { bbc, machine, keyboard } = current();
      const video = machine.video.snapshot();
      bitmap.hidden = !font || bbc.ticks < 700_000 || !!(video.ula & 2);
      if (!font || !bbc.ticks || !mode7Active(video)) {
        context.clearRect(0, 0, screen.width, screen.height);
        screen.textContent = "";
        status.textContent = !bbc.ticks ? "32 KiB RAM · 2 MHz" : bitmap.hidden ? "Waiting for MODE 7" : "Bitmap mode";
        return;
      }
      const { pixels, text } = renderMode7(machine, font);
      for (let i = 0, p = 0; i < pixels.length; i++) {
        const value = pixels[i]!;
        image.data[p++] = value & 1 ? 255 : 0;
        image.data[p++] = value & 2 ? 255 : 0;
        image.data[p++] = value & 4 ? 255 : 0;
        image.data[p++] = 255;
      }
      context.putImageData(image, 0, 0);
      const transcript = text.map(line => line.trimEnd()).join("\n").trimEnd();
      if (screen.textContent !== transcript) screen.textContent = transcript;
      const hint = keyboard.pending ? `${keyboard.pending} queued${running ? "" : " · Run to type"}`
        : running ? "Click here to type or paste" : "Run to type or paste";
      status.textContent = `MODE 7 · ${hint}`;
    },
  };
}
