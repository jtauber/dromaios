import assert from "node:assert/strict";
import { test } from "node:test";
import { Sn76489 } from "../../../src/components/devices/generated/sn76489.js";

function write(sound: Sn76489, byte: number) {
  sound.drive(byte, true);
  for (let i = 0; i < 14; i++) sound.tick();
  sound.drive(byte, false);
}

test("SN76489 samples the current bus after 14 clocks and restores a pending write", () => {
  const sound = new Sn76489();
  sound.drive(0x9a, true);
  for (let i = 0; i < 13; i++) sound.tick();
  assert.equal(sound.pending(), true);
  assert.equal(sound.output(0), 15);
  const resumed = new Sn76489(sound.snapshot());
  sound.drive(0x96, true);
  sound.tick();
  assert.equal(sound.output(0), 6);
  resumed.drive(0x96, false);
  resumed.tick();
  assert.equal(resumed.output(0), 15);
  assert.equal(resumed.pending(), false);
});

test("SN76489 latches ten-bit tone periods independently and toggles at each half-wave", () => {
  const sound = new Sn76489();
  for (const byte of [0x83, 0x00, 0x91, 0xa2, 0x01, 0xb2, 0xd5, 0xca, 0x0e]) write(sound, byte);
  assert.deepEqual([0, 1, 2].map(channel => sound.period(channel)), [3, 18, 234]);
  assert.deepEqual([0, 1, 2].map(channel => sound.output(channel)), [1, 2, 5]);
  const phases = [];
  for (let i = 0; i < 7; i++) {
    sound.divide();
    phases.push(sound.output(0));
  }
  assert.deepEqual(phases, [17, 17, 17, 1, 1, 1, 17]);
  write(sound, 0x80);
  assert.equal(sound.period(0), 1024);
  write(sound, 0xdf);
  assert.equal(sound.output(2) & 15, 15);
});

test("SN76489 noise selects fixed and tone-derived rates, resets its seed and replays both feedback modes", () => {
  const sound = new Sn76489();
  write(sound, 0xc1);
  write(sound, 0xf0);
  for (const [control, period] of [16, 32, 64, 1].entries()) {
    write(sound, 0xe0 | control);
    assert.equal(sound.period(3), period);
  }
  for (const mode of [0xe3, 0xe7]) {
    sound.reset();
    write(sound, 0xc1);
    write(sound, 0xf0);
    write(sound, mode);
    assert.equal(sound.snapshot().shift, 0x4000);
    for (let i = 0; i < 27; i++) sound.divide();
    assert.equal(sound.snapshot().shift, mode === 0xe3 ? 1 : 0x4001);
    const copy = new Sn76489(sound.snapshot());
    for (let i = 0; i < 30; i++) {
      sound.divide();
      copy.divide();
      assert.equal(sound.output(3), copy.output(3));
    }
    assert.equal(sound.snapshot().shift, mode === 0xe3 ? 1 : 0x2001);
    assert.deepEqual(sound.snapshot(), copy.snapshot());
  }
});
