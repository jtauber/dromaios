import type { Kempston } from "../../src/components/devices/generated/kempston.js";
import { standardStick, type JoystickGamepad } from "./standard-gamepad.js";

const controls = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "]);

/** Live controls belong to the focused screen. A restored interface starts centred. */
export function createSpectrumJoystick(current: () => Kempston) {
  const keys = new Set<string>();
  const centre = { x: 0, y: 0, pressed: false };
  let position = centre, padId: string | undefined, armed = false;
  function drive() {
    const x = keys.has("ArrowLeft") || keys.has("ArrowRight")
      ? Number(keys.has("ArrowRight")) - Number(keys.has("ArrowLeft")) : position.x;
    const y = keys.has("ArrowUp") || keys.has("ArrowDown")
      ? Number(keys.has("ArrowDown")) - Number(keys.has("ArrowUp")) : position.y;
    current().move(x < 0, x > 0, y < 0, y > 0, position.pressed || keys.has(" "));
  }
  function clear() {
    keys.clear();
    position = centre;
    armed = false;
    padId = undefined;
    drive();
  }
  function accepts(key: string) {
    return current().attached() && controls.has(key);
  }
  return {
    clear,
    accepts,
    key(key: string, down: boolean) {
      if (!accepts(key)) return false;
      if (down) keys.add(key);
      else keys.delete(key);
      drive();
      return true;
    },
    poll(pads: readonly (JoystickGamepad | null)[]) {
      const pad = pads.find(p => p?.connected && p.mapping === "standard");
      const id = pad && `${pad.index}:${pad.id}`;
      if (id !== padId) {
        padId = id ?? undefined;
        armed = false;
        position = centre;
        drive();
      }
      if (!pad) return;
      const sample = standardStick(pad, 0.4);
      if (!armed) {
        // A button held across a pause or reconnection must first be released.
        armed = !sample.x && !sample.y && !sample.pressed && [12, 13, 14, 15].every(i => !pad.buttons[i]?.pressed);
        return;
      }
      position = sample;
      drive();
    },
  };
}
