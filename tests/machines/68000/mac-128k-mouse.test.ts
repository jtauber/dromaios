import assert from "node:assert/strict";
import { test } from "node:test";
import { moveMac128kMouse } from "../../../src/machines/68000/mac-128k/board.js";
import { restoreMac128k } from "../../../src/machines/68000/mac-128k/checkpoint.js";
import { create68000Mac128k } from "../../../src/machines/generated/68000/mac-128k.js";

test("the Macintosh mouse drives PB3–5 through the VIA port direction mask", () => {
  const machine = create68000Mac128k({ firmware: null });
  const { via } = machine;
  const pins = () => via.read(0) & 0x38;
  assert.equal(pins(), 0x08);
  via.setMouseButton(true);
  assert.equal(pins(), 0);
  moveMac128kMouse(machine, "left");
  moveMac128kMouse(machine, "down");
  assert.equal(pins(), 0x30);
  via.write(2, 0x38);
  via.write(0, 8);
  assert.equal(pins(), 8);
  via.write(2, 0);
  assert.equal(pins(), 0x30);
  via.reset();
  assert.equal(pins(), 0x30, "resetting the VIA preserves the external switch and optical levels");
});

test("SCC control ports select the mouse axis, retain masked edges and acknowledge per channel", () => {
  const machine = create68000Mac128k({ firmware: null });
  const { memory, scc } = machine;
  const writeB = 0xbffff9, writeA = 0xbffffb, readB = 0x9ffff8, readA = 0x9ffffa;
  const reg = (port: number, register: number, value: number) => {
    memory.write(port, register);
    memory.write(port, value);
  };
  for (const port of [writeB, writeA]) {
    reg(port, 15, 8); // Enable DCD latching.
    reg(port, 1, 1); // Enable channel external/status interrupts.
  }
  reg(writeB, 2, 0x40);
  moveMac128kMouse(machine, "down");
  moveMac128kMouse(machine, "left");
  assert.equal(scc.irq(), false, "both requests are masked at the master");
  reg(writeA, 9, 0x0a); // Enable the interrupt output.
  assert.equal(scc.irq(), true);
  memory.write(writeA, 2);
  assert.equal(memory.read(readB), 0x4a, "the shared pointer selects RR2B, with channel A first");
  assert.equal(memory.read(readA) & 8, 8);
  moveMac128kMouse(machine, "left");
  assert.equal(memory.read(readA) & 8, 8, "the first status is frozen while the live pin changes again");
  const saved = machine.snapshot();
  for (const board of [machine, restoreMac128k(null, saved)]) {
    board.memory.write(writeA, 0x10);
    board.memory.write(writeB, 2);
    assert.equal(board.memory.read(readB), 0x4a, "the newer A edge needs its own acknowledgment");
    assert.equal(board.memory.read(readA) & 8, 0);
    board.memory.write(writeA, 0x10);
    board.memory.write(writeB, 2);
    assert.equal(board.memory.read(readB), 0x42, "channel B remains pending");
    board.memory.write(writeB, 0x10);
    assert.equal(board.scc.irq(), false);
  }
});

test("a checkpoint made before the SCC was added restores released mouse pins", () => {
  const machine = create68000Mac128k({ firmware: null });
  const { scc, via, ...board } = machine.snapshot();
  const { button_down, x2, y2, ...previousVia } = via;
  const restored = restoreMac128k(null, { ...board, via: previousVia });
  assert.deepEqual(restored.snapshot(), machine.snapshot());
  assert.throws(() => restoreMac128k(null, { ...board, via }), /missing its SCC/);
});
