import assert from "node:assert/strict";
import { test } from "node:test";
import { createZ80Spectrum48k } from "../../../src/machines/generated/z80/spectrum-48k.js";
import { SpectrumBorder } from "../../../src/machines/z80/spectrum/border.js";
import { stepSpectrum } from "../../../src/machines/z80/spectrum/runtime.js";

const empty = { firmware: null };
const initial = createZ80Spectrum48k(empty).snapshot();
const picture = new Uint8Array(256 * 192).fill(15);
const out = [0xd3, 0xfe]; // OUT ($FE),A

function program(ticks: number, bytes = out, pc = 0x8000) {
  const machine = createZ80Spectrum48k(empty, {
    ...initial, clock: { ticks }, cpu: { ...initial.cpu, pc, a: 2, b: 2, c: 0xfe, h: 0x90 },
  });
  bytes.forEach((value, i) => machine.memory.write(pc + i, value));
  return { machine, border: new SpectrumBorder(machine) };
}

test("the four OUT completion times above the picture give the same eight red dots", () => {
  // The documented 14,339–14,342 window one scan line earlier, where the border is visible.
  for (const [end, x] of [[14_114, 24], [14_115, 32], [14_116, 32], [14_117, 32], [14_118, 32], [14_119, 40]] as const) {
    const { machine, border } = program(end - 11);
    stepSpectrum(machine, "nominal", border);
    const dots = border.frame(picture);
    assert.equal(dots.indexOf(2), 23 * 320 + x);
    assert.equal(dots.lastIndexOf(2), 23 * 320 + x + 7);
  }
});

test("a delayed fetch moves the red edge past the first group of the right border", () => {
  for (const timing of ["nominal", "ram", "ram+io"] as const) {
    const { machine, border } = program(14_455, out, 0x6000);
    stepSpectrum(machine, timing, border);
    assert.equal(machine.clock.ticks, timing === "nominal" ? 14_466 : 14_472);
    machine.clock.advance(20);
    const dots = border.frame(picture);
    assert.equal(dots.indexOf(2), 24 * 320 + (timing === "nominal" ? 288 : 296));
    assert.equal(dots[24 * 320 + 287], 15);
  }
});

test("OTIR paints during the five clocks spent preparing to repeat", () => {
  const { machine, border } = program(14_115 - 16, [0xed, 0xb3]);
  machine.memory.write(0x9000, 5);
  const result = stepSpectrum(machine, "nominal", border);
  assert.equal(result.clocks, 21);
  const dots = border.frame(picture);
  assert.equal(dots.indexOf(5), 23 * 320 + 32);
  assert.equal(dots.lastIndexOf(5), 23 * 320 + 47);
});

test("the beam wraps across frames and a mid-line checkpoint keeps both sweeps", () => {
  const { machine, border } = program(14_104, [...out, 0x3e, 4, ...out]); // red, LD A,4, green
  stepSpectrum(machine, "nominal", border);
  machine.clock.advance(69_888);
  stepSpectrum(machine, "nominal", border);
  stepSpectrum(machine, "nominal", border);
  const saved = border.snapshot();
  const replay = new SpectrumBorder(machine, saved);
  const row = 23 * 320;
  const dots = replay.frame(picture);
  assert.equal(dots.indexOf(4), row + 64);
  assert.equal(dots[row + 72], 2);
  assert.equal(dots.at(-1), 2);
  machine.clock.advance(69_888 - 8);
  assert.equal(replay.frame(picture)[row + 56], 2);
  machine.clock.advance(8);
  assert.deepEqual(replay.frame(picture), border.frame(picture));
  assert.equal(replay.frame(picture).includes(2), false);
  assert.ok(saved.includes(2));
  assert.throws(() => new SpectrumBorder(machine, []), /length/);
  saved[0] = 8;
  assert.throws(() => new SpectrumBorder(machine, saved), /colour/);
});
