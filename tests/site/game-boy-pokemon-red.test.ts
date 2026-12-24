import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compileCpuChapter } from "../../src/components/cpus/semantics/literate/compile.js";
import type { GameBoyButton } from "../../src/machines/sm83/runtime.js";
import { gameBoyBatteries, readGameBoySave } from "../../site/interactive/game-boy-cartridge.js";
import { createGameBoyDebugger } from "../../site/interactive/game-boy-debugger.js";
import { createGameBoySession } from "../../site/interactive/game-boy-session.js";
import { z80Catalogue } from "../../site/z80-instruction-catalogue.js";
import { memoryStorage } from "../helpers/browser-storage.js";
import { verifyCartridge } from "../machines/sm83/cartridge.js";

const game = process.env.GAME_BOY_POKEMON_RED;

test("Pokémon Red switches into the rival battle and continues in Pallet Town from a raw save", {
  skip: !game,
}, async () => {
  const bytes = readFileSync(game!);
  const image = await verifyCartridge(bytes);
  assert.equal(image.sha256, "5ca7ba01642a3b27b0cc0b5349b52792795b62d3ed977e98a09390659af96b7b");
  assert.deepEqual([image.controller, image.type, image.ramBytes], ["MBC3", 0x13, 32768]);
  const guide = { digest: "", prepare: [], move: { button: "Left", start: 0, end: 1 }, stops: [] } as const;
  const fresh = () => createGameBoySession(image, guide);
  let session = fresh();
  const read = (address: number) => session.machine.memory.read(address);
  const party = () => Uint8Array.from({ length: 0x194 }, (_, i) => read(0xd163 + i));
  const location = () => [read(0xd35e), read(0xd362), read(0xd361)]; // Map, X, Y.

  // All durations count VBlanks. Only the joypad changes the course of the game.
  function advance(frames: number) {
    const end = session.frame + frames;
    const deadline = session.machine.clock.ticks + 80_000 * frames + 4_000_000;
    while (session.frame < end) {
      if (session.machine.clock.ticks > deadline) assert.fail(`Missed VBlank at frame ${session.frame}`);
      session.step();
    }
  }
  function press(key: GameBoyButton, held: number, released: number, count = 1) {
    for (let i = 0; i < count; i++) {
      session.hold("test", key);
      advance(held);
      session.release();
      advance(released);
    }
  }
  function title() {
    advance(80);
    for (const wait of [80, 80, 60, 50, 50, 50, 50]) press("Start", 8, wait);
    press("A", 8, 150);
  }
  const dialogue = (count: number) => press("B", 8, 5, count);

  title();
  press("Down", 5, 9); // Options, fast text, New Game.
  press("A", 6, 55);
  press("Left", 5, 12);
  press("B", 6, 45);
  press("A", 8, 174);
  press("B", 15, 6, 17);
  dialogue(56);
  press("Down", 6, 8); // RED
  press("A", 8, 70);
  dialogue(37);
  press("Down", 6, 8); // BLUE
  press("A", 8, 60);
  dialogue(55);

  // Downstairs, out of the house and north until Oak takes over.
  press("Right", 40, 22);
  press("Up", 74, 24);
  press("Right", 46, 78);
  press("Left", 60, 22);
  press("Down", 126, 88);
  press("Left", 22, 24);
  press("Down", 96, 92);
  press("Right", 78, 28);
  press("Up", 135, 70);
  dialogue(137);
  press("Down", 12, 25);
  press("Right", 12, 26);
  press("Up", 4, 15);
  press("A", 8, 80);
  dialogue(15);

  // Choose Charmander, decline a nickname and head back towards the door.
  press("Down", 14, 25);
  press("Right", 18, 24);
  press("Up", 4, 15);
  press("A", 8, 80);
  dialogue(6);
  advance(110);
  press("A", 8, 100);
  press("A", 8, 110);
  dialogue(68);
  assert.deepEqual([read(0xd163), read(0xd16b), read(0xd18c)], [1, 0xb0, 5]);
  press("Down", 20, 22);
  press("Left", 15, 22);
  press("Down", 70, 55);
  dialogue(17);
  assert.deepEqual(location(), [0x28, 5, 6]);

  // Stop before InitBattle during the next B press. The same CPU address
  // used to read bank 07. The caller in the fixed window changes ROMB.
  const catalogue = z80Catalogue(compileCpuChapter(readFileSync("src/components/cpus/specifications/sm83.md", "utf8")));
  const debug = createGameBoyDebugger(() => session, catalogue);
  debug.setBreakpoints([{ address: 0x6f12, space: "0F", enabled: true }]);
  const release = session.frame + 8;
  session.hold("test", "B");
  debug.run();
  while (session.frame < release && !debug.beforeStep()) debug.step();
  assert.equal(debug.stop?.kind, "breakpoint");
  assert.equal(session.machine.clock.ticks, 613_657_120);
  const change = debug.switches[0]!;
  assert.deepEqual([change.frame, change.bank, change.pc, change.before.upper, change.after.upper],
    [8692, "00", 0x35dc, 7, 15]);
  assert.deepEqual(change.writes, [{ address: 0x2000, value: 15 }]);
  assert.equal(session.machine.cartridge.romOffset(0x6f12), 0x3ef12);
  assert.notEqual(bytes[0x1ef12], bytes[0x3ef12]);
  debug.run();
  debug.step();
  assert.deepEqual(debug.recent.at(-1)!.bytes, [...bytes.subarray(0x3ef12, 0x3ef15)]);
  advance(release - session.frame);
  session.release();
  advance(5);
  dialogue(53);

  // Trainer battle, Squirtle, 20 HP. Choose Fight and Scratch each turn.
  assert.deepEqual([read(0xd057), read(0xcfe5), read(0xcfe7)], [2, 0xb1, 20]);
  press("A", 8, 6, 176);
  assert.deepEqual([read(0xcfe7), read(0xd016), read(0xd18c)], [0, 10, 6]);
  press("A", 8, 6, 39);
  assert.deepEqual([read(0xd057), read(0xcf0b)], [0, 0]); // Battle over, player won.
  dialogue(35);
  press("Down", 125, 110);
  assert.deepEqual(location(), [0, 12, 12]);
  const team = party();
  assert.deepEqual([read(0xd163), read(0xd16b), read(0xd18c), read(0xd16d), read(0xd18e)], [1, 0xb0, 6, 21, 21]);

  press("Start", 8, 75);
  press("Down", 6, 16, 3); // Save
  press("A", 8, 150);
  press("A", 8, 250);
  const raw = session.machine.cartridge.batteryBytes();
  assert.equal(raw.length, 32768);
  assert.deepEqual(raw.slice(0x2f2c, 0x30c0), team);
  assert.deepEqual([raw[0x260a], raw[0x260e], raw[0x260d]], [0, 12, 12]);
  assert.equal(raw.subarray(0x2598, 0x3524).reduce((sum, byte) => sum + byte, 0) & 0xff, 0xff);

  // Import into empty browser storage, then power up with only the saved RAM.
  const storage = memoryStorage(), imported = fresh().machine.cartridge;
  imported.loadBattery(await readGameBoySave({ size: raw.length, arrayBuffer: async () => raw.slice().buffer }, image));
  gameBoyBatteries(() => storage)(imported, "import")!.useSave();
  session = fresh();
  gameBoyBatteries(() => storage)(session.machine.cartridge);
  assert.equal(read(0xd163), 0);
  title();
  press("A", 8, 120); // Continue
  press("A", 8, 200);
  assert.deepEqual(party(), team);
  assert.deepEqual(location(), [0, 12, 12]);
  press("Left", 15, 30);
  assert.deepEqual(location(), [0, 11, 12]);
});
