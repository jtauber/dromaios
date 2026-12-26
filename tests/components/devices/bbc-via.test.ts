import assert from "node:assert/strict";
import { test } from "node:test";
import { BbcVia } from "../../../src/components/devices/generated/bbc-via.js";

function tick(via: BbcVia, count: number) {
  for (let i = 0; i < count; i++) via.tick();
}

test("6522 port directions, edge polarity and independent interrupt enables", () => {
  const via = new BbcVia();
  via.inputs(0xaa, 0x55);
  via.write(2, 0x0f);
  via.write(0, 0xfa);
  assert.equal(via.read(0), 0x5a);
  via.write(3, 0x7f);
  via.write(15, 0x37);
  assert.equal(via.read(1), 0xa2);
  via.write(12, 0x15); // Rising edges on CA1, CA2, CB1.
  via.verticalSync(true);
  via.keyboard(true);
  via.conversion(true);
  assert.equal(via.read(13), 0x13);
  via.write(14, 0x82);
  assert.equal(via.irq(), true);
  assert.equal(via.read(13), 0x93);
  assert.equal(via.inspect(1), via.read(15));
  assert.equal(via.irq(), true, "No handshake on read of register 15 or on inspection");
  via.read(1);
  assert.equal(via.read(13), 0x10);
  via.write(14, 0x90);
  assert.equal(via.irq(), true);
  via.write(14, 0x10);
  assert.equal(via.irq(), false);
  assert.equal(via.read(14), 0x82);
  via.read(0);
  assert.equal(via.read(13), 0);
  via.verticalSync(false);
  assert.equal(via.irq(), false);
});

test("6522 continuous T1 reloads after underflow and preserves a simultaneous IFR event", () => {
  const via = new BbcVia();
  via.write(11, 0x40);
  via.write(14, 0xc0);
  via.write(4, 2);
  via.write(5, 0);
  via.write(6, 1); // Shorter period on the next reload.
  tick(via, 7);
  assert.equal(via.irq(), false);
  via.tick();
  via.write(13, 0x40);
  assert.equal(via.read(4), 0xff);
  assert.equal(via.irq(), true);
  const resumed = new BbcVia(via.snapshot());
  for (const timer of [via, resumed]) {
    timer.tick();
    assert.equal(timer.read(4), 1);
    tick(timer, 4);
    assert.equal(timer.irq(), false);
    timer.tick();
    assert.equal(timer.read(13), 0xc0);
  }
  assert.deepEqual(resumed.snapshot(), via.snapshot());
});

test("6522 one-shot timers count independently and acknowledge on low-byte reads", () => {
  const via = new BbcVia();
  via.write(14, 0xe0);
  via.write(4, 0);
  via.write(5, 0);
  via.write(8, 1);
  via.write(9, 0);
  tick(via, 5);
  assert.equal(via.read(13), 0xc0);
  tick(via, 2);
  via.read(5);
  via.read(9);
  assert.equal(via.read(13), 0xe0);
  via.read(4);
  assert.equal(via.read(13), 0xa0);
  via.read(8);
  tick(via, 131_072);
  assert.equal(via.read(13), 0);
});
