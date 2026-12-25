import assert from "node:assert/strict";
import { test } from "node:test";
import { Ins8250 } from "../../../src/components/devices/generated/ins8250.js";
import { MicrosoftSerialMouse } from "../../../src/components/devices/generated/microsoft-serial-mouse.js";

test("8250 DLAB redirects both ports without consuming RBR or changing enables", () => {
  const uart = new Ins8250();
  assert.deepEqual([uart.read(2), uart.read(5), uart.read(6)], [1, 0x60, 0]);
  uart.write(3, 2); uart.write(1, 0xf1); uart.receive(0xcd);
  assert.equal(uart.cause(), 4);
  assert.equal(uart.irq(), false, "OUT2 disconnected");
  uart.write(4, 0xe8);
  assert.equal(uart.read(4), 8); assert.equal(uart.irq(), true);
  uart.write(3, 0x82); uart.write(0, 0x60); uart.write(1, 1);
  assert.deepEqual([uart.divisor(), uart.read(0), uart.read(1)], [352, 96, 1]);
  uart.write(1, 0); uart.write(3, 2);
  assert.equal(uart.divisor(), 96);
  assert.equal(uart.read(1), 1); assert.equal(uart.read(2), 4);
  assert.equal(uart.irq(), true);
  assert.equal(uart.read(0), 0x4d);
  assert.equal(uart.irq(), false);
  uart.write(7, 0xa5); assert.equal(uart.read(7), 0xa5);
  assert.throws(() => new Ins8250({ ...uart.snapshot(), ier: 0x10 }), /Invalid/);
});

test("8250 interrupt causes have distinct priorities and read-to-clear rules", () => {
  const uart = new Ins8250();
  uart.write(3, 3); uart.write(4, 0x1f); uart.write(1, 15);
  assert.equal(uart.read(6), 0xfb, "rising RI does not assert TERI");
  uart.write(4, 0x10);
  uart.receive(0x33); uart.receive(0xcc);
  uart.write(2, 0xff); // No FIFO or FIFO reset.
  const copy = new Ins8250(uart.snapshot());
  assert.equal(copy.read(2), 6); assert.equal(copy.read(2), 6);
  assert.equal(copy.read(5), 0x63); assert.equal(copy.read(5), 0x61);
  assert.equal(copy.read(2), 4); assert.equal(copy.read(0), 0xcc);
  assert.equal(copy.read(2), 2); assert.equal(copy.read(2), 0);
  assert.equal(copy.read(6), 15); assert.equal(copy.read(2), 1);
  assert.equal(uart.cause(), 6);
  uart.reset(); assert.deepEqual(uart.snapshot(), new Ins8250().snapshot());
});

test("Microsoft mouse identification and reports preserve all axis and button bits across transmission", () => {
  const mouse = new MicrosoftSerialMouse();
  mouse.report(0, 0, true, true); assert.equal(mouse.pending(), 0);
  mouse.power(true); assert.equal(mouse.data(), 0x4d); mouse.sent();
  for (let x = 0; x < 256; x++) for (let buttons = 0; buttons < 4; buttons++) {
    const y = 255 - x;
    mouse.report(x, y, Boolean(buttons & 1), Boolean(buttons & 2));
    const header = mouse.data();
    mouse.sent(); mouse.power(true);
    const lowX = mouse.data(); mouse.sent();
    const lowY = mouse.data(); mouse.sent();
    assert.equal(header >>> 4, 4 + (buttons & 1) * 2 + (buttons >>> 1));
    assert.deepEqual([lowX | (header & 3) << 6, lowY | (header & 12) << 4], [x, y]);
    assert.ok(lowX < 64 && lowY < 64);
  }
  mouse.report(12, 251, true, false); mouse.sent();
  const copy = new MicrosoftSerialMouse(mouse.snapshot());
  mouse.power(false); assert.equal(mouse.pending(), 0);
  assert.equal(copy.data(), 12); copy.sent(); assert.equal(copy.data(), 59);
});
