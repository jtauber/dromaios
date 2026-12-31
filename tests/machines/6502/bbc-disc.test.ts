import assert from "node:assert/strict";
import { test } from "node:test";
import { Intel8271 } from "../../../src/components/devices/generated/intel-8271.js";
import { BbcDrive, discCapacity } from "../../../src/machines/6502/bbc-micro/drive.js";

function command(fdc: Intel8271, opcode: number, ...parameters: number[]) {
  fdc.write(0, opcode);
  for (const byte of parameters) fdc.write(1, byte);
}

function select(fdc = new Intel8271()) {
  command(fdc, 0x35, 0x0d, 12, 10, 0xc8);
  command(fdc, 0x3a, 0x23, 0x48);
  return fdc;
}

test("8271 drive status qualifies Ready, seek completion and data use separate NMI edges", () => {
  const fdc = select();
  command(fdc, 0x69, 0);
  assert.equal(fdc.read(1), 0x10); // No disc ready.
  fdc.acknowledge();
  fdc.pins(true, false, true, false);
  command(fdc, 0x6c);
  assert.equal(fdc.read(1), 0x8b);
  command(fdc, 0x6c);
  assert.equal(fdc.read(1), 0x8f);
  command(fdc, 0x69, 0);
  assert.equal(fdc.status(), 0x18);
  assert.equal(fdc.inspect(1), 0);
  assert.equal(fdc.read(0), 0x18);
  assert.equal(fdc.read(1), 0);
  assert.equal(fdc.status(), 0);
  assert.ok(fdc.pending());
  fdc.acknowledge();

  command(fdc, 0x53, 0, 0, 0x21);
  fdc.header(1); fdc.receive(0x99);
  assert.equal(fdc.status(), 0x80);
  fdc.header(0); fdc.receive(0x45);
  assert.equal(fdc.status(), 0x8c);
  assert.equal(fdc.inspect(4), 0x45);
  assert.ok(fdc.pending());
  fdc.acknowledge();
  assert.equal(fdc.status(), 0x8c);
  assert.equal(fdc.read(7), 0x45);
  assert.equal(fdc.status(), 0x80);
  assert.ok(!fdc.pending());
  fdc.receive(1);
  assert.ok(fdc.pending());
  fdc.acknowledge();
  fdc.receive(2);
  assert.ok(fdc.pending());
  assert.equal(fdc.read(1), 0x0a); // Missed byte.
});

test("8271 rejects a write to protected media and times out a missing ID before unloading", () => {
  const fdc = select();
  fdc.pins(true, false, true, false);
  command(fdc, 0x4b, 0, 0, 0x21);
  assert.equal(fdc.read(1), 0x12);
  command(fdc, 0x53, 0, 10, 0x21);
  fdc.revolution(); fdc.revolution();
  assert.equal(fdc.status(), 0x80);
  fdc.revolution();
  assert.equal(fdc.read(1), 0x18);
  for (let i = 0; i < 11; i++) fdc.revolution();
  assert.ok(fdc.motor());
  fdc.revolution();
  assert.ok(!fdc.motor());
});

test("Drive 0 replays spin-up, a two-track seek and two sectors with an outstanding byte request", () => {
  let fdc = new Intel8271(), drive = new BbcDrive(fdc, 0), tick = 0;
  const image = Buffer.alloc(22 * 256);
  for (let i = 0; i < 512; i++) image[20 * 256 + i] = i ^ (i >> 8);
  drive.mount(image);
  select(fdc);
  drive.sync(0);
  function until(done: () => boolean) {
    const limit = tick + 2_000_000;
    while (!done() && tick < limit) drive.tick(++tick);
    assert.ok(done());
  }
  function restore() {
    fdc = new Intel8271(fdc.snapshot());
    drive = new BbcDrive(fdc, tick, drive.snapshot());
  }
  until(() => tick === 300_000);
  restore();
  until(() => drive.position === 1 && fdc.snapshot().ready);
  const start = tick;
  command(fdc, 0x53, 2, 0, 0x22);
  drive.sync(tick);
  assert.throws(() => drive.eject(), /transfer/);
  assert.equal(fdc.head(), 1);
  until(() => fdc.head() === 2);
  assert.equal(tick - start, 48_000);
  restore();
  until(() => !fdc.timing());
  assert.equal(tick - start, 136_000);
  const bytes = [];
  for (let i = 0; i < 512; i++) {
    until(() => fdc.pending());
    if (i === 127) restore();
    assert.equal(fdc.status(), 0x8c);
    fdc.acknowledge();
    bytes.push(fdc.read(4));
  }
  assert.deepEqual(bytes, Array.from(image.subarray(20 * 256)));
  assert.equal(fdc.status(), 0x80);
  until(() => fdc.pending());
  assert.equal(fdc.read(1), 0);
  drive.eject();
  assert.equal(drive.size, 0);
});

test("Drive 0 rejects malformed images, impossible mechanical state and inconsistent controller counters", () => {
  const fdc = new Intel8271(), drive = new BbcDrive(fdc, 0);
  for (const length of [0, 257, discCapacity + 256]) assert.throws(() => drive.mount(new Uint8Array(length)));
  const state = fdc.snapshot(), surface = drive.snapshot();
  for (const change of [{ head: 80 }, { busy: true, parameters: 2, received: 3 }, { matched: true }, { count: 257 }]) {
    assert.throws(() => new Intel8271({ ...state, ...change }));
  }
  for (const change of [{ speed: 0 }, { position: 3125 }, { changed: 1 }, { image: Array(256).fill(0) }]) {
    assert.throws(() => new BbcDrive(fdc, 0, { ...surface, ...change }));
  }
});

