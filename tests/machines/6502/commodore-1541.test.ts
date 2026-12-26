import assert from "node:assert/strict";
import { test } from "node:test";
import { Drive1541 } from "../../../src/machines/6502/commodore-1541/drive.js";
import { romImages } from "../../../src/machines/generated/6502/commodore-1541.js";
import { C64Bus } from "../../../src/machines/6510/commodore-64/bus.js";
import { RomImage } from "../../../src/machines/rom-image.js";
import { firmware } from "../../helpers/c64-firmware.js";

// Stand-in firmware. The VICE comparison verifies the production digest.
async function program(...bytes: number[]) {
  const image = new Uint8Array(0x4000).fill(0xea);
  image.set(bytes);
  image.set([0, 0xc0, 0, 0xf0], 0x3ffc);
  return RomImage.verify(image, romImages.dos, async () => romImages.dos.sha256);
}

test("1541 reset, RAM and ROM aliases and independent mirrored VIAs", async () => {
  const drive = new Drive1541(await program(0x78));
  const { pc, sp } = drive.machine.cpu.snapshot();
  assert.deepEqual([drive.clock, pc, sp], [6, 0xc000, 0]);
  drive.write(0x8000, 0);
  assert.equal(drive.peek(0x8000), 0x78);
  drive.write(0x6012, 0x55);
  drive.write(0x7bf2, 0x1a);
  drive.write(0x3c22, 0x6f);
  for (const base of [0, 0x2000, 0x4000, 0x6000]) {
    assert.equal(drive.peek(base + 0x12), 0x55);
    assert.equal(drive.peek(base + 0x1234), 0xff);
    assert.equal(drive.peek(base + 0x1802), 0x1a);
    assert.equal(drive.peek(base + 0x1c02), 0x6f);
  }
  assert.equal(drive.peek(0x1c01), 0x11);
  assert.equal(drive.peek(0x1c00), 0x90);
  assert.equal(drive.step().after.pc, 0xc001);
});

test("1541 motor falling edge signals SO once, including across a checkpoint", async () => {
  const rom = await program(0xb8, 0xa9, 0, 0x8d, 0, 0x1c, 0xb8); // CLV, LDA #0, STA ORB, CLV
  const drive = new Drive1541(rom);
  drive.write(0x1c00, 4);
  drive.write(0x1c02, 4);
  drive.step();
  drive.step();
  const saved = drive.snapshot();
  for (const d of [drive, new Drive1541(rom, saved)]) {
    const off = d.step();
    assert.equal(off.before.flags.v, false);
    assert.equal(off.after.flags.v, true);
    d.step();
    d.write(0x1c00, 4);
    d.write(0x1c00, 0);
    assert.equal(d.machine.cpu.snapshot().flags.v, false);
  }
});

test("1541 ATN pulls DATA low in hardware before either CPU runs. Only port A clears CA1", async () => {
  const drive = new Drive1541(await program(0x58)); // CLI
  drive.write(0x1802, 0x1a);
  drive.write(0x180c, 1);
  drive.write(0x180e, 0x82);
  drive.computer(8, 0); // Released by DDRA.
  assert.equal(drive.computerPins, 0xff);
  drive.computer(8, 8);
  assert.equal(drive.computerPins, 0x7f);
  assert.equal(drive.peek(0x1800), 0x81);
  drive.write(0x1800, 0x10); // ATNA takes over.
  assert.equal(drive.computerPins, 0xff);
  drive.write(0x1800, 0x18);
  drive.computer(0x28, 0x38); // Drive holds clock, host holds data.
  assert.equal(drive.computerPins, 0x3f);
  assert.equal(drive.peek(0x1800), 0x9d);
  assert.equal(drive.peek(0x180d), 0x82);
  assert.equal(drive.step().after.pendingInterrupt, undefined);
  assert.equal(drive.step().after.pendingInterrupt, "irq");
  assert.equal(drive.step().after.pc, 0xf000);
  drive.peek(0x1801);
  assert.equal(drive.machine.serial.irq(), true);
  drive.machine.memory.read(0x1801);
  assert.equal(drive.machine.serial.irq(), false);
});

