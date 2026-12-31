import assert from "node:assert/strict";
import { test } from "node:test";
import { create8088PcXtFixed } from "../../../../src/machines/generated/8088/pc-xt-fixed.js";
import { create8088PcXt } from "../../../../src/machines/generated/8088/pc-xt.js";
import { xtFixedDiskSize } from "../../../../src/machines/8088/pc-xt/fixed-disk.js";

const sockets = { bios: null, basic: null, font: null, adapter: null };
type Machine = ReturnType<typeof create8088PcXtFixed>;

function fixture(image: Uint8Array) {
  const machine = create8088PcXtFixed(sockets);
  machine.io.setFixedDisk(image);
  machine.reset();
  for (const [port, byte] of [[0x20, 0x13], [0x21, 8], [0x21, 9], [0x21, 0xdf]] as const) {
    machine.ports.writePort(port, byte);
  }
  return machine;
}

// Start two bytes before a 64 KiB wrap. The XT page latch must remain at 3.
function start({ ports, io }: Machine, op: number, size: number, count = 1) {
  const mode = op === 0x0a || op === 0x0f ? 0x4b : 0x47;
  for (const [port, byte] of [[0x0c, 0], [0x0b, mode], [6, 0xfe], [6, 0xff], [0x82, 0xf3],
    [7, (size - 1) & 255], [7, (size - 1) >>> 8], [0x322, 0], [0x323, 3]] as const) {
    ports.writePort(port, byte);
  }
  assert.equal(ports.readPort(0x321), 0x0d);
  // Cylinder 255, head 3, sector 16. The next sector starts cylinder 256.
  for (const byte of [op, 3, 16, 255, count, 5]) ports.writePort(0x320, byte);
  assert.equal(ports.readPort(0x321), 8);
  io.advanceOscillatorTicks(14_319);
  assert.equal(ports.readPort(8) & 0x80, 0x80);
  ports.writePort(0x0a, 3);
}

function finish({ io, ports }: Machine, status = 0) {
  assert.equal(io.fixedDiskState().dreq, false);
  assert.equal(io.irq, true);
  assert.equal(io.acknowledge(), 13);
  ports.writePort(0x20, 0x20);
  assert.equal(ports.readPort(0x321), 0x2f);
  assert.equal(ports.readPort(0x320), status);
  assert.equal(ports.readPort(0x321), 0);
  assert.equal(ports.readPort(8) & 8, 8);
}

const offset = (256 * 4 * 17 - 1) * 512;
const address = (i: number) => 0x30000 + ((0xfffe + i) & 0xffff);

test("XT channel 3 crosses cylinder 255, wraps the DMA address and resumes a sector read", () => {
  const image = new Uint8Array(xtFixedDiskSize);
  const bytes = Uint8Array.from({ length: 1024 }, (_, i) => (i * 13 + (i >>> 8)) & 255);
  image.set(bytes, offset);
  const machine = fixture(image);
  image.fill(0);
  assert.throws(() => machine.io.setInterruptLine(5, true), /IRQ5/);
  assert.equal(machine.ports.readPort(0x322), 0x0f);
  start(machine, 8, bytes.length, 2);
  assert.throws(() => machine.io.setFixedDisk(new Uint8Array(512)), /image/);
  function transfer(current: Machine, from: number, to: number) {
    for (let i = from; i < to; i++) {
      const dma = current.io.serviceDma(current.memory);
      assert.equal(dma?.channel, 3);
      assert.equal(dma.direction, "disk-to-memory");
      assert.equal(dma.address, address(i));
      assert.equal(dma.offset, offset + i);
      assert.equal(dma.terminal, i === bytes.length - 1);
      assert.equal(current.memory.read(address(i)), bytes[i]);
    }
  }
  transfer(machine, 0, 257);
  const saved = machine.snapshot();
  const resumed = create8088PcXtFixed(sockets, JSON.parse(JSON.stringify(saved)));
  for (const current of [machine, resumed]) {
    transfer(current, 257, 1024);
    finish(current);
  }
  assert.deepEqual(resumed.io.snapshot(), machine.io.snapshot());
  assert.throws(() => create8088PcXtFixed(sockets, { ...saved, io: { ...saved.io,
    fixedDisk: { ...saved.io.fixedDisk, tracks: null } } }), /match/);
});

test("XT fixed disk buffers one complete sector across checkpoint restore, and rejects a short write", () => {
  const original = new Uint8Array(xtFixedDiskSize);
  const machine = fixture(original);
  const payload = Uint8Array.from({ length: 512 }, (_, i) => (i ^ 0x9a) & 255);
  payload.forEach((value, i) => machine.memory.write(address(i), value));
  start(machine, 0x0a, 512);
  machine.ports.writePort(0x0b, 0x47);
  assert.throws(() => machine.io.serviceDma(machine.memory), /direction/);
  machine.ports.writePort(0x0b, 0x4b);
  for (let i = 0; i < 256; i++) machine.io.serviceDma(machine.memory);
  assert.equal(machine.io.exportFixedDisk()![offset], 0);
  const saved = machine.snapshot();
  for (const current of [machine, create8088PcXtFixed(sockets, saved)]) {
    for (let i = 256; i < 512; i++) current.io.serviceDma(current.memory);
    finish(current);
    const exported = current.io.exportFixedDisk()!;
    assert.deepEqual(exported.slice(offset, offset + 512), payload);
    assert.equal(exported[offset - 1], 0);
    assert.equal(exported[offset + 512], 0);
    exported.fill(0);
  }
  assert.equal(original[offset], 0);
  machine.memory.write(address(0), 0);
  start(machine, 0x0a, 37);
  for (let i = 0; i < 37; i++) machine.io.serviceDma(machine.memory);
  finish(machine, 2);
  assert.equal(machine.io.inspectFixedDisk()!.lastWrite?.number, 1);
  machine.reset();
  assert.deepEqual(machine.io.exportFixedDisk()!.slice(offset, offset + 512), payload);
});

test("XT POST sector-buffer transfers never modify media or claim ports on a floppy-only XT", () => {
  const machine = fixture(new Uint8Array(xtFixedDiskSize));
  for (const op of [0x0f, 0x0e]) {
    start(machine, op, 512);
    for (let i = 0; i < 512; i++) {
      machine.memory.write(address(i), op === 0x0f ? i & 255 : 0);
      machine.io.serviceDma(machine.memory);
      assert.equal(machine.memory.read(address(i)), i & 255);
    }
    finish(machine);
  }
  assert.ok(!machine.io.exportFixedDisk()!.some(Boolean));
  const plain = create8088PcXt({ bios: null, basic: null, font: null });
  plain.ports.writePort(0x322, 0);
  assert.equal(plain.ports.readPort(0x321), 0xff);
  plain.io.setInterruptLine(5, true);
  assert.equal(create8088PcXt({ bios: null, basic: null, font: null }, plain.snapshot()).io.snapshot().pic.levels & 32, 32);
});
