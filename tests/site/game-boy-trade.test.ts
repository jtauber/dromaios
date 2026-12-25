import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { GameBoyButton } from "../../src/machines/sm83/runtime.js";
import { gameBoyBatteries } from "../../site/interactive/game-boy-cartridge.js";
import { createGameBoySession, gameBoyCheckpoints } from "../../site/interactive/game-boy-session.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { sha256, verifyCartridge } from "../machines/sm83/cartridge.js";

const game = process.env.GAME_BOY_POKEMON_RED;
const directory = process.env.GAME_BOY_TRADE;

test("Pokémon Red exchanges both parties, restores mid-name and persists both trades through cold boots", {
  skip: !game || !directory,
}, async () => {
  const image = await verifyCartridge(readFileSync(game!));
  const guide = { digest: "", prepare: [], move: { button: "Left", start: 0, end: 1 }, stops: [] } as const;
  const fresh = () => createGameBoySession(image, guide, undefined, image);
  let session = fresh();
  const boards = () => [session.machine, session.peer!];
  const parties = () => boards().map(m => m.snapshot().work.slice(0x1163, 0x12f7));
  const batteries = () => boards().map(m => m.cartridge.batteryBytes());
  const trainers = ["red", "ash"];
  for (const [i, board] of boards().entries()) {
    board.cartridge.loadBattery(readFileSync(join(directory!, `trade-${trainers[i]}.sav`)));
  }

  // Drive the joypads directly so the machine check is independent of the site's button scheduler.
  function until(frame: number) {
    while (session.frame < frame && session.machine.clock.ticks < 410_000_000) session.step();
    assert.equal(session.frame, frame);
  }
  function press(frame: number, duration: number, first: GameBoyButton | null, second = first) {
    until(frame);
    if (first) session.hold("red", first);
    if (second) session.hold("ash", second, 2);
    until(frame + duration);
    session.release();
  }
  function continueBoth() {
    for (const frame of [80, 168, 256, 324, 382, 440, 498]) press(frame, 8, "Start");
    for (const frame of [556, 714, 842]) press(frame, 8, "A");
    until(1050);
    for (const { work } of boards()) {
      assert.deepEqual([work.read(0x135e), work.read(0x1362), work.read(0x1361)], [0x29, 11, 3]);
    }
  }

  continueBoth();
  const original = parties();
  assert.deepEqual(original.map(p => [p[8], p[41], p[20], p[21]]), [[0xb0, 6, 0x94, 0x34], [0xb1, 5, 0x56, 0x78]]);
  const swapped = original.slice().reverse();
  press(1050, 5, "Up");
  press(1075, 7, "A", null);
  press(1100, 7, null, "A");
  for (let i = 0; i < 14; i++) press(1237 + i * 36, 6, "A");
  press(1741, 9, "Right", "Left");
  press(1790, 7, "A");
  until(1991);
  assert.deepEqual(boards().map(m => [m.clock.ticks, m.chip.serialBits()]), [[142_134_168, 4], [142_134_168, 4]]);
  const wire = session.serial;
  assert.equal(wire.length, 448);
  assert.deepEqual(wire.at(-1), { clock: 80_911_412, driver: 1, bits: 8, first: 1, second: 2 });
  assert.equal(wire.find(row => row.clock === 140_292_660)?.second, 0xb1);
  assert.equal(wire.find(row => row.clock === 140_298_036)?.first, 0xb0);
  assert.deepEqual(wire[0], { clock: 142_133_812, driver: 1, bits: 4, first: 9, second: 5 });

  const storage = memoryStorage(), saves = () => gameBoyCheckpoints(() => storage);
  await saves().save("CHARMANDE…", session.snapshot());
  function completeOffer() {
    while (session.serial[0]!.bits < 8 && session.frame === 1991) session.step();
    assert.deepEqual(session.serial[0], { clock: 142_135_860, driver: 1, bits: 8, first: 0x91, second: 0x50 });
    press(2177, 7, "A");
    press(2254, 6, "Right");
    for (const frame of [2275, 2422, 2549]) press(frame, 7, "A");
    until(2636);
    return session.snapshot();
  }
  const offer = completeOffer();
  session = createGameBoySession(image, guide, await saves().restore("CHARMANDE…"), image);
  assert.deepEqual(completeOffer(), offer);
  assert.deepEqual(parties(), original);
  press(2636, 7, "A");
  until(4043);
  assert.deepEqual(parties(), swapped);
  assert.deepEqual(batteries().map(b => [...b.slice(0x2f2c, 0x30c0)]), original);
  until(5753);
  const exports = batteries();
  assert.deepEqual(exports.map(b => [...b.slice(0x2f2c, 0x30c0)]), swapped);
  assert.deepEqual(exports.map(sha256), [
    "272812978a91ebc25fd866fdf43ea69dd02f1bd6cc653b9f304c94ef5ec32a0a",
    "49758e11cc53d4448226bdfc9be6f1ea1007591c5e34c75d34e9e4d884bdb0f9",
  ]);

  // Only the two raw exports enter this clean storage. No checkpoint follows them.
  const clean = memoryStorage();
  session = fresh();
  for (const [i, m] of boards().entries()) {
    m.cartridge.loadBattery(exports[i]!);
    gameBoyBatteries(() => clean, undefined, i === 0 ? 1 : 2)(m.cartridge, "import")!.useSave();
  }
  session = fresh();
  for (const [i, m] of boards().entries()) {
    gameBoyBatteries(() => clean, undefined, i === 0 ? 1 : 2)(m.cartridge);
    assert.equal(m.work.read(0x1163), 0);
  }
  continueBoth();
  assert.deepEqual(parties(), swapped);
});
