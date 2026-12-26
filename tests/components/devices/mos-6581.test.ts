import assert from "node:assert/strict";
import { test } from "node:test";
import { Mos6581 } from "../../../src/components/devices/generated/mos-6581.js";

function advance(sid: Mos6581, clocks: number) {
  for (let i = 0; i < clocks; i++) sid.tick();
}

test("all three SID voices run independently and contribute to the two mixer paths", () => {
  const sid = new Mos6581();
  for (const [voice, wave] of [0x10, 0x20, 0x40].entries()) {
    const base = voice * 7;
    sid.write(base + 1, (voice + 1) * 0x10);
    sid.write(base + 6, 0xf0);
    sid.write(base + 4, wave | 1);
  }
  advance(sid, 4096);
  const state = sid.snapshot();
  assert.deepEqual(state.phase.slice(0, 3), [0x555555, 0x555555, 0x555555]);
  assert.deepEqual(state.wave.slice(0, 3), [0xaaa, 0x555, 0xfff]);
  assert.deepEqual(state.level.slice(0, 3), [255, 255, 255]);
  for (const route of [0, 1, 2, 4, 7]) {
    const chip = new Mos6581(state);
    chip.write(23, route);
    chip.clearSample();
    chip.tick();
    const [a, b, c] = chip.snapshot().wave;
    assert.deepEqual([a, b, c], [0xaac, 0x557, 0xfff]);
    const values = [0xaac, 0x557, 0xfff].map(value => (value - 2048) * 255);
    const sum = (mask: number) => values.reduce((total, sample, v) => total + (mask & 1 << v ? sample : 0), 0);
    assert.deepEqual([chip.direct() | 0, chip.filterInput() | 0], [sum(~route), sum(route)]);
    chip.write(24, 0x80);
    chip.clearSample();
    chip.tick();
    const mixed = (chip.direct() | 0) + (chip.filterInput() | 0);
    assert.equal(mixed, (0xaae + 0x559 - 4096) * 255 + (route & 4 ? 2047 * 255 : 0));
  }
});

test("phase rollover, pulse comparator delay and TEST hold are visible at OSC3", () => {
  const sid = new Mos6581();
  sid.write(15, 0x20);
  sid.write(17, 0xf8);
  assert.equal(sid.width(2), 0x800);
  sid.write(18, 0x48);
  advance(sid, 100);
  assert.equal(sid.snapshot().phase[2], 0);
  sid.write(18, 0x40);
  advance(sid, 1024);
  assert.equal(sid.read(27), 0);
  sid.tick();
  assert.equal(sid.read(27), 255);
  advance(sid, 1023);
  assert.equal(sid.snapshot().phase[2], 0);
  sid.tick();
  assert.equal(sid.read(27), 0);
});

test("a noise clock arrives two cycles after bit 19 rises, even across a checkpoint", () => {
  const sid = new Mos6581();
  sid.write(15, 0x20);
  sid.write(18, 0x81);
  advance(sid, 22);
  const saved = sid.snapshot();
  assert.equal(saved.delay[2], 2);
  assert.equal(saved.noise[2], 0x7ffffe);
  const replay = new Mos6581(saved);
  sid.tick();
  assert.equal(sid.snapshot().noise[2], 0x7ffffe);
  sid.tick();
  assert.equal(sid.snapshot().noise[2], 0x7ffffc);
  advance(replay, 2);
  assert.deepEqual(replay.snapshot(), sid.snapshot());
});

test("voice 3 modulates voice 1 across the wrap and a synchronized source skips its own reset pulse", () => {
  const sid = new Mos6581();
  sid.write(4, 0x14);
  sid.tick();
  assert.equal(sid.snapshot().wave[0], 0x554);
  sid.write(15, 0x20);
  sid.write(4, 0x12);
  const initial = sid.snapshot();
  advance(sid, 342);
  assert.equal(sid.snapshot().phase[0], 0);
  const both = new Mos6581(initial);
  both.write(8, 0x20);
  both.write(18, 2);
  advance(both, 342);
  assert.deepEqual(both.snapshot().phase.slice(0, 3), [0x555555, 0x801555, 0]);
});

test("ENV3 lags the envelope counter, sustains, releases and retriggers without resetting pitch", () => {
  const sid = new Mos6581();
  sid.write(15, 0x20);
  sid.write(20, 0x80);
  sid.write(18, 0x21);
  advance(sid, 12);
  assert.equal(sid.snapshot().level[2], 1);
  assert.equal(sid.read(28), 0);
  sid.tick();
  assert.equal(sid.read(28), 1);
  advance(sid, 255 * 9 + 4 - 13);
  assert.equal(sid.read(28), 255);
  advance(sid, 2000);
  assert.equal(sid.read(28), 0x88);
  sid.write(18, 0x20);
  advance(sid, 180);
  assert.equal(sid.read(28), 0x88 - 20);
  const phase = sid.snapshot().phase[2];
  sid.write(18, 0x21);
  assert.equal(sid.snapshot().phase[2], phase);
  advance(sid, 180);
  assert.equal(sid.read(28), 0x88);
  sid.write(18, 0x20);
  advance(sid, 10_000);
  assert.equal(sid.read(28), 0);
});

test("a shorter ADSR period can miss the current comparison until the 15-bit counter wraps", () => {
  const sid = new Mos6581();
  sid.write(19, 0xf0);
  sid.write(18, 1);
  advance(sid, 20);
  sid.write(19, 0);
  advance(sid, 32767 - 20 + 12);
  assert.equal(sid.read(28), 0);
  sid.tick();
  assert.equal(sid.read(28), 1);
});

test("inspecting a readable port leaves the bus alone, write-only reads do not refresh it", () => {
  const sid = new Mos6581();
  sid.write(0, 0x42);
  advance(sid, 0x1cff);
  assert.equal(sid.inspect(25), 255);
  assert.equal(sid.read(24), 0x42);
  sid.tick();
  assert.equal(sid.read(0), 0);
  assert.equal(sid.read(26), 255);
  assert.equal(sid.read(31), 255);
  assert.equal(sid.frequency(0), 0x42);
  const saved = sid.snapshot();
  assert.throws(() => new Mos6581({ ...saved, stage: [3, 0, 0, 0] }));
  assert.throws(() => new Mos6581({ ...saved, phase: [0, 0, 1 << 24, 0] }));
});
