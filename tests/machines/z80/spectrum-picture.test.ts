import assert from "node:assert/strict";
import { test } from "node:test";
import { createZ80Spectrum48k } from "../../../src/machines/generated/z80/spectrum-48k.js";
import type { SpectrumTiming } from "../../../src/machines/z80/spectrum/contention.js";
import { inspectSpectrumPixel, renderSpectrumScreen } from "../../../src/machines/z80/spectrum/display.js";
import { SpectrumPicture } from "../../../src/machines/z80/spectrum/picture.js";
import { stepSpectrum } from "../../../src/machines/z80/spectrum/runtime.js";

const empty = { firmware: null };
const initial = createZ80Spectrum48k(empty).snapshot();
const frame = 69_888;

function program(ticks: number, bytes: number[], registers: Partial<typeof initial.cpu> = {}) {
  const machine = createZ80Spectrum48k(empty, {
    ...initial, clock: { ticks }, cpu: { ...initial.cpu, pc: 0x8000, h: 0x58, a: 0x10, ...registers },
  });
  bytes.forEach((value, i) => machine.memory.write(0x8000 + i, value));
  machine.memory.write(0x5800, 0x38); // white paper
  machine.memory.write(0x5801, 0x38);
  machine.memory.write(0x9000, 0x10); // red paper
  const picture = new SpectrumPicture(machine);
  const step = (timing: SpectrumTiming = "nominal") => stepSpectrum(machine, timing, undefined, picture);
  return { machine, picture, step };
}

test("a store finishing at the attribute fetch changes this line, one clock later only the next", () => {
  for (const end of [14_338, 14_339, 14_340]) {
    const run = program(end - 7, [0x77]); // LD (HL),A
    run.step();
    assert.equal(run.machine.clock.ticks, end);
    assert.equal(inspectSpectrumPixel(run.machine, 0, 0).colour, 2);
    run.machine.clock.advance(14_564 - end);
    assert.equal(inspectSpectrumPixel(run, 0, 0).colour, end <= 14_339 ? 2 : 7);
    assert.equal(inspectSpectrumPixel(run, 0, 1).colour, 2);
    assert.equal(inspectSpectrumPixel(run, 0, 2).colour, 7);
  }
  for (const timing of ["ram", "ram+io"] as const) {
    const run = program(14_331, [0x77]);
    run.step(timing); // the write at 14,335 waits six clocks
    assert.equal(run.machine.clock.ticks, 14_344);
    assert.equal(inspectSpectrumPixel(run, 0, 0).colour, 7);
  }
});

test("separate writes, block transfers and interrupt entry reach the display on their own clocks", () => {
  // LD ($5800),HL. The low byte arrives at 14,339, the high byte at 14,342.
  const word = program(14_326, [0x22, 0, 0x58], { h: 8, l: 16 });
  word.step();
  assert.deepEqual([...renderSpectrumScreen(word).slice(0, 16)], [...Array(8).fill(2), ...Array(8).fill(7)]);
  assert.equal(word.machine.memory.read(0x5801), 8);

  const copy = program(14_325, [0xed, 0xb0], { h: 0x90, d: 0x58, c: 2 }); // LDIR
  assert.equal(copy.step().clocks, 21);
  assert.equal(inspectSpectrumPixel(copy, 0, 0).colour, 2); // store at 14,339, repeat ends at 14,346

  const input = program(14_323, [0xed, 0xb2], { b: 2, c: 0xff }); // INIR
  assert.equal(input.step().clocks, 21);
  assert.equal(inspectSpectrumPixel(input, 0, 0).colours, 0xff);

  const interrupt = program(0, [], { pc: 0x1000, iff1: true, im: 1, sp: 0x5801 });
  assert.ok("source" in interrupt.step());
  interrupt.machine.clock.advance(14_340);
  assert.equal(inspectSpectrumPixel(interrupt, 0, 0).colour, 2);
});

test("a checkpoint between fetches retains three different versions of the same bitmap byte", () => {
  const run = program(14_325, [0x77, 0x70], { h: 0x40, a: 0x80, b: 1 }); // LD (HL),A then LD (HL),B
  run.step();
  run.step();
  const { machine, picture } = run;
  assert.equal(machine.clock.ticks, 14_339);
  assert.equal(inspectSpectrumPixel(run, 0, 0).byte, 0); // previous sweep
  assert.equal(machine.memory.read(0x4000), 1); // most recent store
  const saved = picture.snapshot();
  assert.equal(saved.at(-1), 0x80); // fetched at 14,338
  const restored = createZ80Spectrum48k(empty, machine.snapshot());
  const replay = { machine: restored, picture: new SpectrumPicture(restored, saved) };
  assert.deepEqual(renderSpectrumScreen(replay), renderSpectrumScreen(run));
  for (const view of [run, replay]) {
    view.machine.clock.advance(1);
    assert.equal(inspectSpectrumPixel(view, 0, 0).byte, 0x80);
    assert.deepEqual([...renderSpectrumScreen(view).slice(0, 8)], [0, 7, 7, 7, 7, 7, 7, 7]);
    view.machine.clock.advance(3 * frame);
    assert.deepEqual(renderSpectrumScreen(view), renderSpectrumScreen(view.machine));
  }
  assert.deepEqual(replay.picture.snapshot(), picture.snapshot());
  assert.throws(() => new SpectrumPicture(machine, saved), /length/);
  const corrupt = picture.snapshot();
  corrupt[0] = 256;
  assert.throws(() => new SpectrumPicture(machine, corrupt), /Picture byte/);
});

test("the FLASH boundary advances across a line and survives a checkpoint before the second attribute", () => {
  const { machine } = program(16 * frame - 1, []);
  machine.memory.write(0x5800, 0xb8);
  machine.memory.write(0x5801, 0xb8);
  const picture = new SpectrumPicture(machine);
  const view = { machine, picture };
  machine.clock.advance(14_342); // frame 16, T 14,341, before the second attribute
  const screen = renderSpectrumScreen(view);
  assert.equal(screen[0], 0);
  assert.equal(screen[8], 7);
  const replay = { machine, picture: new SpectrumPicture(machine, picture.snapshot()) };
  assert.deepEqual(renderSpectrumScreen(replay), screen);
  machine.clock.advance(1);
  assert.equal(inspectSpectrumPixel(replay, 8, 0).colour, 0);
});
