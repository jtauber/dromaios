import assert from "node:assert/strict";
import { test } from "node:test";
import { DmgCartridge } from "../../../src/machines/sm83/cartridge.js";
import { bankedImage, verifyCartridge } from "./cartridge.js";

test("MBC2 decodes A8 on both sides of $2000 and ignores writes above $3FFF", async () => {
  const board = new DmgCartridge(await verifyCartridge(bankedImage(3, 0, 5)));
  assert.deepEqual(board.banks, { lower: 0, upper: 1, ram: 0 });
  board.write(0x2000, 0xfa);
  assert.equal(board.ramEnabled, true);
  board.write(0x01ff, 0xff);
  assert.equal(board.banks!.upper, 15);
  assert.equal(board.read(0x4000), 15);
  board.write(0x4000, 0);
  board.write(0x7fff, 2);
  assert.equal(board.ramEnabled, true);
  assert.equal(board.read(0x7fff), 15);
  board.write(0x3fff, 0xf0);
  assert.equal(board.read(0x4000), 1);
  assert.equal(board.read(0x3fff), 0);
  assert.throws(() => board.batteryBytes(), /no battery/);

  const small = new DmgCartridge(await verifyCartridge(bankedImage(1, 0, 5)));
  small.write(0x2100, 4); // Bank zero translation precedes masking the disconnected lines.
  assert.equal(small.read(0x4000), 0);
  await assert.rejects(verifyCartridge(bankedImage(4, 0, 5)), /ROM size/);
  await assert.rejects(verifyCartridge(bankedImage(3, 2, 6)), /RAM size/);
});

test("MBC2 checkpoints retain one set of 512 cells behind all sixteen mirrors", async () => {
  const image = await verifyCartridge(bankedImage(3, 0, 5));
  const board = new DmgCartridge(image);
  board.write(0, 10);
  board.write(0x2100, 7);
  board.write(0xa000, 0x53);
  board.write(0xbfff, 0x27);
  board.write(0xa200, 0xe3);
  assert.equal(board.revision, 2);
  const state = board.snapshot();
  board.write(0xbe00, 0);
  const restored = new DmgCartridge(image, state);
  assert.equal(restored.read(0x4000), 7);
  for (let base = 0xa000; base < 0xc000; base += 512) {
    assert.equal(restored.ramOffset(base), 0);
    assert.equal(restored.read(base), 0xf3);
    assert.equal(restored.read(base + 511), 0xf7);
  }
  restored.write(0x3eff, 0);
  restored.write(0xa000, 1);
  assert.equal(restored.read(0xa000), "bus-error");
  assert.equal(restored.inspect(0xa000), 0xf3);
  const bad = structuredClone(state);
  assert.ok(bad.controller && "cells" in bad.controller);
  Object.assign(bad.controller.cells, { 511: 16 });
  assert.throws(() => new DmgCartridge(image, bad), RangeError);
});

test("MBC2 imports the low nibble of each save byte and powers up with RAM protected", async () => {
  const image = await verifyCartridge(bankedImage(1, 0, 6));
  assert.equal(image.ramBytes, 256);
  assert.equal(image.saveBytes, 512);
  const board = new DmgCartridge(image);
  assert.throws(() => board.loadBattery(new Uint8Array(256)), /size/);
  const raw = Uint8Array.from({ length: 512 }, (_, i) => (i * 13 + (i >>> 8)) & 0xff);
  board.loadBattery(raw);
  assert.equal(board.ramEnabled, false);
  assert.deepEqual(board.batteryBytes(), raw.map(value => value & 15));
  board.write(0, 10);
  for (const [i, byte] of raw.entries()) assert.equal(board.read(0xbe00 + i), 0xf0 | byte);
});
