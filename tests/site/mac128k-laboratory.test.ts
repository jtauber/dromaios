import assert from "node:assert/strict";
import { test } from "node:test";
import { create68000Mac128k } from "../../src/machines/generated/68000/mac-128k.js";
import { restoreMac128k } from "../../src/machines/68000/mac-128k/checkpoint.js";
import { Mac400kDisk } from "../../src/components/devices/mac-400k-disk.js";
import { advanceMacPointer, checkPointer, idlePointer, queueMacButton } from "../../site/interactive/mac128k-pointer.js";
import { readMacDisk } from "../../site/interactive/mac128k-session.js";
import { localMediaStorage } from "../../site/interactive/rom-storage.js";
import { memoryStorage } from "../helpers/browser-storage.js";

test("rapid double-click edges survive a checkpoint between guest samples", () => {
  const board = create68000Mac128k({ firmware: null }), pointer = idlePointer();
  const point = { x: 15, y: 30 };
  board.ram.write(0x833, point.x); board.ram.write(0x831, point.y);
  board.ram.write(0x172, 0x80);
  for (const down of [true, false, true, false]) queueMacButton(pointer, point, down);
  advanceMacPointer(board, pointer, 0);
  for (let frame = 0; frame < 5; frame++) advanceMacPointer(board, pointer, 0);
  assert.equal(pointer.edges.length, 4, "hold the first press until the ROM has sampled it");
  const saved = structuredClone(pointer);
  checkPointer(saved);
  const resumed = restoreMac128k(null, board.snapshot());
  for (const down of [true, false, true, false]) {
    assert.equal(resumed.via.snapshot().button_down, down);
    resumed.ram.write(0x172, down ? 0 : 0x80);
    while (saved.hold) advanceMacPointer(resumed, saved, 0);
    advanceMacPointer(resumed, saved, 0);
  }
  assert.deepEqual(saved.edges, []);
  assert.equal(saved.hold, 0);
  assert.equal(pointer.edges.length, 4);
  assert.throws(() => checkPointer({ ...saved, hold: 1 }));
});

test("the browser remembers every byte of a 400 KiB disk and rechecks the size on reload", async () => {
  const storage = memoryStorage();
  const files = localMediaStorage(() => storage, "disk", Mac400kDisk.size, readMacDisk);
  const bytes = Uint8Array.from({ length: Mac400kDisk.size }, (_, i) => (i ^ (i >> 9)) & 255);
  const file = { name: "test.img", size: bytes.length, async arrayBuffer() { return bytes.buffer; } };
  const prepared = await files.prepare(file);
  files.remember(prepared.stored);
  assert.deepEqual(await files.restore(), { name: file.name, bytes });
  await assert.rejects(files.prepare({ ...file, size: 400 }), /400 KiB/);
  storage.setItem("disk", JSON.stringify({ name: file.name, base64: "AABB" }));
  await assert.rejects(files.restore(), /400 KiB/);
});
