import assert from "node:assert/strict";
import { test } from "node:test";
import { DmgSound } from "../../../src/components/devices/generated/dmg-sound.js";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";
import { stepGameBoy } from "../../../src/machines/sm83/runtime.js";
import { program } from "./cartridge.js";

function powered() {
  const sound = new DmgSound();
  sound.write(0x16, 0);
  sound.write(0x16, 0x80);
  return sound;
}

function advance(sound: DmgSound, cycles: number) {
  for (let i = 0; i < cycles; i++) sound.tick(false);
}

function edges(sound: DmgSound, count: number) {
  for (let i = 0; i < count; i++) { sound.tick(true); sound.tick(false); }
}

test("DMG sound power gates the ports but preserves wave RAM and accepts length writes", () => {
  const sound = new DmgSound();
  assert.deepEqual([0, 1, 2, 4, 20, 21, 22].map(a => sound.read(a)), [0x80, 0xbf, 0xf3, 0xbf, 0x77, 0xf3, 0xf1]);
  sound.write(0x2f, 0x51);
  sound.write(0x16, 0);
  sound.write(1, 0xff);
  sound.write(2, 0xf0);
  sound.write(4, 0xc0);
  assert.deepEqual([1, 2, 4, 22, 0x2f].map(a => sound.read(a)), [0x3f, 0, 0xbf, 0x70, 0x51]);
  sound.write(0x16, 0xff);
  sound.write(2, 8);
  sound.write(4, 0xc0);
  assert.equal(sound.read(22), 0xf1);
  edges(sound, 1);
  assert.equal(sound.read(22), 0xf0);
  sound.write(4, 0xc0);
  assert.equal(sound.snapshot().length[0], 63);
  sound.write(2, 7);
  assert.equal(sound.read(22), 0xf0);
  sound.reset();
  assert.deepEqual(sound.snapshot(), new DmgSound().snapshot());
});

test("both pulse generators traverse all four duty patterns and keep their positions on retrigger", () => {
  for (const [duty, bits] of ["00000001", "10000001", "10000111", "01111110"].entries()) {
    const sound = powered();
    sound.write(21, 0x12);
    for (const start of [0, 5]) {
      sound.write(start + 1, duty << 6);
      sound.write(start + 2, 0xf0);
      sound.write(start + 3, 0xff);
      sound.write(start + 4, 0x87);
    }
    let sum = 0;
    for (let i = 1; i <= 8; i++) {
      if (i === 5) sound.write(4, 0x87);
      sound.tick(false);
      sum += bits[i % 8] === "1" ? -30 : 30;
      assert.deepEqual(sound.snapshot().sum, [sum & 0xffff, sum & 0xffff]);
    }
  }
});

test("pulse 1 sweeps its shadow copy, checking the following addition for overflow", () => {
  const sound = powered();
  sound.write(0, 0x11); // Add one half.
  sound.write(2, 0xf0);
  sound.write(4, 0x84); // 1024
  sound.write(3, 0x80);
  assert.equal(sound.frequency(0), 1152);
  edges(sound, 2);
  assert.equal(sound.read(22), 0xf1);
  edges(sound, 1);
  assert.equal(sound.frequency(0), 1536);
  assert.equal(sound.read(22), 0xf0); // 1536 + 768 would overflow.
  sound.write(0, 0x19);
  sound.write(4, 0x84);
  assert.equal(sound.read(22), 0xf1);
  sound.write(0, 0x11);
  assert.equal(sound.read(22), 0xf0);
});

test("envelope steps run at 64 Hz, saturate at either limit and respect zero pace", () => {
  const sound = powered();
  sound.write(2, 0xe9); sound.write(4, 0x80);
  sound.write(7, 0x12); sound.write(9, 0x80);
  sound.write(17, 0xa0); sound.write(19, 0x80);
  edges(sound, 7);
  assert.deepEqual(sound.snapshot().level, [14, 1, 0, 10]);
  edges(sound, 1);
  assert.deepEqual(sound.snapshot().level, [15, 1, 0, 10]);
  edges(sound, 8 * 8);
  assert.deepEqual(sound.snapshot().level, [15, 0, 0, 10]);
});

