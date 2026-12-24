import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Mbc3Rtc } from "../../../src/components/devices/generated/mbc3-rtc.js";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";
import { DmgCartridge } from "../../../src/machines/sm83/cartridge.js";
import { renderGameBoyScreen } from "../../../src/machines/sm83/display.js";
import { setGameBoyButtons, stepGameBoy } from "../../../src/machines/sm83/runtime.js";
import { bankedImage, sha256, verifyCartridge } from "./cartridge.js";

test("the RTC shares the RAM gate and captures all counters only on the 00,01 command", async () => {
  const image = await verifyCartridge(bankedImage(2, 3, 0x10));
  const board = new DmgCartridge(image);
  board.write(0, 0x0a);
  board.write(0xa000, 42);
  board.write(0x5fff, 8);
  assert.deepEqual(board.banks, { lower: 0, upper: 1, rtc: 8 });
  board.write(0xbfff, 59);
  board.write(0x4000, 9);
  board.write(0xa001, 17);
  board.write(0x6000, 0);
  board.write(0x6000, 2);
  board.write(0x6000, 1);
  assert.equal(board.read(0xa000), 0);
  board.write(0x7fff, 0);
  const resumed = new DmgCartridge(image, board.snapshot());
  resumed.write(0x6000, 1);
  assert.equal(resumed.read(0xbfff), 17);
  resumed.write(0x4000, 8);
  resumed.write(0xa000, 3);
  assert.equal(resumed.read(0xa000), 59);
  resumed.write(0x1fff, 0);
  resumed.write(0xa000, 5);
  assert.equal(resumed.read(0xa000), "bus-error");
  assert.equal(resumed.inspect(0xa000), 59);
  assert.equal(resumed.clock!.live[0], 3);
  resumed.write(0, 0x1a);
  for (const selector of [4, 7, 13, 15]) {
    resumed.write(0x4000, selector);
    resumed.write(0xa000, 55);
    assert.equal(resumed.read(0xa000), "bus-error");
  }
  resumed.write(0x4000, 0);
  assert.equal(resumed.read(0xa000), 42);
});

test("CPU HALT runs the timer, RTC halt freezes it, and checkpoints preserve the fractional second", async () => {
  const rom = bankedImage(0, 0, 0x0f);
  rom[0x100] = 0x76;
  const cartridge = await verifyCartridge(rom);
  const first = createSm83GameBoy({ cartridge });
  const board = first.cartridge;
  board.write(0, 10);
  board.write(0x4000, 12);
  for (let i = 0; i < 10; i++) stepGameBoy(first);
  assert.equal(board.clock!.phase, 10);
  board.write(0xa000, 64);
  stepGameBoy(first);
  assert.equal(board.clock!.phase, 10);
  board.write(0xa000, 0);
  const saved = first.snapshot();
  const second = createSm83GameBoy({ cartridge }, saved);
  for (let i = 0; i < 100; i++) {
    stepGameBoy(first);
    stepGameBoy(second);
  }
  assert.equal(board.clock!.phase, 110);
  assert.deepEqual(second.cartridge.clock, board.clock);
  board.write(0x4000, 8);
  board.write(0xa000, 0xff);
  assert.equal(board.clock!.phase, 0);
  assert.equal(board.clock!.live[0], 63);
  const bad = { ...board.snapshot(), clock: { ...board.clock!, phase: 1_048_576 } };
  assert.throws(() => new DmgCartridge(cartridge, bad), /Invalid mbc3-rtc/);
});