test("The 8271 requests two bytes ahead of the surface and aborts a late write without erasing the sector", () => {
  const fdc = select();
  fdc.pins(true, false, true, true);
  command(fdc, 0x6c);
  assert.equal(fdc.read(1), 0x83);
  command(fdc, 0x4b, 0, 0, 0x21);
  fdc.header(0);
  assert.ok(fdc.writing());
  fdc.writeCell(45);
  assert.equal(fdc.status(), 0x8c);
  fdc.acknowledge();
  fdc.write(4, 0x81);
  assert.equal(fdc.status(), 0x80);
  fdc.writeCell(46);
  assert.ok(fdc.pending());
  fdc.acknowledge();
  fdc.write(7, 0x42);
  assert.equal(fdc.outputByte(), 0x81);
  assert.equal(fdc.inspect(4), 0x42);
  fdc.writeCell(47);
  assert.equal(fdc.outputByte(), 0x42);
  fdc.acknowledge();
  fdc.writeCell(48); // No third byte.
  assert.equal(fdc.status(), 0x18);
  assert.ok(fdc.pending() && !fdc.writing());
  assert.equal(fdc.read(1), 0x0a);
  fdc.reset();
  assert.ok(fdc.writable());
});

test("Drive 0 replays two 256-byte writes with distinct host and shift bytes, then reads them through the controller", () => {
  const original = Buffer.alloc(256, 0x55);
  const bytes = Uint8Array.from({ length: 512 }, (_, i) => (i * 13 + (i >> 8)) & 255);
  let fdc = new Intel8271(), drive = new BbcDrive(fdc, 0), tick = 0;
  function wait(ready: () => boolean) {
    const limit = tick + 2_000_000;
    while (!ready() && tick < limit) drive.tick(++tick);
    assert.ok(ready());
  }
  function request() {
    wait(() => fdc.pending());
    fdc.acknowledge();
    assert.equal(fdc.status(), 0x8c);
  }
  function result() {
    wait(() => fdc.pending());
    fdc.acknowledge();
    assert.equal(fdc.status(), 0x18);
    assert.equal(fdc.read(1), 0);
  }
  assert.throws(() => drive.makeWritable(), /Insert/);
  drive.mount(original);
  select(fdc);
  drive.sync(0);
  wait(() => drive.position === 1 && fdc.snapshot().ready);
  command(fdc, 0x4b, 0, 0, 0x22);
  assert.equal(fdc.read(1), 0x12);
  fdc.acknowledge();
  assert.deepEqual(Buffer.from(drive.exportSsd()), original);
  drive.makeWritable();
  assert.equal(drive.size, discCapacity);
  const committed: number[] = [];
  const completed: number[] = [];
  drive.sectorWritten = (sector, clock) => {
    assert.equal(clock, tick);
    assert.equal(committed.length, (sector + 1) * 256);
    completed.push(sector);
  };
  drive.byteWritten = (offset, value, previous) => {
    assert.equal(offset, committed.length);
    assert.equal(previous, offset < 256 ? 0x55 : 0);
    committed.push(value);
  };
  command(fdc, 0x4b, 0, 0, 0x22);
  let half;
  for (const [i, byte] of bytes.entries()) {
    request();
    assert.equal(drive.requestOffset(true), i);
    assert.equal(drive.requestOffset(false), undefined);
    fdc.write(4, byte);
    assert.equal(drive.requestOffset(true), undefined);
    if (i === 129) {
      assert.deepEqual(committed, [...bytes.slice(0, 128)]);
      assert.equal(drive.recorded, 128);
      assert.equal(fdc.outputByte(), bytes[128]);
      assert.equal(fdc.inspect(4), bytes[129]);
      assert.deepEqual(drive.image(0, 128), bytes.slice(0, 128));
      assert.equal(drive.image(128, 129)[0], 0x55);
      assert.throws(() => drive.exportSsd(), /transfer/);
      assert.throws(() => drive.mount(original), /transfer/);
      assert.throws(() => drive.makeWritable(), /transfer/);
      half = { fdc: fdc.snapshot(), drive: drive.snapshot(), tick };
    }
  }
  wait(() => drive.recorded === 256);
  assert.deepEqual(completed, [0]);
  assert.equal(fdc.status(), 0x80); // Still writing CRC and trailing gap.
  result();
  assert.deepEqual(completed, [0, 1]);
  const finished = drive.snapshot(), end = tick;
  assert.deepEqual(committed, [...bytes]);
  assert.ok(half);
  tick = half.tick;
  assert.throws(() => new Intel8271({ ...half.fdc, writable: false }));
  assert.throws(() => new BbcDrive(new Intel8271(half.fdc), tick, { ...half.drive, position: half.drive.position + 1 }));
  fdc = new Intel8271(half.fdc);
  drive = new BbcDrive(fdc, tick, half.drive);
  drive.sectorWritten = sector => completed.push(sector);
  for (const byte of bytes.slice(130)) {
    request();
    fdc.write(4, byte);
  }
  result();
  assert.equal(tick, end);
  assert.deepEqual(completed, [0, 1, 0, 1]);
  assert.deepEqual(drive.snapshot(), finished);
  const image = drive.exportSsd();
  assert.deepEqual(image.slice(0, 512), bytes);
  assert.ok(image.subarray(512).every(byte => !byte));
  assert.ok(original.every(byte => byte === 0x55));
  image.fill(0);
  command(fdc, 0x53, 0, 0, 0x22);
  for (const [i, byte] of bytes.entries()) {
    request();
    assert.equal(drive.requestOffset(false), i);
    assert.equal(drive.requestOffset(true), undefined);
    assert.equal(fdc.read(4), byte);
    assert.equal(drive.requestOffset(false), undefined);
  }
  result();
  drive.eject();
  assert.ok(!drive.writable);
});
