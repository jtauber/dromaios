import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderGameBoyScreen } from "../../src/machines/sm83/display.js";
import type { GameBoyButton } from "../../src/machines/sm83/runtime.js";
import { gameBoyBatteries, readGameBoySave } from "../../site/interactive/game-boy-cartridge.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { sha256, verifyCartridge } from "../machines/sm83/cartridge.js";
import { gameBoyInput, startGameBoy } from "./game-boy-replay.js";

const game = process.env.GAME_BOY_WORDYL;

test("GB-Wordyl records a two-guess win and redraws the same statistics after a cold boot", {
  skip: !game,
}, async () => {
  const image = await verifyCartridge(readFileSync(game!));
  assert.equal(image.sha256, "64cfb1a95a1e1b3a42914b8139d5ce52edaf9e9cb75dd06b24089d3010027448");
  assert.deepEqual([image.controller, image.type, image.saveBytes], ["MBC5", 0x1b, 8192]);
  let session = startGameBoy(image);
  const { advance, press } = gameBoyInput(() => session);
  const tap = (button: GameBoyButton) => press(button, 4, 5);
  const text = (address: number, length: number) => Array.from({ length }, (_, i) =>
    String.fromCharCode(session.machine.memory.read(address + i))).join("");
  const stats = () => renderGameBoyScreen(session.machine).slice(56 * 160); // Window at WY = 56.

  function start(first: boolean) {
    advance(488);
    press("Start", 4, 145);
    if (first) press("A", 4, 85); // Acknowledge the empty battery.
    press("A", 4, 85, 2); // Instructions and colour key.
  }
  function guess(word: string, moves: string[]) {
    const directions: Record<string, GameBoyButton> = { L: "Left", R: "Right", U: "Up", D: "Down" };
    for (const path of moves) {
      for (const direction of path) tap(directions[direction]!);
      tap("A");
    }
    assert.equal(text(0xc0fb, 5), word);
    advance(22);
    press("Start", 4, 155);
  }

  start(true);
  // The USB keyboard probe clocks in $FF before the game samples DIV.
  assert.equal(text(0xc101, 5), "THIEF");
  guess("PAINT", ["L", "RD", "ULLL", "UL", "DL"]);
  assert.equal(text(0xc0f5, 5), "PAINT");
  guess("THIEF", ["", "DR", "URR", "LLLLL", "DR"]);
  press("A", 4, 85); // Dismissing the win message commits the statistics.
  const window = stats();
  assert.equal(sha256(window), "dca9e12c4a243d8eef9035a076f839ed4da3acc15ec28345a2fae363090b65d9");
  const save = session.machine.cartridge.batteryBytes();
  // Signature, games, wins, losses, streak, minimum, maximum and total guesses.
  assert.deepEqual([...save.slice(0, 18)], [0x0f, 0xa5, 0x78, 0x1e, 1, 0, 1, 0, 0, 0, 1, 0, 2, 0, 2, 0, 2, 0]);

  const storage = memoryStorage(), connect = gameBoyBatteries(() => storage);
  const imported = startGameBoy(image).machine.cartridge;
  imported.loadBattery(await readGameBoySave(new Blob([save.slice()]), image));
  connect(imported, "import")!.useSave();
  session = startGameBoy(image);
  assert.equal(connect(session.machine.cartridge)!.status, "Loaded");
  assert.deepEqual(session.machine.cartridge.batteryBytes(), save);
  start(false);
  press("Select", 4, 5, 3);
  advance(65);
  press("Up", 4, 5, 4); // Wrap from Exit to Show Stats.
  press("A", 4, 65);
  assert.match(text(0xcf3d, 121), /Played +1\n Streak +1\n Wins +1\n Losses +0[\s\S]+Average +2/);
  assert.deepEqual(stats(), window);
});
