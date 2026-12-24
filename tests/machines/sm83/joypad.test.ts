import assert from "node:assert/strict";
import { test } from "node:test";
import { createSm83GameBoy } from "../../../src/machines/generated/sm83/game-boy.js";
import { setGameBoyButtons, stepGameBoy } from "../../../src/machines/sm83/runtime.js";
import { program } from "./cartridge.js";

test("JOYP multiplexes all eight switches onto four active-low lines", () => {
  const machine = createSm83GameBoy({ cartridge: null });
  const { memory } = machine;
  const directions = ["Right", "Left", "Up", "Down"] as const;
  const actions = ["A", "B", "Select", "Start"] as const;
  function select(value: number) {
    memory.write(0xff00, value);
    return memory.read(0xff00);
  }
  assert.equal(memory.read(0xff00), 0xff);
  for (const [i, direction] of directions.entries()) {
    for (const [j, action] of actions.entries()) {
      setGameBoyButtons(machine, [direction, action]);
      assert.equal(select(0xff), 0xff);
      assert.equal(select(0x20), 0xef ^ (1 << i));
      assert.equal(select(0x10), 0xdf ^ (1 << j));
      assert.equal(select(0), 0xcf ^ ((1 << i) | (1 << j)));
    }
  }
  setGameBoyButtons(machine, []);
  assert.equal(memory.read(0xff00), 0xcf);
  assert.throws(() => setGameBoyButtons(machine, ["Left", "Fire" as never]), /Unknown Game Boy button/);
  assert.equal(memory.read(0xff00), 0xcf);
});

test("presses, releases and row changes request service only on newly low columns", () => {
  const machine = createSm83GameBoy({ cartridge: null });
  const { memory } = machine;
  memory.write(0xff0f, 0);
  setGameBoyButtons(machine, ["Left"]);
  assert.equal(memory.read(0xff0f), 0xe0); // Nothing selected.
  memory.write(0xff00, 0);
  assert.equal(memory.read(0xff0f), 0xf0);
  memory.write(0xff0f, 0);
  setGameBoyButtons(machine, ["Left", "B"]);
  setGameBoyButtons(machine, ["B"]);
  memory.write(0xff00, 0x10);
  assert.equal(memory.read(0xff0f), 0xe0); // D1 stayed low.
  setGameBoyButtons(machine, ["B", "Start"]);
  assert.equal(memory.read(0xff0f), 0xf0);
  memory.write(0xff0f, 0);
  setGameBoyButtons(machine, []);
  assert.equal(memory.read(0xff0f), 0xe0);
});

test("a selected press wakes HALT through vector $0060 and restores without a second edge", async () => {
  const cartridge = await program(0xfb, 0, 0x76); // EI, NOP, HALT
  const machine = createSm83GameBoy({ cartridge });
  machine.memory.write(0xffff, 0x10);
  machine.memory.write(0xff00, 0x20);
  stepGameBoy(machine);
  stepGameBoy(machine);
  assert.equal(stepGameBoy(machine).after.halted, true);
  setGameBoyButtons(machine, ["Left"]);
  const restored = createSm83GameBoy({ cartridge }, machine.snapshot());
  assert.equal(restored.memory.read(0xff00), 0xed);
  const entry = stepGameBoy(restored);
  assert.equal(entry.outcome, "accepted");
  assert.equal(entry.source, "joypad");
  assert.equal(entry.after.pc, 0x60);
  assert.equal(entry.after.halted, false);
  setGameBoyButtons(restored, ["Left"]);
  assert.equal(restored.chip.pending(), 0);
});
