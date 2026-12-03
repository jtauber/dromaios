import type { MacBoardVia } from "../../src/machines/68000/mac-128k/via.js";

// U.S. M0110 switch bytes in physical row order. Both Shift keys share a switch code.
const keys: Readonly<Record<string, number>> = {
  Backquote: 0x65, Digit1: 0x25, Digit2: 0x27, Digit3: 0x29, Digit4: 0x2b, Digit5: 0x2f, Digit6: 0x2d,
  Digit7: 0x35, Digit8: 0x39, Digit9: 0x33, Digit0: 0x3b, Minus: 0x37, Equal: 0x31, Backspace: 0x67,
  Tab: 0x61, KeyQ: 0x19, KeyW: 0x1b, KeyE: 0x1d, KeyR: 0x1f, KeyT: 0x23, KeyY: 0x21, KeyU: 0x41,
  KeyI: 0x45, KeyO: 0x3f, KeyP: 0x47, BracketLeft: 0x43, BracketRight: 0x3d, Backslash: 0x55,
  CapsLock: 0x73, KeyA: 0x01, KeyS: 0x03, KeyD: 0x05, KeyF: 0x07, KeyG: 0x0b, KeyH: 0x09,
  KeyJ: 0x4d, KeyK: 0x51, KeyL: 0x4b, Semicolon: 0x53, Quote: 0x4f, Enter: 0x49,
  ShiftLeft: 0x71, KeyZ: 0x0d, KeyX: 0x0f, KeyC: 0x11, KeyV: 0x13, KeyB: 0x17, KeyN: 0x5b,
  KeyM: 0x5d, Comma: 0x57, Period: 0x5f, Slash: 0x59, ShiftRight: 0x71,
  AltLeft: 0x75, MetaLeft: 0x6f, Space: 0x63, NumpadEnter: 0x69, MetaRight: 0x6f, AltRight: 0x75,
};

export const commandKey = keys.MetaLeft!;

/** Host key ownership lasts until release or focus loss. The guest switches live in the checkpoint. */
export function bindMacKeyboard(canvas: HTMLCanvasElement, via: () => MacBoardVia | undefined, showKeys: () => void) {
  const physical = new Map<string, number>();
  function release(code: string, key: number): void {
    physical.delete(code);
    if (![...physical.values()].includes(key)) via()?.setKey(key, false);
  }
  canvas.onkeydown = event => {
    const key = keys[event.code], keyboard = via();
    if (key === undefined || !keyboard) return;
    event.preventDefault();
    if (event.repeat) return;
    if (event.code === "CapsLock") keyboard.setKey(key, event.getModifierState("CapsLock"));
    else {
      physical.set(event.code, key);
      keyboard.setKey(key, true);
    }
    showKeys();
  };
  canvas.onkeyup = event => {
    const key = keys[event.code];
    if (key === undefined || !via()) return;
    event.preventDefault();
    if (event.code === "CapsLock") via()!.setKey(key, event.getModifierState("CapsLock"));
    else release(event.code, key);
    // macOS may omit letter keyups while Command is down.
    if (key === commandKey && !event.metaKey) {
      for (const [code, held] of physical) if (held < commandKey) release(code, held);
    }
    showKeys();
  };
  function releasePhysical(): void {
    for (const [code, key] of physical) release(code, key);
    showKeys();
  }
  canvas.addEventListener("blur", releasePhysical);
  window.addEventListener("blur", releasePhysical);
  document.addEventListener("visibilitychange", () => { if (document.hidden) releasePhysical(); });
  return () => physical.clear();
}
