import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compileCpuChapter } from "../../src/components/cpus/semantics/literate/compile.js";
import { createSm83GameBoy } from "../../src/machines/generated/sm83/game-boy.js";
import { createGameBoyDebugger } from "../../site/interactive/game-boy-debugger.js";
import {
  inspectGameBoyPixel, lcdShade, mapCell, mapViewport, spriteEntry, spritePreview, tileMap, tileSheet,
} from "../../site/interactive/game-boy-graphics.js";
import { createGameBoySession } from "../../site/interactive/game-boy-session.js";
import { z80Catalogue } from "../../site/z80-instruction-catalogue.js";
import { program, sha256, verifyCartridge } from "../machines/sm83/cartridge.js";
import { gameBoyInput, startGameBoy } from "./game-boy-replay.js";

test("the sheet and both maps read physical tiles through LCD lockout without touching the CPU bus", () => {
  const board = createSm83GameBoy({ cartridge: null });
  const { chip, video, memory } = board;
  memory.write(0xff40, 0xc1); // Signed numbers, background $9800, window $9C00.
  memory.write(0xff47, 0x1b);
  video.write(0x1bff, 0x7f);
  video.write(0x1fff, 0x80);
  video.write(0x17fe, 0x50);
  video.write(0x17ff, 0x30);
  video.write(0x80e, 0xf0);
  for (let i = 0; i < 80 && !chip.videoReadBlocked(); i++) chip.tick();
  assert.ok(chip.videoReadBlocked());
  const before = board.snapshot();
  memory.read = () => { throw new Error("Graphics inspector used the CPU bus"); };
  const { shades: sheet, bytes } = tileSheet(board, 0xe4);
  assert.deepEqual([...bytes.slice(-2)], [0x50, 0x30]);
  assert.equal(sheet.length, 384 * 64);
  assert.deepEqual([...sheet.slice(-8)], [0, 1, 2, 3, 0, 0, 0, 0]);
  assert.deepEqual(mapCell(board, "background", 31, 31), { column: 31, row: 31, number: 127, tile: 383, address: 0x9bff });
  assert.equal(mapCell(board, "window", 31, 31).tile, 128);
  assert.deepEqual([...tileMap(board, "background").shades.slice(-8)], [3, 2, 1, 0, 3, 3, 3, 3]);
  assert.deepEqual([...tileMap(board, 0x9c00).shades.slice(-8)], [2, 2, 2, 2, 3, 3, 3, 3]);
  spritePreview(board, spriteEntry(board, 39));
  inspectGameBoyPixel(board, 159, 143);
  assert.deepEqual(board.snapshot(), before);
});

test("the viewport wraps both axes and the window takes over at WX minus seven", () => {
  const board = createSm83GameBoy({ cartridge: null });
  const { memory, video } = board;
  memory.write(0xff40, 0xf1);
  memory.write(0xff42, 254);
  memory.write(0xff43, 252);
  memory.write(0xff4a, 2);
  memory.write(0xff4b, 12);
  video.write(0x1c00, 0x80);
  assert.deepEqual(mapViewport(252, 254), [
    { x: 252, y: 254, width: 4, height: 2 }, { x: 252, y: 0, width: 4, height: 142 },
    { x: 0, y: 254, width: 156, height: 2 }, { x: 0, y: 0, width: 156, height: 142 },
  ]);
  assert.equal(inspectGameBoyPixel(board, 0, 0).cell?.address, 0x9bff);
  assert.equal(inspectGameBoyPixel(board, 4, 2).cell?.address, 0x9800);
  const win = inspectGameBoyPixel(board, 5, 2);
  assert.equal(win.layer, "window");
  assert.equal(win.cell?.address, 0x9c00);
  assert.equal(win.address, 0x8800);
});

