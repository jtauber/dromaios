import assert from "node:assert/strict";
import { test } from "node:test";
import { BbcSerial } from "../../../src/components/devices/generated/bbc-serial.js";

test("Serial ULA selects rate, motor and cassette independently of ACIA transmit control", () => {
  const serial = new BbcSerial();
  assert.deepEqual(Array.from({ length: 8 }, (_, code) => serial.baud(code)),
    [19200, 1200, 4800, 150, 9600, 300, 2400, 75]);
  serial.write(0, 0x35);
  serial.write(8, 0xe4);
  assert.equal(serial.motor(), true);
  assert.equal(serial.cassette(), false);
  assert.equal(serial.status(), 8);
  serial.write(8, 0x85);
  assert.equal(serial.status(), 0x82);
  serial.write(1, 0x2a);
  assert.equal(serial.irq(), false);
  for (let i = 0; i < 66_665; i++) serial.tick();
  assert.equal(serial.status(), 0);
  assert.equal(serial.completing(), true);
  assert.equal(serial.transmitted(), 0x2a);
  const resumed = new BbcSerial(serial.snapshot());
  for (const chip of [serial, resumed]) {
    chip.tick();
    assert.equal(chip.read(0), 0x82);
    chip.write(8, 1);
    chip.write(1, 0x41);
    for (let i = 0; i < 16_666; i++) chip.tick();
    assert.equal(chip.irq(), true);
    assert.equal(chip.motor(), false);
  }
  assert.deepEqual(serial.snapshot(), resumed.snapshot());
});

test("Carrier pulses once per leader and the data register acknowledges the edge", () => {
  const serial = new BbcSerial();
  serial.write(0, 0xd5);
  for (let i = 0; i < 208; i++) serial.carrier(true);
  assert.equal(serial.irq(), false);
  serial.carrier(true);
  assert.equal(serial.status(), 0x86);
  serial.carrier(true);
  assert.equal(serial.read(0), 0x86);
  serial.read(1);
  assert.equal(serial.read(0), 2);
  for (let i = 0; i < 250; i++) serial.carrier(true);
  assert.equal(serial.irq(), false);
  serial.carrier(false);
  for (let i = 0; i < 209; i++) serial.carrier(true);
  assert.equal(serial.irq(), true);
  serial.read(1);
  assert.equal(serial.status(), 6, "DCD remains high for the rest of the cell");
  serial.carrier(false);
  assert.equal(serial.status(), 2);
});

test("ACIA overrun preserves unread data, a reset cancels TX and masks stay independent", () => {
  const serial = new BbcSerial();
  serial.write(0, 0x15);
  serial.receive(0xdc);
  assert.equal(serial.status(), 3);
  serial.write(0, 0xd5);
  assert.equal(serial.irq(), true);
  serial.receive(0x35);
  assert.equal(serial.read(0), 0xa3);
  assert.equal(serial.read(1), 0xdc);
  assert.equal(serial.status(), 2);
  serial.write(0, 0x88);
  serial.receive(0xdc);
  assert.equal(serial.read(1), 0x5c);
  serial.write(1, 0x31);
  serial.write(0, 3);
  assert.equal(serial.status(), 2);
  assert.throws(() => new BbcSerial({ ...serial.snapshot(), overrun: true }), /Invalid/);
});
