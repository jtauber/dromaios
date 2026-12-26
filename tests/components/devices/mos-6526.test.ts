import assert from "node:assert/strict";
import { test } from "node:test";
import { Mos6526 } from "../../../src/components/devices/generated/mos-6526.js";

function advance(cia: Mos6526, clocks: number) {
  for (let i = 0; i < clocks; i++) cia.tick();
}

test("the direction register connects a previously written latch to the pins", () => {
  const cia = new Mos6526();
  cia.write(0, 0x07);
  assert.equal(cia.read(0), 0xff);
  cia.write(2, 0x3f);
  assert.equal(cia.portA(), 0xc7);
  cia.inputs(0xbf, 0xfd);
  assert.equal(cia.read(0), 0x87);
  assert.equal(cia.read(1), 0xfd);
  cia.write(2, 0);
  assert.equal(cia.read(0), 0xbf);
});

test("timer A reloads on a delayed strobe, repeats after N+1 and asserts IRQ one clock later", () => {
  const cia = new Mos6526();
  cia.write(4, 3);
  assert.equal(cia.read(4), 0xff);
  cia.write(5, 0);
  cia.write(13, 0x81);
  cia.write(14, 0x11);
  assert.equal(cia.read(14), 1);
  advance(cia, 5);
  assert.equal(cia.read(4), 1);
  assert.equal(cia.inspect(13), 0);
  cia.tick();
  assert.equal(cia.read(4), 3);
  assert.equal(cia.inspect(13), 1);
  assert.equal(cia.irq(), false);
  const resumed = new Mos6526(cia.snapshot());
  for (const device of [cia, resumed]) {
    device.tick();
    assert.equal(device.irq(), true);
    assert.equal(device.inspect(13), 0x81);
    assert.equal(device.read(13), 0x81);
    assert.equal(device.irq(), false);
    device.write(13, 1);
    advance(device, 3);
    assert.equal(device.inspect(13), 1);
    device.tick();
    assert.equal(device.irq(), false);
    device.write(13, 0x81);
    device.tick();
    assert.equal(device.read(13), 0x81);
  }
  assert.deepEqual(resumed.snapshot(), cia.snapshot());
});

test("one-shot timer B counts timer A underflows and stops while A keeps counting", () => {
  const cia = new Mos6526();
  cia.write(4, 3);
  cia.write(5, 0);
  cia.write(6, 1);
  cia.write(7, 0);
  cia.write(13, 0x82);
  cia.write(14, 0x11);
  cia.write(15, 0x49);
  advance(cia, 8);
  assert.equal(cia.read(6), 0);
  assert.equal(cia.inspect(13), 1);
  advance(cia, 4);
  assert.equal(cia.read(13), 0x83);
  assert.equal(cia.read(15), 0x48);
  advance(cia, 32);
  assert.equal(cia.read(6), 1);
  assert.equal(cia.read(13), 1);
});

test("a timer can toggle PB6 and an isolated falling FLAG edge survives masking", () => {
  const cia = new Mos6526();
  cia.write(4, 2);
  cia.write(5, 0);
  cia.write(14, 7);
  assert.equal(cia.read(1), 0xff);
  advance(cia, 4);
  assert.equal(cia.read(1), 0xbf);
  advance(cia, 3);
  assert.equal(cia.read(1), 0xff);
  cia.flagPin(true);
  assert.equal(cia.read(13), 0x11);
  cia.flagPin(true);
  assert.equal(cia.read(13), 0);
  cia.flagPin(false);
  cia.flagPin(true);
  assert.equal(cia.read(13), 0x10);
});

test("the TOD latch holds 11:59:59.9 across noon and the alarm compares the running clock", () => {
  const cia = new Mos6526();
  cia.write(14, 0x80);
  cia.write(15, 0x80);
  cia.write(11, 0x92);
  cia.write(15, 0);
  cia.write(13, 0x84);
  cia.write(11, 0x11);
  cia.write(10, 0x59);
  cia.write(9, 0x59);
  cia.write(8, 9);
  assert.equal(cia.read(11), 0x11);
  for (let i = 0; i < 5; i++) cia.mains();
  cia.tick();
  assert.equal(cia.read(13), 0x84);
  assert.deepEqual([11, 10, 9, 8].map(i => cia.read(i)), [0x11, 0x59, 0x59, 9]);
  assert.deepEqual([11, 10, 9, 8].map(i => cia.read(i)), [0x92, 0, 0, 0]);
  cia.write(14, 0);
  for (let i = 0; i < 5; i++) cia.mains();
  assert.equal(cia.read(8), 0);
  cia.mains();
  assert.equal(cia.read(8), 1);
});

test("TOD waits for a tenths write after reset and writing hour 12 flips AM/PM", () => {
  const cia = new Mos6526();
  for (let i = 0; i < 50; i++) cia.mains();
  assert.deepEqual([11, 10, 9, 8].map(address => cia.read(address)), [1, 0, 0, 0]);
  cia.write(11, 0x12);
  cia.write(8, 0);
  assert.equal(cia.read(11), 0x92);
});
