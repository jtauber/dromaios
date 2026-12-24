import assert from "node:assert/strict";
import { test } from "node:test";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";
import { renderGameBoyScreen } from "../../../src/machines/sm83/display.js";
import { stepGameBoy } from "../../../src/machines/sm83/runtime.js";
import type { GameBoy } from "../../../src/machines/sm83/runtime.js";
import { program } from "./cartridge.js";

// Leave the SM83 in HALT while the LCD clocks the prepared rows into the display.
function draw(machine: GameBoy, y: number) {
  const end = machine.clock.ticks + 456 + 80;
  while (machine.chip.outputLine() !== y && machine.clock.ticks < end) stepGameBoy(machine);
  assert.equal(machine.chip.outputLine(), y);
  return renderGameBoyScreen(machine).slice(y * 160, (y + 1) * 160);
}

test("DMG tile numbers wrap the background and select signed or unsigned pattern data", async () => {
  const machine = createSm83GameBoy({ cartridge: await program(0x76) });
  const { chip, video, memory } = machine;
  memory.write(0xff47, 0xe4);
  memory.write(0xff42, 0xff);
  memory.write(0xff43, 0xfc);
  video.write(0x1bff, 0xff); // Last tile in the bottom row.
  video.write(0xffe, 0x05);
  video.write(0xfff, 0x03);
  video.write(14, 0xff); // First tile of that row uses tile zero.
  assert.deepEqual([...draw(machine, 0).slice(0, 8)], [0, 1, 2, 3, 1, 1, 1, 1]);
  assert.equal(chip.tileRow(0xff, 0), 0x0ff0);
  memory.write(0xff40, 0x89); // Signed tile numbers, upper map.
  assert.equal(chip.tileRow(0xff, 0), 0x0ff0);
  assert.equal(chip.tileRow(0, 0), 0x1000);
  video.write(0x1c1f, 0x80);
  video.write(0x0800, 0x0f);
  video.write(0x1001, 0xf0);
  assert.deepEqual([...draw(machine, 1).slice(0, 8)], [1, 1, 1, 1, 2, 2, 2, 2]);
  memory.write(0xff40, 0);
  assert.ok(renderGameBoyScreen(machine).every(dot => dot === 0));
});

test("the window starts at WX minus seven, pauses off screen and resumes from a mid-picture snapshot", async () => {
  const cartridge = await program(0x76);
  const machine = createSm83GameBoy({ cartridge });
  const { memory, video } = machine;
  memory.write(0xff40, 0xf1);
  memory.write(0xff47, 0xe4);
  memory.write(0xff4a, 1);
  memory.write(0xff4b, 10);
  video.write(0x1c00, 1);
  video.write(16, 0x80); // Window row 0, column 0.
  video.write(19, 0x80); // Window row 1, column 0.
  assert.equal(draw(machine, 0)[3], 0);
  assert.deepEqual([...draw(machine, 1).slice(0, 5)], [0, 0, 0, 1, 0]);
  memory.write(0xff4b, 167);
  video.write(16, 0); // Altering the tile cannot erase an already scanned dot.
  assert.ok(draw(machine, 2).every(dot => dot === 0));
  const checkpoint = machine.snapshot();
  const invalid = structuredClone(checkpoint);
  Object.assign(invalid.chip.slot, { 0: 160 });
  assert.throws(() => createSm83GameBoy({ cartridge }, invalid), /Invalid dmg/);
  const restored = createSm83GameBoy({ cartridge }, checkpoint);
  for (const board of [machine, restored]) {
    board.memory.write(0xff4b, 166);
    assert.equal(draw(board, 3)[159], 2);
    assert.equal(renderGameBoyScreen(board)[163], 1);
  }
  assert.deepEqual(restored.snapshot(), machine.snapshot());
});

test("sprite priority chooses one opaque dot before testing the background colour number", async () => {
  const machine = createSm83GameBoy({ cartridge: await program(0x76) });
  const { memory, video, objects } = machine;
  memory.write(0xff40, 0x93);
  memory.write(0xff47, 0x03); // Colour 0 is black and colour 1 is white.
  memory.write(0xff48, 0xe4);
  memory.write(0xff49, 0x08); // Colour 1 maps to shade 2.
  video.write(0, 0x40); // At x=1 the background should hide the winning object.
  video.write(16, 0xff);
  video.write(32, 0xc0);
  // First object begins at x=1. The next two tie at x=0.
  [16, 9, 1, 0, 16, 8, 2, 0x90, 16, 8, 1, 0].forEach((value, i) => objects.write(i, value));
  assert.deepEqual([...draw(machine, 0).slice(0, 4)], [2, 0, 1, 1]);
});

test("tall sprites flip across the tile pair and an off-screen object consumes a search slot", async () => {
  const machine = createSm83GameBoy({ cartridge: await program(0x76) });
  const { memory, video, objects } = machine;
  memory.write(0xff40, 0x96);
  memory.write(0xff48, 0xe4);
  video.write(32, 0xff);
  video.write(63, 1); // Bottom right of tile 3.
  [16, 8, 3, 0x60, 16, 16, 3, 0].forEach((value, i) => objects.write(i, value));
  for (let i = 2; i < 10; i++) objects.write(i * 4, 16); // X=0, invisible.
  objects.write(40, 16);
  objects.write(41, 24);
  objects.write(42, 2);
  const row = draw(machine, 0);
  assert.deepEqual([...row.slice(0, 8)], [2, 0, 0, 0, 0, 0, 0, 0]);
  assert.ok(row.slice(8, 16).every(dot => dot === 1));
  assert.equal(row[16], 0);
});
