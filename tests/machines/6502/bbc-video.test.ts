import assert from "node:assert/strict";
import { test } from "node:test";
import { create6502BbcMicro } from "../../../src/machines/generated/6502/bbc-micro.js";
import { BbcBitmap } from "../../../src/machines/6502/bbc-micro/bitmap.js";
import { BbcMicro } from "../../../src/machines/6502/bbc-micro/runtime.js";
import { BbcVideo } from "../../../src/components/devices/generated/bbc-video.js";
import { renderMode7 } from "../../../src/machines/6502/bbc-micro/display.js";

function display() {
  const hardware = create6502BbcMicro({ os: null, basic: null, dfs: null });
  const { memory } = hardware;
  memory.write(0xfe20, 0x4a);
  const crtc = (index: number, value: number) => {
    memory.write(0xfe00, index);
    memory.write(0xfe01, value);
  };
  [63, 40, 51, 36, 30, 2, 25, 28, 147, 18, 114, 19, 40, 0, 40, 1].forEach((value, i) => crtc(i, value));
  return { ...hardware, crtc };
}

test("MODE 7 sync is two lines wide and interlaced fields alternate the half-line phase", () => {
  const { video } = display();
  const edges: number[] = [];
  let restored: BbcVideo | undefined;
  for (let tick = 1; tick <= 157_000; tick++) {
    const before = video.verticalSync();
    video.tick(!!(tick & 1));
    if (before !== video.verticalSync()) edges.push(tick);
    if (restored) {
      restored.tick(!!(tick & 1));
      assert.equal(restored.verticalSync(), video.verticalSync());
    }
    if (tick === 35_950) restored = new BbcVideo(video.snapshot());
  }
  assert.deepEqual(edges, [35_905, 36_161, 75_841, 76_097, 115_841, 116_097, 155_841, 156_097]);
  assert.deepEqual(restored?.snapshot(), video.snapshot());
});

test("The MODE 7 screen scrolls through a 1 KiB window and uses raw CRTC addresses for the cursor", () => {
  const hardware = display();
  const { memory, video, crtc } = hardware;
  assert.equal(video.teletext(video.character(8, 8)), 0x7d48);
  assert.equal(video.teletext(0x2000), 0x3c00);
  crtc(12, 0xeb);
  assert.equal(memory.read(0xfe07), 0x2b);
  crtc(13, 0xff);
  crtc(14, 0x2c);
  crtc(15, 0);
  crtc(10, 18);
  memory.write(0x7fff, 0xc1);
  memory.write(0x7c00, 32);
  const font = new Uint8Array(96 * 60);
  font[33 * 60 + 1] = font[33 * 60 + 6] = 1;
  const before = video.snapshot();
  const frame = renderMode7(hardware, font);
  assert.equal(frame.text[0]?.slice(0, 2), "A ");
  assert.deepEqual(frame.cursor, { column: 1, row: 0, visible: true });
  assert.equal(frame.pixels[0], 0);
  assert.equal(frame.pixels[frame.width + 1], 7, "The diagonal gains a rounded corner");
  assert.equal(frame.pixels[frame.width * 17 + 12], 0);
  assert.equal(frame.pixels[frame.width * 18 + 12], 7);
  assert.deepEqual(video.snapshot(), before);
});

test("Teletext colours, mosaics, hold, conceal and double-height reset at row boundaries", () => {
  const hardware = display();
  const { memory, crtc } = hardware;
  crtc(10, 32);
  const font = new Uint8Array(96 * 60);
  font[33 * 60] = 1;
  font[33 * 60 + 59] = 1;
  for (const row of [0, 1, 2]) {
    [0x11, 0x21, 30, 26, 0x21, 31, 2, 65, 24, 65, 7, 13, 65].forEach((byte, i) =>
      memory.write(0x7c00 + row * 40 + i, byte));
  }
  const { width, pixels } = renderMode7(hardware, font);
  const dot = (column: number, x: number, y: number) => pixels[column * 12 + x + width * y];
  assert.equal(dot(1, 0, 0), 1);
  assert.equal(dot(2, 0, 0), 1);
  assert.equal(dot(4, 0, 0), 0);
  assert.equal(dot(4, 2, 0), 1);
  assert.equal(dot(7, 0, 0), 2);
  assert.equal(dot(9, 0, 0), 0);
  assert.equal(dot(12, 0, 3), 7);
  assert.equal(dot(7, 0, 20), 0);
  assert.equal(dot(12, 11, 39), 7);
  assert.equal(dot(7, 0, 40), 2);
});

test("The bitmap address combines MA, RA and the four IC32 screen sizes", () => {
  const { video, board } = display();
  assert.equal(video.bitmapAddress(0x0c00, 0, 0), 0x6000);
  assert.equal(video.bitmapAddress(0x0c00 + 23 * 32 + 4, 7, 3), 0x7727);
  for (const [size, base] of [0x4000, 0x6000, 0x3000, 0x5800].entries()) {
    board.latchOutput(size & 1 ? 12 : 4);
    board.latchOutput(size & 2 ? 13 : 5);
    assert.equal(board.screenSize(), size);
    assert.equal(video.bitmapAddress(0x0fff, 7, size), 0x7fff);
    assert.equal(video.bitmapAddress(0x1000, 0, size), base);
    assert.equal(video.bitmapAddress(0x1001, 13, size), base + 13);
  }
});

