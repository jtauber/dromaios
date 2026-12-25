import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gameBoyBatteries } from "../../site/interactive/game-boy-cartridge.js";
import { gameBoyCheckpoints } from "../../site/interactive/game-boy-session.js";
import { renderGameBoyColorScreen } from "../../src/machines/sm83/display.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { verifyCartridge } from "../machines/sm83/cartridge.js";
import { gameBoyInput, startGameBoy } from "./game-boy-replay.js";

const game = process.env.GAME_BOY_POKEMON_CRYSTAL;

test("Crystal saves Cyndaquil in Elm's lab and continues from the battery after a cold boot", {
  skip: !game,
}, async () => {
  const image = await verifyCartridge(readFileSync(game!), "cgb");
  assert.equal(image.sha256, "d6702e353dcbe2d2c69183046c878ef13a0dae4006e8cdff521cca83dd1582fe");
  const storage = memoryStorage();
  const savedAt = 1_800_000_000;
  const connect = () => gameBoyBatteries(() => storage, () => savedAt);
  let session = startGameBoy(image);
  assert.equal(session.model, "cgb");
  const battery = connect()(session.machine.cartridge)!;
  const { advance, press } = gameBoyInput(() => session);
  const bytes = (address: number, size: number) =>
    Uint8Array.from({ length: size }, (_, i) => session.machine.work.read(address - 0xc000 + i));
  const party = () => bytes(0xdcd7, 428);
  const location = () => [...bytes(0xdcb5, 4)]; // Map group, map number, Y, X in work bank 1.
  function screen() {
    assert.ok("color" in session.machine);
    return renderGameBoyColorScreen(session.machine);
  }
  function title() {
    advance(90);
    press("Start", 8, 75, 4);
  }

  title();
  press("A", 8, 235); // New game
  press("A", 8, 115); // Boy
  press("B", 8, 6, 24);
  press("Up", 6, 12); // 11:57
  press("A", 6, 86);
  press("A", 8, 95);
  press("Down", 6, 12, 3);
  press("A", 6, 98);
  press("A", 8, 90);
  press("B", 8, 5, 149);
  press("Down", 6, 16); // CHRIS
  press("A", 8, 70);
  press("B", 8, 5, 77);

  // Go downstairs, set Sunday and leave daylight saving off.
  press("Right", 68, 20);
  press("Up", 60, 120);
  press("Down", 70, 90);
  press("B", 8, 5, 101);
  press("A", 8, 150, 2);
  press("B", 8, 180);
  press("A", 8, 165);
  press("A", 8, 6, 95);

  // Walk to the lab and let Elm finish speaking.
  press("Down", 75, 26);
  press("Left", 52, 22);
  press("Down", 56, 102);
  press("Left", 111, 22);
  press("Up", 100, 88);
  press("A", 8, 6, 144);
  press("B", 8, 5, 30);
  press("A", 8, 6, 90);
  press("B", 8, 5, 35);

  // Face the first ball, take Cyndaquil and decline a nickname.
  press("Right", 12, 20);
  press("Up", 25, 30);
  press("Right", 6, 20);
  press("A", 8, 115);
  press("B", 8, 6, 5);
  press("A", 8, 6, 18);
  press("B", 8, 5, 138);
  const team = party();
  assert.deepEqual(location(), [24, 5, 3, 5]);
  assert.deepEqual([...team.slice(0, 3)], [1, 0x9b, 0xff]);
  assert.deepEqual([team[8], team[39], team[43], team[45]], [155, 5, 19, 19]);

  press("Start", 8, 75);
  press("Down", 6, 16, 4);
  press("A", 8, 160);
  press("A", 8, 500);
  assert.equal(session.frame, 16_353);
  const scene = screen();
  battery.flush();
  const save = session.machine.cartridge.batteryBytes(savedAt);
  assert.equal(save.length, 32_768 + 48);
  for (const offset of [0x1a65, 0x2865]) assert.deepEqual(save.slice(offset, offset + team.length), team);
  const checksum = save.subarray(0x2009, 0x2d0d).reduce((sum, byte) => sum + byte, 0) & 0xffff;
  assert.equal(new DataView(save.buffer).getUint16(0x2d0d, true), checksum);
  await gameBoyCheckpoints(() => storage).save("Elm", session.snapshot());

  session = startGameBoy(image);
  connect()(session.machine.cartridge);
  assert.equal(session.machine.clock.ticks, 0);
  assert.equal(party()[0], 0);
  title();
  press("A", 8, 115); // Continue
  press("A", 8, 150);
  assert.deepEqual(party(), team);
  assert.deepEqual(location(), [24, 5, 3, 5]);
  assert.deepEqual(screen(), scene);

  const tetris = process.env.GAME_BOY_TETRIS;
  if (tetris) {
    session = startGameBoy(await verifyCartridge(readFileSync(tetris)));
    assert.equal(session.model, "dmg");
    advance(600);
    assert.equal(session.frame, 600);
    const fresh = startGameBoy(image);
    connect()(fresh.machine.cartridge);
    assert.deepEqual(fresh.machine.cartridge.batteryBytes(savedAt), save);
    const previous = await gameBoyCheckpoints(() => storage).restore("Elm");
    assert.equal(previous.machine.chip.frame, 16_353);
  }
});
