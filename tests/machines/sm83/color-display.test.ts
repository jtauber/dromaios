import assert from "node:assert/strict";
import { test } from "node:test";
import { createGameBoyColor, type GameBoyColor } from "../../../src/machines/sm83/color.js";
import { renderGameBoyColorScreen } from "../../../src/machines/sm83/display.js";
import { stepGameBoy } from "../../../src/machines/sm83/runtime.js";
import { verifyCartridge } from "./cartridge.js";

function cartridge(...code: number[]) {
  const bytes = new Uint8Array(0x8000);
  bytes.set(code, 0x100);
  bytes[0x143] = 0xc0;
  return verifyCartridge(bytes, "cgb");
}

const lcdc = 0xff40, vbk = 0xff4f, bg = 0xff68, obj = 0xff6a, length = 0xff55;

function until(board: GameBoyColor, reached: () => boolean) {
  const limit = board.clock.ticks + 70224;
  while (!reached() && board.clock.ticks < limit) stepGameBoy(board);
  assert.ok(reached(), "Expected display or DMA transition within one frame");
}

test("palette indices wrap independently, including a rejected write during pixel transfer", async () => {
  const board = createGameBoyColor(await cartridge(0x76));
  const { memory, chip } = board;
  for (const index of [bg, obj]) {
    memory.write(index, 0xff);
    memory.write(index + 1, index & 0xff);
    assert.equal(memory.read(index), 0xc0);
    memory.write(index + 1, 0x55);
    memory.write(index, 0xbf);
    assert.equal(memory.read(index + 1), index & 0xff);
    assert.equal(memory.read(index), 0xff);
  }
  until(board, () => chip.mode() === 3);
  for (const index of [bg, obj]) {
    assert.equal(memory.read(index + 1), 0xff);
    memory.write(index + 1, 0x99);
    assert.equal(memory.read(index), 0xc0);
    memory.write(index, 0x3f);
  }
  until(board, () => chip.mode() === 0);
  for (const index of [bg, obj]) {
    assert.equal(memory.read(index + 1), index & 0xff);
    memory.write(index, 0);
    assert.equal(memory.read(index + 1), 0x55);
  }
});

function colour({ memory }: GameBoyColor, port: number, palette: number, number: number, rgb: number) {
  memory.write(port, 0x80 | palette * 8 | number * 2);
  memory.write(port + 1, rgb & 0xff);
  memory.write(port + 1, rgb >> 8);
}

test("the window uses both flips and its own bank even with master priority off", async () => {
  const image = await cartridge(0x76);
  const board = createGameBoyColor(image);
  const { memory, video, chip } = board;
  memory.write(lcdc, 0xf0);
  memory.write(0xff4b, 10); // Window begins at x = 3.
  video.write(0x1c00, 1);
  video.write(0x3c00, 0x6b); // Both flips, bank 1, palette 3.
  video.write(0x201e, 1);
  video.write(0x201f, 2);
  colour(board, bg, 3, 1, 0x801f);
  colour(board, bg, 3, 2, 0x03e0);
  until(board, () => chip.outputLine() === 0);
  assert.deepEqual([...renderGameBoyColorScreen(board).slice(2, 6)], [0x7fff, 0x001f, 0x03e0, 0x7fff]);
  const checkpoint = board.snapshot();
  const restored = createGameBoyColor(image, checkpoint);
  colour(restored, bg, 3, 1, 0);
  assert.equal(renderGameBoyColorScreen(restored)[3], 0x001f);
  restored.memory.write(lcdc, 0);
  assert.ok(renderGameBoyColorScreen(restored).every(dot => dot === 0x7fff));
  const pixels = [...checkpoint.pixels];
  pixels[7] = 0x80;
  assert.throws(() => createGameBoyColor(image, { ...checkpoint, pixels }), /LCD data/);
});