test("tall sprite previews use both flips and OBP1, and clipping respects the actual height", () => {
  const board = createSm83GameBoy({ cartridge: null });
  const { memory, objects, video } = board;
  memory.write(0xff40, 0x97);
  memory.write(0xff49, 0x13); // Colour 2 → 1, colour 0 is transparent even with bits 11.
  [16, 8, 3, 0x70, 8, 1, 0, 0].forEach((value, i) => objects.write(i, value));
  video.write(63, 1);
  const first = spriteEntry(board, 0);
  assert.deepEqual(first, { slot: 0, address: 0xfe00, x: 0, y: 0, number: 3, tile: 2, flags: 0x70, height: 16, onScreen: true });
  const preview = spritePreview(board, first);
  assert.equal(preview.length, 128);
  assert.equal(preview[0], 1);
  assert.ok(preview.slice(1).every(n => n === 4));
  assert.equal(inspectGameBoyPixel(board, 0, 0).address, 0x803e);
  assert.ok(spriteEntry(board, 1).onScreen);
  memory.write(0xff40, 0x93);
  assert.ok(!spriteEntry(board, 1).onScreen);
});

test("a hidden winning sprite blocks the next, and X-clipped entries consume the ten search slots", () => {
  const board = createSm83GameBoy({ cartridge: null });
  const { memory, objects, video } = board;
  memory.write(0xff40, 0x93);
  video.write(0, 0x80);
  video.write(16, 0xff);
  for (let i = 0; i <= 10; i++) objects.write(i * 4, 16);
  [16, 8, 1, 0x80, 16, 8, 1, 0, 16, 16, 1, 0].forEach((value, i) => objects.write(32 + i, value));
  const behind = inspectGameBoyPixel(board, 0, 0);
  assert.equal(behind.sprite?.slot, 8);
  assert.equal(behind.front, false);
  assert.equal(behind.address, 0x8000);
  assert.equal(inspectGameBoyPixel(board, 1, 0).front, true);
  assert.equal(inspectGameBoyPixel(board, 8, 0).sprite, undefined);
});

const catalogue = z80Catalogue(compileCpuChapter(readFileSync("src/components/cpus/specifications/sm83.md", "utf8")));

test("the pixel stop waits for the LCD to scan the new pattern while the CPU is halted", async () => {
  const image = await program(0x76);
  const session = createGameBoySession(image, {
    digest: image.sha256, prepare: [], move: { button: "Left", start: 3, end: 5 }, stops: [],
  });
  const { machine } = session;
  machine.memory.write(0xff47, 0xe4);
  machine.video.write(0, 0x80);
  assert.equal(inspectGameBoyPixel(machine, 0, 0).projected, 1);
  assert.equal(lcdShade(machine, 0, 0), 0);
  const debug = createGameBoyDebugger(() => session, catalogue);
  debug.run({ kind: "pixel", x: 0, y: 0, shade: 0 });
  for (let i = 0; i < 130 && !debug.beforeStep(); i++) debug.step();
  assert.equal(debug.stop?.kind, "event");
  assert.match(debug.stop?.detail ?? "", /shade 0 → 1/);
  assert.equal(lcdShade(machine, 0, 0), 1);
  assert.equal(lcdShade(machine, 1, 0), 0);
});

