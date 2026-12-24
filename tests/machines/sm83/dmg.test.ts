import assert from "node:assert/strict";
import { test } from "node:test";
import { Dmg } from "../../../src/components/devices/generated/dmg.js";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";

function advance(chip: Dmg, clocks: number) {
  for (let elapsed = 0; elapsed < clocks; elapsed += 4) chip.tick();
}

test("DMG counts falling edges from all four divider taps and from DIV and TAC writes", () => {
  for (const [tap, period] of [1024, 16, 64, 256].entries()) {
    const chip = new Dmg();
    assert.equal(chip.read(4), 0xab);
    chip.write(4, 0xff);
    chip.write(7, 4 | tap);
    advance(chip, period - 4);
    assert.equal(chip.read(5), 0);
    chip.tick();
    assert.equal(chip.read(5), 1);
    advance(chip, period / 2);
    chip.write(4, 0);
    assert.equal(chip.read(5), 2);
    advance(chip, period / 2);
    chip.write(7, 0);
    assert.equal(chip.read(5), 3);
    assert.equal(chip.read(7), 0xf8);
  }
});

test("DMG timer writes before and during reload have different effects, including after restore", () => {
  const chip = new Dmg();
  chip.write(5, 0xff);
  chip.write(6, 0x37);
  chip.write(7, 5);
  advance(chip, 16);
  assert.equal(chip.read(5), 0);
  assert.equal(chip.read(15), 0xe1);
  const cancel = new Dmg(chip.snapshot());
  cancel.write(5, 0x12);
  cancel.tick();
  assert.equal(cancel.read(5), 0x12);
  assert.equal(cancel.read(15), 0xe1);

  chip.tick();
  assert.equal(chip.read(15), 0xe5);
  chip.write(5, 0x12);
  assert.equal(chip.read(5), 0x37);
  chip.write(6, 0x42);
  assert.equal(chip.read(5), 0x42);
  chip.tick();
  chip.write(5, 0x12);
  assert.equal(chip.read(5), 0x12);
});

test("DMG releases video memory in HBlank and requests VBlank once per 70,224 clocks", () => {
  const { chip, memory } = createSm83GameBoy({ cartridge: null });
  memory.write(0xff0f, 0);
  assert.equal(chip.mode(), 2);
  assert.equal(memory.read(0xfe00), 0xff);
  memory.write(0x8000, 0x55);
  advance(chip, 80);
  assert.equal(chip.mode(), 3);
  assert.equal(memory.read(0x8000), 0xff);
  memory.write(0x8000, 0);
  memory.write(0xfe00, 0x42);
  advance(chip, 172);
  assert.equal(chip.mode(), 0);
  assert.equal(memory.read(0x8000), 0x55);
  assert.equal(memory.read(0xfe00), 0);
  memory.write(0xfe00, 0x42);
  advance(chip, 204);
  assert.deepEqual([chip.ly(), chip.mode()], [1, 2]);
  advance(chip, 143 * 456 - 4);
  assert.equal(memory.read(0xff0f), 0xe0);
  chip.tick();
  assert.equal(memory.read(0xff0f), 0xe1);
  assert.deepEqual([chip.ly(), chip.mode()], [144, 1]);
  assert.equal(memory.read(0xfe00), 0x42);
  memory.write(0xff0f, 0);
  advance(chip, 9 * 456);
  assert.equal(chip.ly(), 153);
  chip.tick();
  assert.deepEqual([chip.ly(), chip.mode()], [0, 1]);
  advance(chip, 452);
  assert.deepEqual([chip.ly(), chip.mode()], [0, 2]);
  assert.equal(memory.read(0xff0f), 0xe0);
});

test("DMG STAT sources share an interrupt edge and LCD shutdown holds the comparison", () => {
  const chip = new Dmg();
  chip.write(15, 0);
  chip.write(0x41, 0x60); // LY=LYC and mode 2 both hold the line high.
  assert.equal(chip.read(15), 0xe2);
  chip.write(15, 0);
  advance(chip, 80);
  assert.equal(chip.statLine(), true);
  assert.equal(chip.read(15), 0xe0);
  chip.write(0x45, 1);
  assert.equal(chip.statLine(), false);
  advance(chip, 376);
  assert.equal(chip.read(15), 0xe2);
  chip.write(0x40, 0);
  chip.write(15, 0);
  chip.write(0x45, 2);
  advance(chip, 456);
  assert.deepEqual([chip.ly(), chip.mode(), chip.read(0x41)], [0, 0, 0xe4]);
  chip.write(0x40, 0x91);
  assert.equal(chip.read(0x41), 0xe0);
  assert.equal(chip.read(15), 0xe0);
  advance(chip, 80);
  assert.equal(chip.mode(), 3);
  assert.throws(() => new Dmg({ ...chip.snapshot(), dot: 456 }), /Invalid dmg/);
});
