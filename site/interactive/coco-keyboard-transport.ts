import { CocoKeyboard, type CocoKey } from "../../src/machines/6809/coco/keyboard.js";
import type { CocoPias } from "../../src/machines/6809/coco/pias.js";
import { createKeyboardTransport, type KeyboardTransportState } from "./keyboard-transport.js";

/** A host typing convention: hold and release each chord for at least 50 ms of machine time. */
export function cocoKeyboardPhaseClocks(hertz: number): number {
  if (!Number.isFinite(hertz) || hertz <= 0 || hertz > Number.MAX_SAFE_INTEGER) {
    throw new RangeError("Keyboard delivery requires a positive board clock frequency.");
  }
  return Math.ceil(hertz / 20);
}

export type CocoKeyboardTransportState = KeyboardTransportState<CocoKey>;

export function createCocoKeyboardTransport(pias: CocoPias, hertz: number, state?: CocoKeyboardTransportState) {
  return createKeyboardTransport<CocoKey>(cocoKeyboardPhaseClocks(hertz), {
    current: pias.snapshot().keyboard.rows,
    rows(keys) {
      const expected = new CocoKeyboard();
      for (const key of keys) expected.setKey(key, true);
      return expected.snapshot().rows;
    },
    apply(keys) {
      if (!keys.length) pias.releaseKeys();
      for (const key of keys) pias.setKey(key, true);
    },
  }, state);
}