test("1541 indexed VIA reads distinguish the provisional and final addresses", async () => {
  // LDX #2, LDA $1BFF,X reads the serial port at $1B01 on the way to $1C01.
  const drive = new Drive1541(await program(0xa2, 2, 0xbd, 0xff, 0x1b));
  drive.write(0x180c, 1);
  drive.computer(8, 8);
  assert.equal(drive.peek(0x180d), 2);
  drive.step();
  assert.equal(drive.step().after.a, 0x11);
  assert.equal(drive.peek(0x180d), 0);
  assert.equal(drive.clock, 13);
});

test("1541 timer underflows and CA1 share IRQ but keep independent flags", async () => {
  const drive = new Drive1541(await program(0x58, 0x4c, 1, 0xc0));
  drive.write(0x1c0b, 0x40);
  drive.write(0x1c0e, 0xc0);
  drive.write(0x1c04, 2);
  drive.write(0x1c05, 0);
  drive.step();
  assert.equal(drive.peek(0x1c0d), 0);
  drive.step();
  assert.equal(drive.peek(0x1c0d), 0xc0);
  assert.equal(drive.step().after.pendingInterrupt, "irq");
  drive.write(0x180c, 1);
  drive.write(0x180e, 0x82);
  drive.computer(8, 8);
  drive.step();
  drive.machine.memory.read(0x1c04);
  assert.equal(drive.peek(0x1c0d), 0);
  assert.equal(drive.peek(0x180d), 0x82);
});

test("PAL and drive clocks stay together across VIC-II holds and restoration during attention", async () => {
  const drive = await program(
    0xa9, 0x1a, 0x8d, 2, 0x18, // enable IEC outputs
    0xa9, 1, 0x8d, 12, 0x18,  // rising edge on CA1
    0xad, 0, 0x18, 0x10, 0xfb, // wait for ATN
    0xa9, 0x18, 0x8d, 0, 0x18, // acknowledge and pull CLK low
    0xe6, 0x10, 0x4c, 0x14, 0xc0,
  );
  const rom = { ...firmware, drive };
  const host = C64Bus.powerOn(rom);
  assert.equal(host.clock, 6);
  assert.equal(host.drive!.clock, 6);
  const start = host.snapshot();
  const board = new C64Bus(rom, { ...start,
    hardware: { ...start.hardware, cpu: { ...start.hardware.cpu, pc: 0xc000 } } });
  [0x78, 0x4c, 1, 0xc0].forEach((value, i) => board.write(0xc000 + i, value));
  board.write(0xd011, 0x1b);
  board.write(0xdd00, 7);
  board.write(0xdd02, 0x3f);
  while (board.clock < 80) board.step();
  assert.equal(board.peek(0xdd00), 0xc7);
  board.write(0xdd00, 0x0f);
  assert.equal(board.peek(0xdd00), 0x4f);
  const saved = board.snapshot(), unit = saved.drive!;
  assert.equal(unit.serial.ca1, true);
  assert.throws(() => new C64Bus(firmware, saved), /snapshot/);
  assert.throws(() => new C64Bus(rom, C64Bus.powerOn(firmware).snapshot()), /snapshot/);
  assert.throws(() => new C64Bus(rom, { ...saved, drive: { ...unit, clock: { ticks: 6 } } }), /clocks/);
  assert.throws(() => new C64Bus(rom, { ...saved, drive: { ...unit,
    serial: { ...unit.serial, ca1: false } } }), /wiring/);
  function run(bus: C64Bus) {
    let waits = 0;
    while (bus.clock < 20_000) {
      waits += bus.step().waits;
      const ahead = bus.drive!.clock - Math.floor(bus.clock * 1_000_000 / 985_248);
      assert.ok(ahead >= 0 && ahead <= 6);
    }
    assert.ok(waits > 0);
    assert.equal(bus.peek(0xdd00), 0x8f);
    assert.equal(bus.videoBank, 0);
    assert.equal(bus.peek(0x10), 0);
    assert.notEqual(bus.drive!.peek(0x10), 0);
    return bus.snapshot();
  }
  assert.deepEqual(run(new C64Bus(rom, JSON.parse(JSON.stringify(saved)))), run(board));
});
