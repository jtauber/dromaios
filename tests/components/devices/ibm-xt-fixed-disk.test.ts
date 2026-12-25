import assert from "node:assert/strict";
import { test } from "node:test";
import { IbmXtFixedDisk } from "../../../src/components/devices/generated/ibm-xt-fixed-disk.js";

function command(disk: IbmXtFixedDisk, op: number, head = 0, sector = 0, cylinder = 0, count = 1) {
  disk.write(2, 0);
  assert.equal(disk.read(1), 0x0d);
  for (const byte of [op, head, sector, cylinder, count, 5]) disk.write(0, byte);
  assert.equal(disk.read(1), 8);
  disk.advanceMicroseconds(1000);
}

test("IBM fixed disk selection, parameters and completion are distinct phases", () => {
  const disk = new IbmXtFixedDisk();
  assert.equal(disk.read(2), 0x0f);
  assert.equal(disk.read(0), 0xff);
  command(disk, 0x0c);
  const parameters = [1, 50, 4, 1, 50, 0, 0, 11];
  for (const byte of parameters) {
    assert.equal(disk.status(), 9);
    disk.write(0, byte);
  }
  assert.deepEqual(disk.snapshot().parameters, parameters);
  assert.equal(disk.status(), 0x0f);
  disk.write(3, 2);
  assert.equal(disk.irq(), true);
  assert.equal(disk.read(1), 0x2f);
  assert.equal(disk.read(0), 0);
  assert.equal(disk.status(), 0);
  assert.equal(disk.irq(), false);
});

test("IBM fixed disk errors retain the failing command address across Request Sense", () => {
  const disk = new IbmXtFixedDisk();
  command(disk, 0);
  assert.equal(disk.read(0), 2);
  disk.attach(true);
  for (const [op, head, sector, cylinder, count, error] of [
    [1, 0x20, 0, 0, 1, 4], // absent drive 1
    [8, 4, 0, 0, 1, 0xa1], [10, 0, 17, 0, 1, 0xa1], [5, 0, 0x40, 50, 1, 0xa1],
    [8, 3, 0x50, 49, 2, 0xa1], // last sector cannot start a two-sector read
    [0xff, 0, 0, 0, 1, 0x20],
  ] as const) {
    command(disk, op, head, sector, cylinder, count);
    assert.equal(disk.dreq(), false);
    assert.equal(disk.read(0), (head & 0x20) | 2);
    command(disk, 3, head & 0x20);
    assert.equal(disk.status(), 0x0b);
    assert.deepEqual(Array.from({ length: 4 }, () => disk.read(0)), [error, head, sector, cylinder]);
    assert.equal(disk.status(), 0x0f);
    assert.equal(disk.read(0), head & 0x20);
  }
});

test("IBM fixed disk times commands, gates DREQ3 and addresses the diagnostic cylinder", () => {
  const disk = new IbmXtFixedDisk();
  disk.attach(true);
  disk.write(2, 0);
  for (const byte of [8, 3, 0x50, 49, 1, 5]) disk.write(0, byte);
  disk.advanceMicroseconds(999);
  const restored = new IbmXtFixedDisk(disk.snapshot());
  assert.equal(restored.status(), 8);
  restored.advanceMicroseconds(1);
  assert.equal(restored.dreq(), false);
  restored.write(3, 3);
  assert.equal(restored.dreq(), true);
  assert.equal(restored.mediaOffset(), 306 * 4 * 17 * 512 - 512);
  restored.write(1, 0);
  assert.equal(restored.dreq(), false);
  assert.equal(restored.status(), 0);
  assert.equal(restored.snapshot().present, true);
  assert.throws(() => new IbmXtFixedDisk({ ...disk.snapshot(), delay: 0 }), /Invalid/);
  assert.throws(() => new IbmXtFixedDisk({ ...disk.snapshot(), position: 512 }), /Invalid/);
});
