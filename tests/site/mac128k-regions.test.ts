import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectMacRegions } from "../../site/interactive/mac128k-regions.js";
import { create68000Mac128k } from "../../src/machines/generated/68000/mac-128k.js";

function drawingPort() {
  const board = create68000Mac128k({ firmware: null });
  const words = (address: number, ...values: number[]) => {
    for (const value of values) {
      board.ram.write(address++, (value >>> 8) & 255);
      board.ram.write(address++, value & 255);
    }
  };
  const pointer = (at: number, value: number) => words(at, value >>> 16, value);
  const port = 0x3000, clip = 0x5000;
  pointer(0x904, 0x2000); pointer(0x2000, 0x2004); pointer(0x2004, port);
  pointer(port + 2, board.via.screenBase());
  words(port + 6, 64, -10, -20, 332, 492);
  pointer(port + 24, 0x2100); pointer(0x2100, 0x4000);
  words(0x4000, 10, -10, -20, 332, 492);
  pointer(port + 28, 0x2104); pointer(0x2104, 0xa0025000); // Tagged pointer into a RAM mirror.
  const inspect = (x: number, y: number) => inspectMacRegions(board, undefined, { x, y });
  assert.equal(inspect(0, 0).port, undefined, "ROM covers CurA5 at power-on");
  board.via.write(3, 0x10); board.via.write(1, 0);
  return { board, port, clip, words, pointer, inspect };
}

test("QuickDraw converts screen to port coordinates and decodes differential edges around a hole", () => {
  const { board, port, clip, words, pointer, inspect } = drawingPort();
  const end = 0x7fff;
  // A 12 × 6 rectangle with a 4 × 2 hole. The bitmap origin is (-20,-10).
  words(clip, 44, -3, -6, 3, 6, -3, -6, 6, end, -1, -2, 2, end, 1, -2, 2, end, 3, -6, 6, end, end);
  assert.deepEqual(inspect(0, 0).rows.find(row => row.name === "Clip")?.screenInversions,
    [[7, 14, 13, 26], [9, 18, 13, 22], [11, 18, 13, 22]], "screen-space inversions reopen the band below the hole");
  const before = board.snapshot();
  for (let y = -4; y <= 3; y++) {
    for (let x = -7; x <= 6; x++) {
      const expected = x >= -6 && x < 6 && y >= -3 && y < 3 && !(x >= -2 && x < 2 && y >= -1 && y < 1);
      const result = inspect(20 + x, 10 + y);
      assert.equal(result.inside, expected, 'local dot (' + x + ',' + y + ')');
      assert.equal(result.rows.find(row => row.name === "Clip")?.address, clip);
    }
  }
  assert.deepEqual(board.snapshot(), before);
  pointer(0x2104, 0x5100); words(0x5100, 10, -1, -1, 0, 0);
  assert.equal(inspect(19, 9).inside, true, "the inspector follows a relocated rectangular region");
  assert.equal(inspect(20, 10).inside, false);
  words(0x5100, 10, 0, 0, 0, 0);
  assert.equal(inspect(20, 10).inside, false, "empty rectangle");
  assert.deepEqual(inspect(20, 10).rows.find(row => row.name === "Clip")?.screenInversions, []);
  pointer(port + 2, 0x6000);
  assert.equal(inspect(19, 9).inside, undefined, "offscreen coordinates cannot identify a screen dot");
  assert.equal(inspect(19, 9).rows.find(row => row.name === "Visible")?.screenInversions, undefined);
});

test("incomplete or malformed QuickDraw shapes and non-RAM handles have unknown membership", () => {
  const { board, port, clip, words, pointer, inspect } = drawingPort();
  const end = 0x7fff;
  const malformed = [
    [0], [9], [11], [0xfffe], // Invalid size.
    [20, 0, 0, 2, 2, 0, 0, 2, end, end], // Active edges never close.
    [24, 0, 0, 2, 2, 0, 0, end, 2, 0, end, end], // Odd number of inversions per row.
    [28, 0, 0, 2, 2, 0, 2, 0, end, 2, 0, 2, end, end], // Edges out of order.
    [26, 0, 0, 2, 2, 0, 0, 2, end, 2, 0, 2, end], // Missing final sentinel.
  ];
  for (const values of malformed) {
    words(clip, ...values);
    const result = inspect(20, 10);
    assert.equal(result.inside, undefined);
    assert.equal(result.rows.find(row => row.name === "Clip")?.screenInversions, undefined);
  }
  for (const bad of [0, 0x400000, 0x9ffff8, 0x1fffe, clip + 1]) {
    pointer(port + 28, bad);
    const before = board.snapshot();
    assert.equal(inspect(20, 10).rows.find(row => row.name === "Clip")?.address, undefined);
    assert.deepEqual(board.snapshot(), before);
  }
});
