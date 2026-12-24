import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";
import { setGameBoyButtons, stepGameBoy } from "../../../src/machines/sm83/runtime.js";
import { bankedImage, sha256, verifyCartridge } from "./cartridge.js";

test("MBC3 replaces all seven ROM bits together and keeps the lower window fixed", async () => {
  const cartridge = await verifyCartridge(bankedImage(6, 0, 0x11));
  const { memory } = createSm83GameBoy({ cartridge });
  for (let bank = 0; bank <= 255; bank++) {
    memory.write(0x3fff, bank);
    assert.equal(memory.read(0x3fff), 0);
    assert.equal(memory.read(0x4000), (bank & 0x7f) || 1);
  }
  memory.write(0, 0x0a);
  assert.equal(memory.read(0xa000), 0xff);

  const smaller = createSm83GameBoy({ cartridge: await verifyCartridge(bankedImage(5, 2, 0x12)) });
  smaller.memory.write(0x2000, 0x40);
  assert.equal(smaller.memory.read(0x4000), 0); // Drop the unconnected line after translating zero.
  smaller.memory.write(0x2000, 0x80);
  assert.equal(smaller.memory.read(0x4000), 1);
  assert.throws(() => smaller.cartridge.batteryBytes(), /no battery/);
});

test("MBC3 checkpoints retain both selectors and the gate, battery files retain only RAM", async () => {
  const cartridge = await verifyCartridge(bankedImage(6, 3, 0x13));
  const machine = createSm83GameBoy({ cartridge });
  const { memory } = machine;
  memory.write(0x1fff, 0xfa);
  for (let bank = 0; bank < 4; bank++) {
    memory.write(0x4000, bank);
    memory.write(0xbfff, bank + 10);
    memory.write(0x2000, 0x20 * bank);
    assert.equal(memory.read(0xbfff), bank + 10);
  }
  memory.write(0x5fff, 0xfe);
  memory.write(0x6000, 0);
  memory.write(0x7fff, 1);
  assert.equal(memory.read(0x4000), 0x60);
  assert.equal(memory.read(0xbfff), 12);
  const saved = machine.snapshot();
  memory.write(0, 0);
  memory.write(0xbfff, 0);
  assert.equal(memory.read(0xbfff), 0xff);
  const restored = createSm83GameBoy({ cartridge }, saved);
  assert.deepEqual(restored.cartridge.banks, { lower: 0, upper: 0x60, ram: 2 });
  assert.equal(restored.memory.read(0xbfff), 12);

  const cold = createSm83GameBoy({ cartridge });
  cold.cartridge.loadBattery(machine.cartridge.batteryBytes());
  assert.deepEqual(cold.cartridge.banks, { lower: 0, upper: 1, ram: 0 });
  assert.equal(cold.memory.read(0xbfff), 0xff);
  cold.memory.write(0, 0x0a);
  for (let bank = 0; bank < 4; bank++) {
    cold.memory.write(0x4000, bank);
    assert.equal(cold.memory.read(0xbfff), bank + 10);
  }
  for (const controller of [{ ramg: 10, romb: 128, ramb: 0 }, { ramg: 10, romb: 1, ramb: 4 },
    { ramg: 10, bank1: 1, bank2: 2, mode: false }]) {
    const bad = { ...saved, cartridge: { ...saved.cartridge, controller } };
    assert.throws(() => createSm83GameBoy({ cartridge }, bad), /mbc3/i);
  }
});

test("only clockless MBC3 boards with matching RAM fit the socket", async () => {
  for (const type of [0x0f, 0x10]) await assert.rejects(verifyCartridge(bankedImage(5, 3, type)), /clock/);
  for (const [type, ram] of [[0x11, 3], [0x12, 0], [0x13, 0], [0x13, 5]] as const) {
    await assert.rejects(verifyCartridge(bankedImage(5, ram, type)), /RAM size/);
  }
});

const diagnostics = process.env.GAME_BOY_MBC3;

// Both diagnostics also probe the larger MBC30. Fit their first 128 banks
// to a standard board, changing only the capacity bytes in the header.
async function diagnostic(name: string, digest: string) {
  const file = readFileSync(join(diagnostics!, name));
  assert.equal(sha256(file), digest);
  const bytes = file.subarray(0, 0x200000);
  bytes[0x148] = 6;
  if (bytes[0x149]) bytes[0x149] = 3;
  const machine = createSm83GameBoy({ cartridge: await verifyCartridge(bytes) });
  return {
    advance(frames: number, pressA = false) {
      setGameBoyButtons(machine, pressA ? ["A"] : []);
      const end = machine.chip.frame() + frames;
      while (machine.chip.frame() < end) {
        if (machine.clock.ticks > 60_000_000) assert.fail("Missed VBlank");
        stepGameBoy(machine);
      }
    },
    tile(x: number, y: number) { return machine.video.read(0x1800 + y * 32 + x); },
  };
}

test("mbc3-tester recognises ROM banks 1–127 and rejects 128–255", { skip: !diagnostics }, async () => {
  const board = await diagnostic("mbc3-tester.gb", "0d8e975612715b58997b51d54ae832508e0cd9139fe8bc765552d9c0e21f5583");
  board.advance(65);
  for (let bank = 1; bank <= 255; bank++) {
    const index = bank - 1;
    assert.equal(board.tile(1 + index % 16, 2 + (index >>> 4)), bank < 128 ? 0x25 : 0x26, `bank ${bank}`);
  }
});

test("ZoomTen reports standard MBC3 ROM and SRAM capacity", { skip: !diagnostics }, async () => {
  const board = await diagnostic("MBC3_Test.gbc", "e93656e7836cf72d43bc34ead33d99bc1fdfe41b57f8f066d9f94a684f83b326");
  const title = () => String.fromCharCode(...Array.from({ length: 20 }, (_, i) => board.tile(i, 0))).trim();
  board.advance(300);
  assert.equal(title(), "MBC3 ROM OK!");
  board.advance(6, true);
  board.advance(450);
  assert.equal(title(), "MBC3 SRAM OK!");
});
