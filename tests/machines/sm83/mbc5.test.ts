import assert from "node:assert/strict";
import { test } from "node:test";
import { DmgCartridge } from "../../../src/machines/sm83/cartridge.js";
import { bankedImage, verifyCartridge } from "./cartridge.js";

test("MBC5 replaces either half of the nine-bit bank number without disturbing the other", async () => {
  const bytes = bankedImage(8, 0, 0x19);
  bytes[0x400000] = 0x42;
  bytes[0x7fffff] = 0xab;
  const board = new DmgCartridge(await verifyCartridge(bytes));
  assert.deepEqual(board.banks, { lower: 0, upper: 1 });
  board.write(0x2fff, 0);
  assert.equal(board.romOffset(0x4000), 0);
  board.write(0x3000, 0xff);
  assert.equal(board.read(0x4000), 0x42);
  board.write(0x2000, 0xff);
  assert.equal(board.read(0x7fff), 0xab);
  assert.equal(board.read(0x3fff), 0);
  board.write(0x3fff, 0xfe);
  board.write(0x6000, 1);
  board.write(0x7fff, 0);
  assert.deepEqual(board.banks, { lower: 0, upper: 0xff });
  assert.equal(board.romOffset(0x7fff), 0x3fffff);
  assert.equal(board.motor, undefined);
});

test("MBC5 keeps sixteen RAM banks independent of ROM and protects them across power cycles", async () => {
  const image = await verifyCartridge(bankedImage(1, 4, 0x1b));
  const board = new DmgCartridge(image);
  board.write(0x1fff, 0xfa);
  for (let bank = 0; bank < 16; bank++) {
    board.write(0x5fff, 0xf0 | bank);
    board.write(0xbfff, bank + 1);
  }
  board.write(0, 0x0b);
  board.write(0xbfff, 0xff);
  assert.equal(board.read(0xbfff), "bus-error");
  assert.equal(board.inspect(0xbfff), 16);
  board.write(0x3000, 1);
  board.write(0x2000, 0xff);
  assert.deepEqual(board.banks, { lower: 0, upper: 3, ram: 15 });
  assert.equal(board.ramOffset(0xbfff), 0x1ffff);
  const bytes = board.batteryBytes();
  assert.equal(bytes.length, 0x20000);
  const fresh = new DmgCartridge(image);
  fresh.loadBattery(bytes);
  assert.deepEqual(fresh.banks, { lower: 0, upper: 1, ram: 0 });
  assert.equal(fresh.ramEnabled, false);
  fresh.write(0, 0x0a);
  for (let bank = 0; bank < 16; bank++) {
    fresh.write(0x4000, bank);
    assert.equal(fresh.read(0xbfff), bank + 1);
  }
});

test("rumble boards route bit three to the motor even with RAM disabled or absent", async () => {
  for (const type of [0x1c, 0x1d, 0x1e]) {
    const image = await verifyCartridge(bankedImage(1, type === 0x1c ? 0 : 5, type));
    const board = new DmgCartridge(image);
    assert.equal(board.motor, false);
    assert.equal(image.battery, type === 0x1e);
    board.write(0x4000, 0x0f);
    assert.equal(board.motor, true);
    assert.equal(board.banks?.ram, type === 0x1c ? undefined : 7);
    const copy = new DmgCartridge(image, board.snapshot());
    assert.equal(copy.motor, true);
    copy.write(0x4000, 7);
    assert.equal(copy.motor, false);
    assert.deepEqual(copy.banks, board.banks);
  }
});

test("MBC5 rejects impossible board sizes and invalid checkpoint latches", async () => {
  for (const [type, ram] of [[0x19, 2], [0x1b, 0], [0x1e, 4], [0x1a, 6], [0x13, 5]] as const) {
    await assert.rejects(verifyCartridge(bankedImage(1, ram, type)), /RAM size/);
  }
  const bytes = bankedImage(1, 2, 0x1a);
  const image = await verifyCartridge(bytes);
  assert.equal(image.battery, false);
  const state = new DmgCartridge(image).snapshot();
  for (const bad of [{ romb1: 2 }, { ramg: 16 }, { ramb: 16 }]) {
    const controller = { romb0: 0, romb1: 0, ramg: 0, ramb: 0, ...bad };
    assert.throws(() => new DmgCartridge(image, { ...state, controller }), /Invalid mbc5/);
  }
  for (const type of [1, 0x11, 0x19]) {
    bytes.set([type, type === 0x19 ? 9 : 7, 0], 0x147);
    await assert.rejects(verifyCartridge(bytes), /ROM size/);
  }
});