test("offline elapsed time carries through midnight and the nine-bit day wraps with sticky overflow", async () => {
  const image = await verifyCartridge(bankedImage(0, 0, 0x0f));
  const board = new DmgCartridge(image);
  board.write(0, 10);
  [59, 59, 23, 255, 1].forEach((value, i) => {
    board.write(0x4000, 8 + i);
    board.write(0xa000, value);
  });
  board.write(0x6000, 0);
  board.write(0x6000, 1);
  const stamp = 5_000_000_000;
  const bytes = board.batteryBytes(stamp);
  assert.equal(bytes.length, 48);
  assert.equal(new DataView(bytes.buffer).getBigUint64(40, true), BigInt(stamp));
  const cold = new DmgCartridge(image);
  cold.loadBattery(bytes, stamp - 1);
  assert.deepEqual(cold.clock!.live, [59, 59, 23, 255, 1]);
  cold.loadBattery(bytes, stamp + 1);
  assert.deepEqual(cold.clock!.live, [0, 0, 0, 0, 128]);
  assert.deepEqual(cold.clock!.capture, [59, 59, 23, 255, 1]);
  cold.loadBattery(cold.batteryBytes(stamp), stamp + 770 * 86400 + 3661);
  assert.deepEqual(cold.clock!.live, [1, 1, 1, 2, 129]);
  board.write(0xa000, 0x41);
  cold.loadBattery(board.batteryBytes(stamp), stamp + 86400);
  assert.deepEqual(cold.clock!.live, [59, 59, 23, 255, 65]);
});

test("an invalid high counter wraps without cascading", () => {
  const clock = new Mbc3Rtc();
  [63, 63, 31, 255, 1].forEach((byte, i) => clock.write(i, byte));
  clock.advance(0, 0, 0, 1);
  assert.deepEqual(clock.snapshot().live, [0, 63, 31, 255, 1]);
  clock.advance(0, 1, 1, 0);
  assert.deepEqual(clock.snapshot().live, [0, 0, 0, 255, 1]);
});

const root = process.env.GAME_BOY_RTC;
async function diagnostic(path: string, digest: string) {
  const bytes = readFileSync(join(root!, path));
  assert.equal(sha256(bytes), digest);
  const machine = createSm83GameBoy({ cartridge: await verifyCartridge(bytes) });
  function advance(frames: number, button?: "Down" | "A") {
    setGameBoyButtons(machine, button ? [button] : []);
    const end = machine.chip.frame() + frames;
    while (machine.chip.frame() < end) {
      if (machine.clock.ticks > 130_000_000) assert.fail("Missed VBlank");
      stepGameBoy(machine);
    }
  }
  return { machine, advance };
}

// DMG reference PNGs in c-sp v7.0, converted from grey levels 255/170/85/0 to shades 0/1/2/3.
for (const [name, down, frames, expected] of [
  ["basic", 0, 800, "9c58547a0feb4a07bd6f11b0da0e252881a22876e24d3b21bf81665be330ddff"],
  ["range", 1, 500, "3309352080449a6d3951f36d602b7874dbb543db69a3d9b669d6838bbb8a0cb3"],
  ["sub-second writes", 2, 1600, "eaab002afdaf570543708da4cc0d18f5333a16362d0e58012181b9a31cebcdc2"],
] as const) {
  test(`rtc3test matches the complete ${name} result screen`, { skip: !root }, async () => {
    const { machine, advance } = await diagnostic("rtc3test/rtc3test.gb",
      "a271013fb37ea1d927b854798401320b220d57abb3ca77f3d318ceb8a9def30d");
    advance(70);
    for (let i = 0; i < down; i++) {
      advance(6, "Down");
      advance(6);
    }
    advance(6, "A");
    advance(frames);
    assert.equal(sha256(renderGameBoyScreen(machine)), expected);
  });
}

test("Mealybug MBC3 RTC reports Passed", { skip: !root }, async () => {
  const { machine, advance } = await diagnostic("mealybug-tearoom-tests/mbc/mbc3_rtc.gb",
    "6cde433ad6464a553b7bdba77f0f101b447d8c5cfa614302692174415ce77915");
  advance(100);
  const result = Array.from({ length: 6 }, (_, i) => machine.video.read(0x1800 + 14 * 32 + i));
  assert.equal(String.fromCharCode(...result), "Passed");
});