test("ULA shifts on the odd taps, fills with ones and complements only flashing entries", () => {
  const video = new BbcVideo();
  for (const [control, period] of [[0x08, 2], [0x04, 4], [0x10, 8], [0x1c, 1]] as const) {
    video.write(2, control);
    assert.equal(video.dotPeriod(), period);
    assert.equal(video.writeEdge(), Math.max(4 - period, 0));
  }
  for (let colour = 0; colour < 16; colour++) video.write(3, (colour << 4) | colour);
  for (let byte = 0; byte < 256; byte++) {
    const index = (byte >>> 7) * 8 + ((byte >>> 5) & 1) * 4 + ((byte >>> 3) & 1) * 2 + ((byte >>> 1) & 1);
    video.write(2, 8);
    assert.equal(video.bitmapColour(byte), 7 - (index & 7));
    video.write(2, 9);
    assert.equal(video.bitmapColour(byte), index >= 8 ? index - 8 : 7 - index);
    assert.equal(video.shiftPixel(byte), (2 * byte + 1) & 255);
  }
});

// Two characters per active line followed by two blanked characters.
function bitmap(lines = 1) {
  const hardware = display();
  const { crtc, video, ram } = hardware;
  [3, 2, 3, 0x11, 2, 0, 1, 1, 0, lines - 1, 32, 0, 12, 0].forEach((value, i) => crtc(i, value));
  video.write(2, 8);
  for (let i = 0; i < 16; i++) video.write(3, i * 16 + (i < 8 ? 7 : 0));
  ram.write(0x6000, 0x81);
  ram.write(0x6008, 0xff);
  return hardware;
}

test("A two-clock fetch keeps its byte across a checkpoint, even when RAM and the palette change", () => {
  const hardware = bitmap();
  const original = new BbcBitmap(hardware);
  original.tick(true);
  hardware.video.tick(true);
  const saved = original.snapshot();
  assert.equal(saved.pending, 8);
  assert.equal(saved.data, 0x81);
  hardware.ram.write(0x6000, 0);
  const replay = new BbcBitmap(hardware, JSON.parse(JSON.stringify(saved)));
  hardware.video.write(3, 0xf6); // Logical 15 changes from white to red.
  for (let tick = 2; tick <= 10; tick++) {
    const odd = !!(tick & 1);
    original.tick(odd);
    replay.tick(odd);
    hardware.video.tick(odd);
  }
  assert.deepEqual(replay.snapshot(), original.snapshot());
  const frame = replay.frame()!;
  assert.deepEqual([frame.width, frame.height], [32, 1]);
  assert.deepEqual([...frame.pixels], [7, 7, ...Array(12).fill(0), ...Array(18).fill(1)]);
  frame.pixels.fill(0);
  assert.equal(replay.frame()!.pixels[0], 7);
  assert.throws(() => new BbcBitmap(hardware, { ...saved, pending: 32 }));
  assert.throws(() => new BbcBitmap(hardware, { ...saved, scanning: null }));
  assert.throws(() => new BbcBitmap(hardware, { ...saved, data: 256 }));
});

test("A palette store changes only the remaining dots, and a CPU store follows the display fetch", () => {
  function run(address: number) {
    const base = new BbcMicro({ os: null, basic: null, dfs: null }).snapshot();
    const bbc = new BbcMicro({ os: null, basic: null, dfs: null }, {
      ...base, cpu: { ...base.cpu, pc: 0x200, a: 0xf6 }, video: bitmap().video.snapshot(),
    });
    const ram = bbc.machine.ram;
    [0x8d, address & 255, address >> 8, 0xea, 0xea, 0xea].forEach((byte, i) => ram.write(0x200 + i, byte));
    bbc.runUntil(10);
    return bbc.bitmap.frame()!.pixels.slice(16);
  }
  assert.deepEqual([...run(0xfe21)], [...Array(10).fill(7), ...Array(6).fill(1)]);
  assert.deepEqual([...run(0x6008)], Array(16).fill(7));
});

test("One field retains different dot periods above and below the mode switch, with blank gap lines", () => {
  const hardware = bitmap(10), beam = new BbcBitmap(hardware);
  for (let i = 0; i < 8; i++) hardware.ram.write(0x6000 + i, 0x80);
  for (let tick = 1; tick <= 82; tick++) {
    if (tick === 9) hardware.video.write(2, 4);
    beam.tick(!!(tick & 1));
    hardware.video.tick(!!(tick & 1));
  }
  const { width, pixels } = beam.frame()!;
  assert.deepEqual([...pixels.slice(0, 5)], [7, 7, 0, 0, 0]);
  assert.deepEqual([...pixels.slice(width, width + 5)], [7, 7, 7, 7, 0]);
  assert.ok(pixels.slice(8 * width).every(dot => dot === 0));
});