test("object number wins before the two priority bits and background colour zero are considered", async () => {
  const board = createGameBoyColor(await cartridge(0x76));
  const { memory, video, objects, chip } = board;
  memory.write(lcdc, 0x93);
  memory.write(0xff6c, 1);
  assert.equal(memory.read(0xff6c), 0xff); // Readable after boot, no reordering.
  colour(board, bg, 1, 1, 0x001f);
  colour(board, obj, 2, 1, 0x03e0);
  colour(board, obj, 3, 2, 0x7c00);
  video.write(0x3800, 1);
  video.write(0x3801, 0x81);
  // Object 0 starts one dot later, so it wins x=1 despite the larger X.
  [16, 9, 1, 0x0a, 16, 8, 2, 3].forEach((value, i) => objects.write(i, value));
  for (let row = 0; row < 3; row++) {
    video.write(row * 2, 0xc0);
    video.write(0x2010 + row * 2, 0xff);
    video.write(0x21 + row * 2, 0xff);
  }
  function dots(y: number) {
    until(board, () => chip.outputLine() === y);
    const line = renderGameBoyColorScreen(board).slice(y * 160);
    return [line[0], line[1], line[2], line[8]];
  }
  assert.deepEqual(dots(0), [0x7c00, 0x03e0, 0x03e0, 0x001f]);
  objects.write(3, 0x8a); // Object 0 behind. Object 1 cannot shine through it.
  assert.deepEqual(dots(1), [0x7c00, 0x001f, 0x03e0, 0x001f]);
  memory.write(lcdc, 0x92);
  assert.deepEqual(dots(2), [0x7c00, 0x03e0, 0x03e0, 0x03e0]);
});

test("compatibility mode keeps the DMG palette and closes the Color ports", async () => {
  const bytes = new Uint8Array(0x8000);
  bytes[0x100] = 0x76;
  const board = createGameBoyColor(await verifyCartridge(bytes, "cgb"));
  const { memory, chip } = board;
  for (const port of [0xff51, 0xff52, 0xff53, 0xff54, length, bg, bg + 1, obj, obj + 1, 0xff6c]) {
    memory.write(port, 0);
    assert.equal(memory.read(port), 0xff);
  }
  assert.equal(board.color.videoActive(), false);
  memory.write(0xff47, 0xe4);
  memory.write(0x8000, 0x50);
  memory.write(0x8001, 0x30);
  until(board, () => chip.outputLine() === 0);
  assert.deepEqual([...renderGameBoyColorScreen(board).slice(0, 4)], [0x7fff, 0x56b5, 0x294a, 0]);
});

function transfer({ memory }: GameBoyColor, source: number, destination: number, control: number) {
  memory.write(0xff51, source >> 8);
  memory.write(0xff52, source & 0xff);
  memory.write(0xff53, destination >> 8);
  memory.write(0xff54, destination & 0xff);
  memory.write(length, control);
}

test("general DMA holds the CPU for 32 dots per block, even at double speed", async () => {
  const image = await cartridge(0x10, 0, 0x76);
  for (const fast of [false, true]) {
    const board = createGameBoyColor(image);
    const { memory, video, clock, color } = board;
    memory.write(lcdc, 0);
    if (fast) {
      memory.write(0xff4d, 1);
      stepGameBoy(board);
      until(board, () => !color.switching());
    }
    memory.write(0xff70, 5);
    memory.write(vbk, +fast);
    for (let i = 0; i < 48; i++) memory.write(0xd000 + i, 1 + i);
    const start = clock.ticks, before = board.cpu.snapshot(), bank = fast ? 0x2000 : 0;
    transfer(board, 0xd00f, 0xa127, 1);
    assert.deepEqual([0xff51, 0xff52, 0xff53, 0xff54].map(a => memory.read(a)), [255, 255, 255, 255]);
    let samples = 0;
    for (let i = 0; i < (fast ? 32 : 16); i++) {
      const idle = stepGameBoy(board, undefined, () => samples++);
      assert.equal(idle.outcome, "video-dma");
      assert.equal(idle.instruction, null);
      assert.equal(idle.clocks, 4);
      assert.deepEqual(idle.after, before);
    }
    assert.equal(clock.ticks - start, 64);
    assert.equal(samples, 1);
    assert.equal(memory.read(length), 0xff);
    memory.write(length, 0); // Reuse both advanced addresses.
    until(board, () => !color.videoActive());
    assert.equal(clock.ticks - start, 96);
    for (let i = 0; i < 48; i++) {
      assert.equal(video.read(bank + 0x120 + i), i + 1);
      assert.equal(video.read((bank ^ 0x2000) + 0x120 + i), 0);
    }
  }
});

