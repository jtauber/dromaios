import assert from "node:assert/strict";
import { test } from "node:test";
import { IbmEga } from "../../../src/components/devices/ibm-ega.js";

// Timing registers from the IBM 09/13/84 option ROM, in CRTC index order.
function program(mode: 0x0d | 0x10) {
  const ega = new IbmEga();
  const crt = (index: number, value: number) => {
    ega.writePort(0x3d4, index);
    ega.writePort(0x3d5, value);
  };
  const enhanced = mode === 0x10;
  ega.writePort(0x3c2, enhanced ? 0xa7 : 0x23);
  ega.writePort(0x3c4, 1);
  ega.writePort(0x3c5, enhanced ? 1 : 0x0b);
  const values = enhanced
    ? [0x5b, 0x4f, 0x6c, 0x1f, 0x5e, 0x2b, 0x5d, 0xe3]
    : [0x37, 0x27, 0x04, 0x11, 0xe1, 0x24, 0xc7, 0xe3];
  [0, 1, 6, 7, 0x10, 0x11, 0x12, 0x17].forEach((index, i) => crt(index, values[i]!));
  return { ega, crt };
}

function checkPulse(ega: IbmEga, expected: boolean) {
  const beam = ega.beam();
  assert.equal(beam.retrace, expected);
  assert.equal(ega.readPort(0x3da) & 8, expected ? 8 : 0);
  assert.equal(ega.readPort(0x3c2) & 0x80, expected ? 0 : 0x80);
  assert.deepEqual(ega.beam(), beam);
}

test("mode 0Dh goes blank at line 200 but pulses only on lines 225–227", () => {
  const { ega } = program(0x0d);
  const scan = 57 * 8 * 2;
  ega.advanceOscillatorTicks(200 * scan);
  assert.equal(ega.readPort(0x3da) & 9, 1);
  ega.advanceOscillatorTicks(25 * scan - 1);
  checkPulse(ega, false);
  ega.advanceOscillatorTicks(1);
  checkPulse(ega, true);
  assert.deepEqual(ega.beam(), { x: 0, y: 225, retrace: true, active: false });
  ega.advanceOscillatorTicks(3 * scan - 1);
  checkPulse(ega, true);
  ega.advanceOscillatorTicks(1);
  checkPulse(ega, false);
  assert.equal(ega.readPort(0x3da) & 9, 1);
  ega.advanceOscillatorTicks(34 * scan);
  assert.deepEqual(ega.beam(), { x: 0, y: 0, retrace: false, active: true });
});

test("CR17 can count every second scan and CR11 programs the pulse independently of interrupt control", () => {
  const { ega, crt } = program(0x0d);
  crt(0x17, 0xe7);
  crt(0x11, 0xf2);
  ega.advanceOscillatorTicks(450 * 912);
  checkPulse(ega, true);
  ega.advanceOscillatorTicks(912);
  assert.deepEqual(ega.beam(), { x: 0, y: 225, retrace: true, active: false });
  ega.advanceOscillatorTicks(912);
  checkPulse(ega, false);
  crt(0x11, 0x24);
  checkPulse(ega, true);
  crt(0x11, 0x21);
  checkPulse(ega, false);
});

// Round only the instant being sampled, relative to power-on.
const enhancedTick = (line: number) => Math.ceil(line * 93 * 8 * 14_318_180 / 16_257_000);

test("mode 10h counts through the low-nibble wrap and restores the exact fractional phase inside retrace", () => {
  const { ega } = program(0x10);
  const tick = (line: number) => enhancedTick(366 + line);
  ega.advanceOscillatorTicks(tick(349));
  assert.equal(ega.readPort(0x3da) & 1, 0);
  ega.advanceOscillatorTicks(tick(350) - tick(349) - 1);
  checkPulse(ega, false);
  ega.advanceOscillatorTicks(1);
  assert.equal(ega.readPort(0x3da) & 9, 9);
  ega.advanceOscillatorTicks(tick(355) - tick(350));
  const saved = ega.snapshot();
  assert.ok(saved.subTick);
  for (const board of [ega, new IbmEga(saved)]) {
    board.advanceOscillatorTicks(tick(363) - tick(355) - 1);
    checkPulse(board, true);
    board.advanceOscillatorTicks(1);
    checkPulse(board, false);
    assert.equal(board.beam().y, 363);
  }
  assert.throws(() => new IbmEga({ ...saved, subTick: 812_850 }), /sub-tick/);
  assert.throws(() => new IbmEga({ ...saved, phase: enhancedTick(366) - 1, subTick: 812_849 }), /raster phase/);
  const { subTick, ...legacy } = saved;
  const previous = new IbmEga({ ...legacy, phase: 350 * 655 });
  assert.deepEqual(previous.beam(), { x: 0, y: 350, retrace: true, active: false });
});

test("the enhanced clock retains every fractional scan across a full 32-bit advance", () => {
  const { ega } = program(0x10);
  ega.advanceOscillatorTicks(0xffff_ffff);
  const dots = Number(0xffff_ffffn * 16_257_000n / 14_318_180n);
  assert.equal(ega.beam().x, dots % 744);
  assert.equal(ega.beam().y, Math.floor(dots / 744) % 366);
  assert.equal(ega.snapshot().field, Math.floor(dots / (744 * 366)) % 64);
});
