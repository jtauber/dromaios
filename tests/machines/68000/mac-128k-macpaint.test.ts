import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderMac128kScreen } from "../../../src/machines/68000/mac-128k/board.js";
import { advance, bootToFinder, click, drag, reach } from "./mac-128k-lab.js";
import { nameAt } from "./mac-128k-mfs.js";
import { macSession, originalFirmware, sha256 } from "./mac-128k-session.js";

const diskPath = process.env.MAC128_MACPAINT_DISK;

test("Finder launches MacPaint and a pencil drag changes exactly 17 pixels on the page and screen", {
  skip: !(process.env.MAC128_ROM && diskPath) && "Set MAC128_ROM and MAC128_MACPAINT_DISK to the original ROM and Write/Paint image.",
}, async () => {
  const image = readFileSync(diskPath!);
  assert.equal(sha256(image), "3e84410645da6251d2a96f1f76bc170b40015a95cbd277f84b5f62393ad400c0");
  assert.equal(nameAt(image, 0x8ae), "MacPaint");
  assert.equal(image.toString("ascii", 0x8b0, 0x8b8), "APPLMPNT");
  const lab = bootToFinder(await originalFirmware(), "write-paint.img", image, { writable: true });
  const board = lab.board!;
  const { bytes, word, long, pascalString } = macSession(board);
  assert.equal(pascalString(0x910), "Finder"); // CurApName
  advance(lab, 400_000);
  click(lab, 471, 45, 2); // Open Write/Paint.
  advance(lab, 2_000_000);
  click(lab, 109, 87, 2); // Open its MacPaint application.
  reach(lab, 0xaf4a, 25_000_000); // MacPaint calls GetNextEvent after setting up the document.
  assert.equal(pascalString(0x910), "MacPaint");
  assert.equal(word(0xaf4a), 0xad70);
  click(lab, 54, 105); // Pencil, right of the paintbrush.
  advance(lab, 600_000);

  const width = 416, height = 240;
  const bitmap = 0x16af6; // QuickDraw BitMap for the visible part of the page on this boot.
  const base = long(bitmap), stride = word(bitmap + 4);
  assert.deepEqual([stride, ...[6, 8, 10, 12].map(offset => word(bitmap + offset))],
    [52, 120, 80, 360, 496], "rowBytes and page bounds (top, left, bottom, right)");
  function paperOnScreen() {
    lab.pointer.target = { x: 72, y: 24 }; // Keep the software cursor outside the paper in both samples.
    advance(lab, 600_000);
    const frame = renderMac128kScreen(board);
    return Buffer.concat(Array.from({ length: height }, (_, y) => {
      const start = (48 + y) * 512 + 80;
      return frame.subarray(start, start + width);
    }));
  }
  const expectedScreen = Buffer.alloc(width * height, 255);
  const expectedBits = Buffer.alloc(stride * height);
  assert.deepEqual(paperOnScreen(), expectedScreen);
  assert.deepEqual(bytes(base, expectedBits.length), expectedBits);

  drag(lab, 144, 112, 160, 112);
  expectedScreen.fill(0, 64 * width + 64, 64 * width + 81);
  assert.deepEqual(paperOnScreen(), expectedScreen, "inclusive pencil endpoints and every surrounding pixel");
  expectedBits.set([0xff, 0xff, 0x80], 64 * stride + 8);
  assert.deepEqual(bytes(base, expectedBits.length), expectedBits, "the same stroke in MacPaint's working bitmap");
});
