import assert from "node:assert/strict";
import { test } from "node:test";
import { createZ80Spectrum48k } from "../../../src/machines/generated/z80/spectrum-48k.js";
import { renderSpectrumScreen } from "../../../src/machines/z80/spectrum/display.js";
import { setSpectrumKeys } from "../../../src/machines/z80/spectrum/keyboard.js";
import { stepSpectrum } from "../../../src/machines/z80/spectrum/runtime.js";

const empty = { firmware: null };
const frame = 69_888;

function at(ticks: number, program: number[], enabled = true) {
  const initial = createZ80Spectrum48k(empty).snapshot();
  const machine = createZ80Spectrum48k(empty, {
    ...initial, clock: { ticks }, cpu: { ...initial.cpu, pc: 0x8000, sp: 0xff00, im: 1, iff1: enabled },
  });
  program.forEach((value, i) => machine.memory.write(0x8000 + i, value));
  return machine;
}

test("Spectrum INT is a 32-state level, sampled at boundaries without losing frame overshoot", () => {
  const machine = at(frame - 1, [0x00]);
  assert.equal(machine.clock.hertz, 3_500_000);
  assert.equal(machine.ula.frameClocks(), frame);
  assert.equal(stepSpectrum(machine).clocks, 4);
  const irq = stepSpectrum(machine);
  assert.equal(irq.outcome, "accepted");
  assert.equal(irq.clocks, 13);
  assert.equal(irq.after.pc, 0x38);
  assert.deepEqual(irq.accesses[0], { kind: "acknowledge", value: 0xff });
  assert.equal(machine.clock.ticks, frame + 16);
  assert.equal(stepSpectrum(at(frame + 31, [0])).outcome, "accepted");
  assert.equal(stepSpectrum(at(frame + 32, [0])).outcome, "executed");
});

test("EI delays INT for one instruction, a masked pulse expires and the next wakes HALT", () => {
  const early = at(0, [0xfb, 0x76], false);
  assert.equal(stepSpectrum(early).outcome, "executed");
  assert.equal(stepSpectrum(early).outcome, "halted");
  assert.equal(stepSpectrum(early).outcome, "accepted");
  assert.equal(early.clock.ticks, 21);

  const late = at(24, [0xfb, 0x76], false);
  stepSpectrum(late);
  stepSpectrum(late);
  assert.equal(late.clock.ticks, 32);
  for (let tick = 32; tick < frame; tick += 4) {
    const idle = stepSpectrum(late);
    assert.equal(idle.outcome, "halted");
    assert.equal(idle.instruction, null);
  }
  assert.equal(late.clock.ticks, frame);
  assert.equal(stepSpectrum(late).outcome, "accepted");
  assert.equal(late.memory.read(0x5c78), 0); // FRAMES belongs to the ROM.
});

test("a checkpoint retains held keys, HALT phase and FLASH, including a frame crossing", () => {
  const machine = at(16 * frame - 5, [0x76]);
  machine.memory.write(0x4000, 0x80);
  machine.memory.write(0x5800, 0xca);
  setSpectrumKeys(machine, "Symbol Shift", "B");
  assert.equal(machine.ports.readPort(0x7ffe), 0xad);
  stepSpectrum(machine);
  assert.equal(renderSpectrumScreen(machine)[0], 10);
  const saved = machine.snapshot();
  setSpectrumKeys(machine);
  assert.equal(machine.ports.readPort(0x7ffe), 0xbf);
  const replay = createZ80Spectrum48k(empty, saved);
  assert.equal(replay.ports.readPort(0x7ffe), 0xad);
  assert.deepEqual(stepSpectrum(replay), stepSpectrum(machine));
  assert.equal(renderSpectrumScreen(replay)[0], 9);
  assert.deepEqual(stepSpectrum(replay), stepSpectrum(machine));
  assert.equal(replay.clock.ticks, frame * 16 + 16);
  assert.equal(replay.cpu.snapshot().pc, 0x38);
  assert.equal(replay.clock.ticks, machine.clock.ticks);
});

test("all eight rows deliver active-low switch combinations and reject invalid host keys atomically", () => {
  const machine = at(0, []);
  setSpectrumKeys(machine, "Caps Shift", "S", "E", "4", "6", "Y", "L", "Space", "S");
  for (const [row, value] of [0xbe, 0xbd, 0xbb, 0xb7, 0xaf, 0xaf, 0xbd, 0xbe].entries()) {
    assert.equal(machine.ports.readPort(0xfffe ^ (0x100 << row)), value);
  }
  assert.equal(machine.ports.readPort(0xfe), 0xa0);
  assert.throws(() => Reflect.apply(setSpectrumKeys, undefined, [machine, "B", "unknown"]), /Unknown Spectrum key/);
  assert.equal(machine.ports.readPort(0xfe), 0xa0);
  setSpectrumKeys(machine);
  assert.equal(machine.ports.readPort(0xfe), 0xbf);
});
