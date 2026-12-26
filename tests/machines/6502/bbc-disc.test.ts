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
  fdc.pins(true, false, true);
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
  fdc.pins(true, false, true);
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
