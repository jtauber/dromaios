import assert from "node:assert/strict";
import { test } from "node:test";
import { Apple2GamePort } from "../../../src/components/devices/generated/apple2-game-port.js";
import { create6502Apple2 } from "../../../src/machines/generated/6502/apple2.js";

test("the three game switches drive bit seven independently on both sets of input addresses", () => {
  const { memory, game } = create6502Apple2({ firmware: null });
  assert.deepEqual(game.snapshot().position, [128, 128, 0, 0]);
  for (let mask = 0; mask < 8; mask++) {
    game.setButtons(!!(mask & 1), !!(mask & 2), !!(mask & 4));
    const state = game.snapshot();
    for (const base of [0xc060, 0xc068]) {
      assert.equal(memory.read(base), 0);
      for (let i = 0; i < 3; i++) {
        const address = base + 1 + i;
        memory.write(address, 255);
        assert.equal(memory.read(address), mask & (1 << i) ? 128 : 0);
      }
    }
    assert.deepEqual(game.snapshot(), state);
  }
});

test("all sixteen trigger aliases start idle sections on either access and active pulses ignore new edges", () => {
  const { memory, game } = create6502Apple2({ firmware: null });
  for (let address = 0xc070; address < 0xc080; address++) {
    game.setPaddles(0, 1, 128, 255);
    assert.equal(memory.read(address), 0);
    assert.deepEqual(game.snapshot().left, [0, 11, 1408, 2805]);
    game.advanceCpuClocks(10);
    for (const base of [0xc064, 0xc06c]) {
      assert.deepEqual([0, 1, 2, 3].map(i => memory.read(base + i)), [0, 128, 128, 128]);
    }
    game.advanceCpuClocks(1);
    assert.equal(memory.read(0xc065), 0);
    game.setPaddles(2, 3, 0, 4);
    memory.write(address, 0xff);
    assert.deepEqual(game.snapshot().left, [22, 33, 1397, 2794]);
    game.advanceCpuClocks(2793);
    assert.equal(memory.read(0xc067), 128);
    game.advanceCpuClocks(1);
    assert.equal(memory.read(0xc06f), 0);
  }
  const state = game.snapshot();
  assert.throws(() => game.setPaddles(255, 0, 2, 256));
  assert.deepEqual(game.snapshot(), state);
  assert.throws(() => new Apple2GamePort({ ...state, left: [0, 0, 2806, 0] }));
});

test("CPU instructions and interrupt entry advance a pulse, reset and inspection do not", () => {
  const machine = create6502Apple2({ firmware: null });
  const { game, ram } = machine;
  game.setPaddles(1, 2, 3, 4);
  [0x8d, 0x70, 0xc0, 0xad, 0x64, 0xc0].forEach((value, i) => ram.write(i, value));
  assert.equal(machine.step().clocks, 4);
  assert.equal(game.sense(4), 128);
  assert.equal(machine.step().after.a, 128);
  const state = machine.snapshot();
  assert.deepEqual(state.game.left, [3, 14, 25, 36]);
  assert.equal(machine.interrupt("nmi").clocks, 7);
  assert.equal(machine.interrupt("irq").clocks, 0);
  assert.equal(game.sense(4), 0);
  machine.reset();
  assert.deepEqual(game.snapshot().left, [0, 7, 18, 29]);
  const restored = create6502Apple2({ firmware: null }, state);
  restored.interrupt("nmi");
  assert.deepEqual(restored.game.snapshot(), game.snapshot());
});
