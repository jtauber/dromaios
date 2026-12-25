import type { Apple2GamePort } from "../../src/components/devices/generated/apple2-game-port.js";
import { apple2GameControls } from "./apple2-game-port.js";

export function createApple2GamePortView(root: HTMLElement, screen: HTMLElement, port: () => Apple2GamePort,
  watchRead: (address: number) => void) {
  const panel = root.querySelector<HTMLElement>('[data-workspace-panel="game"]');
  if (!panel) return;
  const source = panel.querySelector<HTMLSelectElement>("[data-game-source]")!;
  const centre = panel.querySelector<HTMLButtonElement>("[data-game-centre]")!;
  const help = panel.querySelector<HTMLElement>("[data-game-help]")!;
  const controls = apple2GameControls(port);
  let current = port(), running = false;
  const paddles = [...panel.querySelectorAll<HTMLElement>("[data-game-paddle]")].map((row, i) => {
    const knob = row.querySelector("input")!, value = row.querySelector("output")!;
    const bit = row.querySelector<HTMLElement>("[data-game-bit]")!;
    const left = row.querySelector<HTMLElement>("[data-game-left]")!;
    knob.oninput = () => {
      const axes = [...port().snapshot().position];
      axes[i] = knob.valueAsNumber;
      port().setPaddles(axes[0]!, axes[1]!, axes[2]!, axes[3]!);
      paint();
    };
    return { knob, value, bit, left };
  });
  const buttons = [...panel.querySelectorAll<HTMLButtonElement>("[data-game-button]")];
  buttons.forEach((button, i) => {
    button.onclick = () => {
      const { pb0, pb1, pb2 } = port().snapshot();
      port().setButtons(i === 0 ? !pb0 : pb0, i === 1 ? !pb1 : pb1, i === 2 ? !pb2 : pb2);
      paint();
    };
  });
  for (const button of panel.querySelectorAll<HTMLButtonElement>("[data-game-watch]")) {
    button.onclick = () => watchRead(parseInt(button.dataset.gameWatch!, 16));
  }
  function paint() {
    if (panel!.hidden) return;
    const state = port().snapshot(), manual = controls.source === "manual";
    centre.disabled = !manual;
    help.textContent = manual ? "Drag a paddle or toggle a button. Manual settings stay in place when paused."
      : controls.source === "keyboard" ? "While running, focus the screen. Arrows move X and Y. Z, X and C press PB0–PB2."
      : !running ? "Run to use the first standard gamepad."
      : !controls.connected ? "Connect a standard gamepad and press a button."
      : !controls.armed ? "Centre the stick and release the buttons to start."
      : "Left stick or D-pad moves X and Y. Face buttons 0–2 press PB0–PB2.";
    paddles.forEach(({ knob, value, bit, left }, i) => {
      const position = state.position[i]!, remaining = state.left[i]!;
      knob.disabled = !manual && i < 2;
      if (knob.valueAsNumber !== position) knob.valueAsNumber = position;
      value.value = String(position);
      bit.textContent = remaining ? "1" : "0";
      bit.classList.toggle("high", remaining > 0);
      left.textContent = remaining.toLocaleString("en-US");
    });
    buttons.forEach((button, i) => {
      button.disabled = !manual;
      button.setAttribute("aria-pressed", String([state.pb0, state.pb1, state.pb2][i]));
    });
  }
  centre.onclick = () => {
    const { position } = port().snapshot();
    port().setPaddles(128, 128, position[2]!, position[3]!);
    paint();
  };
  source.onchange = () => {
    controls.select(source.value === "keyboard" || source.value === "gamepad" ? source.value : "manual");
    paint();
    if (controls.source === "keyboard") screen.focus();
  };
  screen.addEventListener("keyup", event => {
    if (controls.key(event.code, false)) { event.preventDefault(); paint(); }
  });
  screen.addEventListener("blur", () => { if (controls.source === "keyboard") controls.release(); });
  window.addEventListener("blur", controls.release);
  return {
    keyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || !running) return false;
      return controls.key(event.code, true);
    },
    refresh(active: boolean) {
      if (current !== port()) {
        current = port(); controls.reset(); source.value = "manual";
      }
      running = active;
      if (controls.source === "gamepad" && active && document.hasFocus()) {
        try { controls.poll(navigator.getGamepads()); }
        catch { controls.release(); }
      } else if (!active) controls.release();
      paint();
    },
  };
}
