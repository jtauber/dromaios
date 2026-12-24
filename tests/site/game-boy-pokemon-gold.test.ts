import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gameBoyBatteries, readGameBoySave } from "../../site/interactive/game-boy-cartridge.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { verifyCartridge } from "../machines/sm83/cartridge.js";
import { gameBoyInput, startGameBoy } from "./game-boy-replay.js";

const game = process.env.GAME_BOY_POKEMON_GOLD;

test("Pokémon Gold carries Cyndaquil and the clock across midnight with the console off", {
  skip: !game,
}, async () => {
  const image = await verifyCartridge(readFileSync(game!));
  assert.equal(image.sha256, "fb0016d27b1e5374e1ec9fcad60e6628d8646103b5313ca683417f52b97e7e4e");
  assert.deepEqual([image.type, image.ramBytes, image.timer], [0x10, 32768, true]);
  let session = startGameBoy(image);
  const { advance, press } = gameBoyInput(() => session);
  const read = (address: number) => session.machine.memory.read(address);
  const party = () => Uint8Array.from({ length: 0x1ac }, (_, i) => read(0xda22 + i));
  const location = () => [read(0xda00), read(0xda01), read(0xda03), read(0xda02)];
  const time = () => [read(0xd1f2), read(0xff96), read(0xff98), read(0xff9a)];

  function title() {
    advance(90);
    press("Start", 8, 75, 4);
  }
  title();
  press("A", 8, 115); // New Game
  press("B", 8, 6, 25);
  press("Up", 6, 12); // 10 to 11 a.m.
  press("A", 6, 86);
  press("A", 8, 95);
  press("Down", 6, 12, 3); // 00 to 57 minutes
  press("A", 6, 98);
  press("A", 8, 90);
  press("B", 8, 5, 149);
  press("Down", 6, 16); // GOLD
  press("A", 8, 70);
  press("B", 8, 5, 77);
  assert.deepEqual(time(), [0, 11, 57, 53]);

  // Downstairs, set Sunday and decline daylight saving time.
  press("Right", 68, 20);
  press("Up", 60, 120);
  press("Down", 70, 90);
  press("B", 8, 5, 101);
  press("A", 8, 150, 2);
  press("B", 8, 180);
  press("A", 8, 165);
  press("A", 8, 6, 95);

  // Leave the house, walk to Elm's lab and take the leftmost Poké Ball.
  press("Down", 75, 26);
  press("Left", 52, 22);
  press("Down", 56, 102);
  press("Left", 111, 22);
  press("Up", 100, 88);
  press("A", 8, 6, 144);
  press("B", 8, 5, 30);
  press("Down", 30, 20);
  press("Right", 28, 25);
  press("Up", 5, 21);
  press("A", 8, 115);
  press("B", 8, 6, 5);
  press("A", 8, 6, 18);
  press("B", 8, 5, 138);
  assert.deepEqual([read(0xda22), read(0xda2a), read(0xda49), read(0xda4d), read(0xda4f)], [1, 155, 5, 19, 19]);
  const team = party();
  assert.deepEqual(location(), [24, 5, 5, 3]);

  press("Start", 8, 75);
  press("Down", 6, 16, 4); // Save
  press("A", 8, 160);
  press("A", 8, 500);
  assert.deepEqual(time(), [0, 12, 0, 41]);
  const savedAt = 1_800_000_000;
  const bytes = session.machine.cartridge.batteryBytes(savedAt);
  assert.equal(bytes.length, 32768 + 48);
  assert.deepEqual(bytes.slice(0x288a, 0x2a36), team);
  const checksum = bytes.subarray(0x2009, 0x2d69).reduce((sum, byte) => sum + byte, 0) & 0xffff;
  assert.equal(new DataView(bytes.buffer).getUint16(0x2d69, true), checksum);
  assert.deepEqual(session.machine.cartridge.clock!.live, [1, 4, 0, 0, 0]);

  const storage = memoryStorage();
  const imported = startGameBoy(image).machine.cartridge;
  const file = { size: bytes.length, arrayBuffer: async () => bytes.slice().buffer };
  imported.loadBattery(await readGameBoySave(file, image), savedAt);
  gameBoyBatteries(() => storage, () => savedAt)(imported, "import")!.useSave();

  // Two independent power-ons from the same save. Only elapsed wall time differs.
  for (const [elapsed, day, hour, minute] of [[0, 0, 12, 0], [43_500, 1, 0, 5]] as const) {
    session = startGameBoy(image);
    gameBoyBatteries(() => storage, () => savedAt + elapsed)(session.machine.cartridge);
    assert.equal(read(0xda22), 0);
    title();
    assert.deepEqual(time(), [day, hour, minute, 48]);
    press("A", 8, 115); // Continue
    press("A", 8, 150);
    assert.deepEqual(time(), [day, hour, minute, 53]);
    assert.deepEqual(location(), [24, 5, 5, 3]);
    assert.deepEqual(party(), team);
  }
});
