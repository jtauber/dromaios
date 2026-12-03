import assert from "node:assert/strict";
import { test } from "node:test";
import { create68000Mac128k } from "../../../src/machines/generated/68000/mac-128k.js";
import { restoreMac128k } from "../../../src/machines/68000/mac-128k/checkpoint.js";

test("the M0110 clocks distinct command and reply bytes through VIA SR with two interrupt acknowledgments", () => {
  const { via } = create68000Mac128k({ firmware: null });
  const shift = (count: number) => { for (let i = 0; i < count; i++) via.tickShift(); };
  function request(byte: number) {
    via.write(11, 0x1c); via.write(10, byte);
    shift(7); assert.equal(via.read(13) & 4, 0);
    shift(1); assert.equal(via.read(13) & 4, 4);
    via.write(13, 4);
    via.write(11, 0x0c);
    assert.equal(via.read(10), byte, "turnaround reads the outgoing byte");
  }
  function reply(byte: number) {
    shift(7); assert.equal(via.irq(), false);
    shift(1); assert.equal(via.read(13) & 0x84, 0x84);
    assert.equal(via.read(10), byte);
    assert.equal(via.irq(), false);
  }
  request(0x16);
  shift(8); assert.equal(via.irq(), false, "the completion flag latches while masked");
  via.write(14, 0x84); assert.equal(via.irq(), true); assert.equal(via.read(10), 0x09);
  request(0x36); reply(0x7d);
  request(0x14); reply(0x7b);
  request(0x10);
  for (let frame = 0; frame < 14; frame++) { via.verticalBlank(); shift(8); }
  assert.equal(via.irq(), false);
  via.verticalBlank(); reply(0x7b);
  request(0x10); via.setKey(0x6f, true); via.setKey(0x6f, true); reply(0x6f);
  via.setKey(0x3f, true); via.setKey(0x3f, false); via.setKey(0x6f, false);
  for (const byte of [0x3f, 0xbf, 0xef, 0x7b]) { request(0x14); reply(byte); }

  via.write(11, 0x1c); via.write(10, 0x36); shift(7);
  via.write(11, 0x0c); shift(20);
  assert.equal(via.irq(), false, "a direction change before bit eight abandons the command");
});

test("Macintosh checkpoints preserve mid-byte progress, the queue and held keys, and accept pre-keyboard boards", () => {
  const machine = create68000Mac128k({ firmware: null });
  const { via } = machine;
  const { keyboard, shift_clocks, shift_byte, shift_pending, ...oldVia } = via.snapshot();
  assert.deepEqual(restoreMac128k(null, { ...machine.snapshot(), via: oldVia }).snapshot(), machine.snapshot());
  assert.throws(() => restoreMac128k(null, { ...machine.snapshot(), via: { ...oldVia, shift_pending } }), /Incomplete/);
  via.write(11, 0x1c); via.write(10, 0x10);
  for (let i = 0; i < 8; i++) via.tickShift();
  via.write(11, 0x0c); via.read(10);
  via.setKey(0x6f, true); via.setKey(0x3f, true); via.tickShift();
  const saved = machine.snapshot();
  const copy = restoreMac128k(null, saved);
  for (const board of [machine, copy]) {
    const port = board.via;
    assert.equal(port.keyHeld(0x6f), true);
    for (let i = 0; i < 7; i++) port.tickShift();
    assert.equal(port.read(10), 0x6f);
    port.setKey(0x6f, false);
    assert.deepEqual(port.snapshot().keyboard.transitions, [0x3f, 0xef]);
  }
  assert.deepEqual(saved.via.keyboard.transitions, [0x3f]);
  assert.deepEqual(copy.snapshot(), machine.snapshot());
});
