import type { Apple2GamePort } from "../../src/components/devices/generated/apple2-game-port.js";
import { standardStick, type JoystickGamepad } from "./standard-gamepad.js";

type Source = "manual" | "keyboard" | "gamepad";
const keys = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "KeyZ", "KeyX", "KeyC"]);

/** Only the first two paddle inputs belong to the stick. Leave the other knobs alone. */
export function apple2GameControls(port: () => Apple2GamePort) {
  let source: Source = "manual", pad: JoystickGamepad | undefined, armed = false;
  const held = new Set<string>();
  function drive(x: number, y: number, first: boolean, second: boolean, third: boolean) {
    const device = port(), { position, pb0, pb1, pb2 } = device.snapshot();
    if (x !== position[0] || y !== position[1]) device.setPaddles(x, y, position[2]!, position[3]!);
    if (first !== pb0 || second !== pb1 || third !== pb2) device.setButtons(first, second, third);
  }
  function release() {
    if (held.size || armed) drive(128, 128, false, false, false);
    held.clear(); armed = false; pad = undefined;
  }
  function axis(negative: string, positive: string) {
    return held.has(negative) === held.has(positive) ? 128 : held.has(negative) ? 0 : 255;
  }
  return {
    get source() { return source; },
    get connected() { return !!pad; },
    get armed() { return armed; },
    select(next: Source) {
      release();
      source = next;
      if (next !== "manual") drive(128, 128, false, false, false);
    },
    release,
    // Preserve restored levels and timer tails. A host key may no longer be held.
    reset() { held.clear(); armed = false; pad = undefined; source = "manual"; },
    key(code: string, down: boolean) {
      if (source !== "keyboard" || !keys.has(code)) return false;
      if (down) held.add(code); else held.delete(code);
      drive(axis("ArrowLeft", "ArrowRight"), axis("ArrowUp", "ArrowDown"),
        held.has("KeyZ"), held.has("KeyX"), held.has("KeyC"));
      return true;
    },
    poll(pads: readonly (JoystickGamepad | null)[]) {
      if (source !== "gamepad") return;
      const next = pads.find(pad => pad?.connected && pad.mapping === "standard");
      if (next?.index !== pad?.index || next?.id !== pad?.id) release();
      if (!next) return;
      pad = next;
      const { x, y, pressed } = standardStick(pad, 0.15);
      const second = !!pad.buttons[1]?.pressed, third = !!pad.buttons[2]?.pressed;
      if (!armed) armed = !x && !y && !pressed && !second && !third;
      if (armed) drive(Math.round(127.5 * (x + 1)), Math.round(127.5 * (y + 1)), pressed, second, third);
    },
  };
}
