import assert from "node:assert/strict";
import { test } from "node:test";
import { create6502BbcMicro } from "../../../src/machines/generated/6502/bbc-micro.js";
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