test("a Color dot links the scanned word to its flipped tile, attribute byte and palette", async () => {
  const rom = new Uint8Array(0x8000);
  rom[0x100] = 0x76; // HALT
  rom[0x143] = 0xc0;
  const session = startGameBoy(await verifyCartridge(rom, "cgb"));
  const board = session.machine;
  const { memory, video, objects } = board;
  memory.write(0xff40, 0x93);
  video.write(0x1800, 1);
  video.write(0x3800, 0xeb); // BG priority, both flips, VRAM 1, BG 3.
  video.write(0x201e, 1);
  memory.write(0xff68, 0x9a); // BG 3 colour 1, auto-increment.
  memory.write(0xff69, 0x1f);
  memory.write(0xff69, 0);
  [16, 8, 2, 0x0a].forEach((value, i) => objects.write(i, value));
  video.write(0x2020, 0x80);
  memory.write(0xff6a, 0x92); // OBJ 2 colour 1.
  memory.write(0xff6b, 0);
  memory.write(0xff6b, 0x7c);
  const before = board.snapshot();
  const dot = inspectGameBoyPixel(board, 0, 0);
  assert.equal(dot.cell?.attributes, 0xeb);
  assert.deepEqual([dot.bank, dot.address, dot.palette, dot.index, dot.projected], [1, 0x801e, 3, 1, 31]);
  assert.equal(dot.front, false);
  assert.equal(tileMap(board, "background").shades[0], 31);
  assert.equal(tileSheet(board, 3, 1).shades[7 * 128 + 15], 31);
  const sprite = spritePreview(board, spriteEntry(board, 0));
  assert.deepEqual([...sprite.slice(0, 2)], [0x7c00, 0x8000]);
  assert.deepEqual(board.snapshot(), before);
  const debug = createGameBoyDebugger(() => session, catalogue);
  debug.run({ kind: "pixel", x: 0, y: 0, shade: dot.shade });
  for (let i = 0; i < 130 && !debug.beforeStep(); i++) debug.step();
  assert.match(debug.stop?.detail ?? "", /RGB555 .* → \$001F/);
  memory.write(0xff40, 0x92); // Drop master priority without changing the displayed dot.
  const now = inspectGameBoyPixel(board, 0, 0);
  assert.deepEqual([now.shade, now.projected, now.front, now.palette, now.address], [31, 0x7c00, true, 10, 0x8020]);
});

const tetris = process.env.GAME_BOY_TETRIS;
test("one Left in Tetris changes the owner of (40,8) but clears (48,8) on the next scan", { skip: !tetris }, async () => {
  const image = await verifyCartridge(readFileSync(tetris!));
  const guide = { digest: image.sha256, prepare: [], move: { button: "Left", start: 600, end: 602 }, stops: [] } as const;
  const session = createGameBoySession(image, guide);
  const { advance, press } = gameBoyInput(() => session);
  advance(520);
  press("Start", 3, 27, 2);
  press("Start", 3, 17);
  const board = session.machine;
  assert.equal(session.frame, 600);
  const dot = inspectGameBoyPixel(board, 48, 8);
  assert.equal(dot.cell?.address, 0x9826);
  assert.equal(dot.cell?.tile, 47);
  assert.equal(dot.sprite?.slot, 5);
  assert.equal(dot.address, 0x8820);
  assert.equal(dot.shade, 3);
  assert.equal(inspectGameBoyPixel(board, 40, 8).sprite?.slot, 4);
  const preview = spritePreview(board, spriteEntry(board, 5));
  const { shades: sheet } = tileSheet(board, 0xe4);
  for (let i = 0; i < 64; i++) {
    const x = i % 8, y = i >> 3;
    assert.equal(preview[i], sheet[(64 + y) * 128 + 16 + x]);
    assert.equal(preview[i], lcdShade(board, 48 + x, 8 + y));
  }
  session.schedule("move");
  advance(1);
  const saved = session.snapshot();
  function replay() {
    const run = createGameBoySession(image, guide, saved);
    const debug = createGameBoyDebugger(() => run, catalogue);
    debug.run({ kind: "pixel", x: 48, y: 8, shade: 3 });
    let pending = false;
    while (run.frame === 601 && !debug.beforeStep() && run.machine.clock.ticks < 43_461_004) {
      debug.step();
      if (run.machine.objects.read(21) === 48 && lcdShade(run.machine, 48, 8) === 3 && !pending) {
        const current = inspectGameBoyPixel(run.machine, 48, 8);
        assert.equal(current.projected, 0);
        pending = true;
      }
    }
    assert.ok(pending);
    assert.equal(debug.stop?.kind, "event");
    assert.equal(run.machine.clock.ticks, 43_399_264);
    assert.equal(lcdShade(run.machine, 48, 8), 0);
    const covered = inspectGameBoyPixel(run.machine, 40, 8);
    assert.equal(covered.sprite?.slot, 5);
    assert.equal(covered.shade, 3);
    return run.snapshot();
  }
  const stopped = replay();
  assert.deepEqual(replay(), stopped);
  assert.equal(sha256(Uint8Array.from(stopped.machine.pixels)), "f0462be444f7a01c31f3fdf541cc7d0ac8d0579f49272042b8959ee2d49b7e57");
});