test("a mid-HBlank checkpoint reproduces the remaining writes, CPU stalls and scanned frame", async () => {
  const image = await cartridge(0x18, 0xfe); // JR to itself while the LCD runs.
  const board = createGameBoyColor(image);
  const { memory, video, color, chip } = board;
  for (let i = 0; i < 32; i++) memory.write(0xc000 + i, i + 1);
  memory.write(vbk, 1);
  video.write(0x3800, 8);
  colour(board, bg, 0, 0, 0);
  transfer(board, 0xc000, 0x8000, 0x81);
  until(board, () => color.videoSource() === 0xc008);
  assert.equal(chip.mode(), 0);
  assert.equal(memory.read(length), 1);
  assert.deepEqual(board.snapshot().video.slice(0x2000, 0x200a), [1, 2, 3, 4, 5, 6, 7, 8, 0, 0]);
  const checkpoint = board.snapshot();
  function finish(machine: GameBoyColor) {
    const writes: number[][] = [];
    while (machine.chip.frame() === 0 && machine.clock.ticks < 70224) {
      const { color, chip, video } = machine;
      const destination = color.videoDestination();
      const step = stepGameBoy(machine);
      if (step.outcome !== "video-dma") continue;
      writes.push([machine.clock.ticks, chip.ly(), destination, video.read(destination), video.read(destination + 1)]);
    }
    assert.equal(machine.chip.frame(), 1);
    assert.equal(writes.length * 4, 48);
    assert.deepEqual(writes.map(row => row[1]), [0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]);
    assert.deepEqual(writes.flatMap(row => row.slice(3)), Array.from({ length: 24 }, (_, i) => 9 + i));
    assert.equal(machine.memory.read(length), 0xff);
    const screen = renderGameBoyColorScreen(machine);
    assert.equal(screen[7], 0); // Line 0 was scanned before the first block arrived.
    assert.equal(screen[160 + 7], 0x7fff);
    return { writes, state: machine.snapshot() };
  }
  assert.deepEqual(finish(createGameBoyColor(image, checkpoint)), finish(board));
  for (const change of [{ to: 7 }, { from: 0xc007, to: 7 }, { blocks: 0 }, { active: false }]) {
    const color = { ...checkpoint.color, ...change };
    assert.throws(() => createGameBoyColor(image, { ...checkpoint, color }), /Invalid cgb/);
  }
});

test("HALT, LCD off, cancellation and VBlank each gate HBlank DMA", async () => {
  const image = await cartridge(0x76, 0x18, 0xfe);
  const board = createGameBoyColor(image);
  const { memory, color, chip } = board;
  transfer(board, 0x0100, 0x8000, 0x83);
  until(board, () => chip.outputLine() === 1);
  assert.equal(board.cpu.snapshot().halted, true);
  assert.equal(memory.read(length), 3);
  memory.write(0xffff, 1);
  memory.write(0xff0f, 1);
  until(board, () => color.videoSource() === 0x0110);
  assert.equal(board.video.read(0), 0x76);
  assert.equal(memory.read(length), 2);
  memory.write(length, 0);
  assert.equal(memory.read(length), 0x80);
  until(board, () => chip.frame() === 1);
  transfer(board, 0x0100, 0x8100, 0x81);
  until(board, () => chip.ly() === 150);
  assert.equal(memory.read(length), 1);
  memory.write(lcdc, 0);
  until(board, () => memory.read(length) === 0);
  for (let i = 0; i < 100; i++) stepGameBoy(board);
  assert.equal(memory.read(length), 0);
  memory.write(lcdc, 0x91);
  until(board, () => !color.videoActive());
  assert.equal(chip.ly(), 0);
  assert.equal(memory.read(length), 0xff);
});