test("wave plays both nibbles per machine cycle at top speed and redirects the CPU to the fetched byte", () => {
  const sound = powered();
  sound.write(21, 0x40);
  sound.write(0x20, 0xab); sound.write(0x21, 0x4c);
  sound.write(10, 0x80); sound.write(12, 0x20); sound.write(13, 0xff); sound.write(14, 0x87);
  sound.tick(false);
  assert.equal(sound.read(0x20), 0xff);
  sound.write(0x20, 0);
  assert.equal(sound.waveByte(0), 0xab);
  sound.tick(false);
  assert.equal(sound.read(0x2f), 0xab);
  assert.equal(sound.snapshot().sum[0], 60 - 2 * 11);
  sound.tick(false);
  assert.equal(sound.snapshot().sum[0], 90 - 2 * (11 + 4 + 12));
  sound.write(0x2f, 0x37);
  assert.equal(sound.waveByte(1), 0x37);
  assert.equal(sound.waveByte(15), 0);
  sound.write(10, 0);
  assert.equal(sound.read(0x21), 0x37);
});

test("noise inserts feedback at bit 14 and optionally bit 6, with a special divisor for zero", () => {
  const sound = powered();
  sound.write(17, 0xf0);
  for (const [control, period, first] of [[0, 2, 0x4000], [0x2b, 48, 0x4040], [0xe0, 32768, 0]] as const) {
    sound.write(18, control);
    sound.write(19, 0x80);
    assert.equal(sound.noisePeriod(), period);
    advance(sound, period - 1);
    assert.equal(sound.snapshot().lfsr, 0);
    advance(sound, 1);
    assert.equal(sound.snapshot().lfsr, first);
  }
  sound.write(18, 8); sound.write(19, 0x80);
  advance(sound, 14); // Unequal feedback bits clear bit 6 on shift seven.
  assert.equal(sound.snapshot().lfsr & 127, 0x3f);
  advance(sound, 2);
  assert.equal(sound.snapshot().lfsr & 127, 0x5f);
});

test("routing, independent gains and the coupling capacitors apply even with a stopped generator", () => {
  const sound = powered();
  sound.write(2, 0x80); // DAC on, digital zero
  sound.write(20, 0x70);
  sound.write(21, 0x11);
  advance(sound, 16);
  assert.deepEqual(sound.snapshot().output, [3840, 480]);
  assert.deepEqual(sound.snapshot().charge, [3840 * 11, 480 * 11]);
  sound.write(21, 0x10);
  advance(sound, 16);
  assert.deepEqual(sound.snapshot().output, [3830, 0xffff]);
  const { charge } = sound.snapshot();
  sound.write(2, 0);
  advance(sound, 16);
  assert.equal(sound.stereo(), 0);
  assert.deepEqual(sound.snapshot().charge, charge);
});

test("DIV reset supplies a length edge and stereo output continues during HALT", async () => {
  const cartridge = await program(0x76);
  const machine = createSm83GameBoy({ cartridge });
  const { memory, sound } = machine;
  memory.write(0xff11, 0x3f);
  memory.write(0xff14, 0xc0);
  const samples: number[] = [];
  const step = () => stepGameBoy(machine, undefined, (left, right) => samples.push(left, right));
  while (machine.clock.ticks < 1280) step(); // DIV = $B0
  assert.equal(memory.read(0xff26), 0xf1);
  memory.write(0xff04, 0);
  step();
  assert.equal(memory.read(0xff26), 0xf0);
  assert.equal(sound.snapshot().phase, 1);
  assert.equal(samples.length, 40);
  assert.ok(samples.some(value => value !== 0));
  assert.equal(machine.cpu.snapshot().halted, true);
  assert.throws(() => new DmgSound({ ...sound.snapshot(), phase: 8 }), /Invalid/);
});
