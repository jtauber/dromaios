import assert from "node:assert/strict";
import type { GameBoyImage } from "../../src/machines/sm83/cartridge.js";
import type { GameBoyButton } from "../../src/machines/sm83/runtime.js";
import { createGameBoySession, type GameBoySession } from "../../site/interactive/game-boy-session.js";

export function startGameBoy(image: GameBoyImage) {
  const guide = { digest: "", prepare: [], move: { button: "Left", start: 0, end: 1 }, stops: [] } as const;
  return createGameBoySession(image, guide);
}

export function gameBoyInput(current: () => GameBoySession) {
  // All durations count VBlanks. Only the joypad changes the course of the game.
  function advance(frames: number) {
    const session = current();
    const end = session.frame + frames;
    const deadline = session.machine.clock.ticks + 80_000 * frames + 4_000_000;
    while (session.frame < end) {
      if (session.machine.clock.ticks > deadline) assert.fail(`Missed VBlank at frame ${session.frame}`);
      session.step();
    }
  }
  function press(key: GameBoyButton, held: number, released: number, count = 1) {
    const session = current();
    for (let i = 0; i < count; i++) {
      session.hold("test", key);
      advance(held);
      session.release();
      advance(released);
    }
  }
  return { advance, press };
}
