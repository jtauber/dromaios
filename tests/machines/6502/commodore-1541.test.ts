import assert from "node:assert/strict";
import { test } from "node:test";
import { D64, d64Size, sectorOffset } from "../../../src/machines/6502/commodore-1541/disk.js";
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

test("D64 sectors, sync marks and GCR checksums across all four densities", () => {
  assert.equal(d64Size, 174_848);
  assert.throws(() => new D64(new Uint8Array(d64Size + 683), "errors.d64"), /35-track/);
  assert.throws(() => sectorOffset(18, 19));
  assert.throws(() => sectorOffset(36, 0));
  assert.equal(sectorOffset(35, 16), d64Size - 256);
  assert.equal(sectorOffset(18, 1), 0x16600);
  const bytes = new Uint8Array(d64Size);
  bytes.set([0x36, 0x34], 0x165a2);
  const tracks = [[17, 3, 21, 7692], [18, 2, 19, 7142], [25, 1, 18, 6666], [35, 0, 17, 6250]] as const;
  const payload = Uint8Array.from({ length: 256 }, (_, i) => i);
  payload[255] = 0;
  for (const [track] of tracks) bytes.set(payload, sectorOffset(track, 1));
  const disk = new D64(bytes, "pattern.d64");
  bytes.fill(0);
  // Decode the bit stream at the head independently, including blocks
  // which straddle the end of one revolution and the start of the next.
  function decode(bits: string) {
    const alphabet = ".........801.C45..23.F67.9AB.DE.";
    const hex = bits.match(/.{5}/g)!.map(group => alphabet[parseInt(group, 2)]).join("");
    assert.ok(!hex.includes("."));
    return Array.from(Buffer.from(hex, "hex"));
  }
  for (const [track, zone, sectors, length] of tracks) {
    let bits = "";
    for (let position = 0; position < 200_000; position++) {
      const level = disk.sample(track, position, zone);
      if (level !== undefined) bits += +level;
    }
    assert.equal(bits.length, length * 8);
    const start = bits.indexOf("1".repeat(40) + "0101001001"); // GCR $08
    assert.ok(start >= 0);
    const blocks = (bits.slice(start) + bits.slice(0, start)).split(/1{40,}/).slice(1);
    assert.equal(blocks.length, sectors * 2);
    const seen = new Set<number>();
    for (let i = 0; i < blocks.length; i += 2) {
      const header = decode(blocks[i]!.slice(0, 80)), sector = header[2]!;
      seen.add(sector);
      assert.deepEqual(header, [8, track ^ sector ^ 2, sector, track, 0x34, 0x36, 15, 15]);
      if (sector === 1) assert.deepEqual(decode(blocks[i + 1]!.slice(0, 2600)), [7, ...payload, 255, 0, 0]);
    }
    assert.equal(seen.size, sectors);
  }
});

test("1541 can find track 12 after reset with the directory density selected", () => {
  const disk = new D64(new Uint8Array(d64Size), "reset.d64", true);
  let bits = "";
  for (let position = 0; position < 200_000; position++) {
    const level = disk.sample(12, position, 2);
    assert.equal(level, disk.sample(12, position, 3));
    assert.equal(disk.sample(12, position, 2, "write"), undefined);
    assert.equal(disk.sample(12, position, 1), undefined);
    if (level !== undefined) bits += +level;
  }
  assert.equal(bits.split("1".repeat(40) + "0101001001").length - 1, 21); // GCR $08 headers
});

test("1541 resumes a partly shifted GCR byte with the same SO edges, head, spindle and protected media", async () => {
  const rom = await program(0xb8, 0x4c, 0, 0xc0); // CLV, JMP $C000
  const drive = new Drive1541(rom);
  drive.mount(new D64(new Uint8Array(d64Size), "empty.d64"));
  drive.write(0x1c00, 0x4e);
  drive.write(0x1c02, 0x6f);
  drive.write(0x1c0c, 0xee);
  assert.ok(drive.motor && drive.lamp);
  assert.equal(drive.peek(0x1c00) & 0x10, 0);
  assert.equal(drive.track, 18);
  for (let i = 0; i < 5; i++) drive.step();
  const saved = drive.snapshot();
  assert.ok(saved.board.bits > 0 && saved.board.bits < 8);
  assert.throws(() => new Drive1541(rom, { ...saved, position: 200_000 }), /spindle/);
  assert.throws(() => new Drive1541(rom, { ...saved, disk: null }), /spindle/);
  assert.throws(() => new Drive1541(rom, { ...saved, disk: { ...saved.disk!, bytes: [0] } }), /D64/);
  function read(d: Drive1541) {
    const edges = [];
    let sync = false;
    while (d.clock < 15_000) {
      const record = d.step();
      assert.equal(record.after.flags.v, d.machine.cpu.snapshot().flags.v);
      if (!record.before.flags.v && record.after.flags.v) edges.push([d.position, d.sector, d.peek(0x1c01)]);
      if (!(d.peek(0x1c00) & 0x80)) sync = true;
    }
    assert.ok(sync && edges.length > 300);
    return { edges, state: d.snapshot() };
  }
  assert.deepEqual(read(new Drive1541(rom, JSON.parse(JSON.stringify(saved)))), read(drive));
  drive.write(0x1c00, 0x4d);
  assert.equal(drive.track, 17.5);
  assert.equal(drive.sector, undefined);
  const angle = drive.position;
  drive.write(0x1c00, 0x48);
  drive.step();
  assert.equal(drive.position, angle);
  drive.mount(null);
  assert.equal(drive.peek(0x1c00) & 0x90, 0x80, "the jacket still covers the sensor");
  const ejected = new Drive1541(rom, { ...drive.snapshot(), changing: 1 });
  ejected.step();
  assert.equal(ejected.peek(0x1c00) & 0x90, 0x90, "empty slot");
});

test("D64 accepts a complete GCR field after a non-aligned sync and leaves bad or protected writes alone", () => {
  // At density 0 every cell takes four clocks. Borrow a real encoded
  // sector from a second image, allowing for wrap at index.
  const source = new Uint8Array(d64Size);
  const start = sectorOffset(35, 0);
  source[start] = 0x81;
  source[start + 255] = 0x42;
  const reference = new D64(source, "source.d64");
  let position = 0;
  while (position < 200_000 && reference.sector(35, position) !== 16) position++;
  while (position < 400_000 && reference.sector(35, position % 200_000) !== 0) position++;
  assert.ok(position < 400_000);
  // Start three cells before the five sync bytes, after header and gap.
  const first = position + (24 * 8 - 3) * 4;
  const count = 3 + 40 + 325 * 8;
  const end = (first + count * 4) % 200_000;
  const bits = Array.from({ length: count }, (_, i) => +reference.sample(35, (first + i * 4 + 3) % 200_000, 0)!);
  const blank = new D64(new Uint8Array(d64Size), "blank.d64");
  const disk = blank.writableCopy();
  const stream = () => bits.map((_, i) => +disk.sample(35, (first + i * 4 + 3) % 200_000, 0)!);
  const old = stream();
  assert.equal(blank.record(35, end, bits), false);
  assert.equal(disk.record(35, end, bits.slice(0, -40)), false);
  const bad = bits.slice();
  bad.fill(0, 43, 48); // Illegal GCR symbol.
  assert.equal(disk.record(35, end, bad), false);
  // Another valid group in place of the first data nibble breaks the XOR.
  bad.splice(43, 15, ...bits.slice(43, 53), 0, 1, 0, 1, 0);
  assert.equal(disk.record(35, end, bad), false);
  assert.deepEqual(stream(), old);
  assert.equal(disk.lastWrite, undefined);
  assert.equal(disk.record(35, end, bits), true);
  const firstWrite = disk.lastWrite;
  assert.deepEqual(firstWrite, { track: 35, sector: 0 });
  assert.equal(disk.record(35, end, bits), true);
  assert.notEqual(disk.lastWrite, firstWrite);
  assert.deepEqual(stream(), bits);
  assert.deepEqual(disk.exportD64(), source);
  assert.equal(blank.exportD64()[start], 0);
  disk.exportD64().fill(0);
  assert.equal(disk.exportD64()[start], 0x81);
  const { bytes, name } = disk.snapshot();
  assert.equal(D64.restore({ bytes, name }).writable, false);
  assert.throws(() => D64.restore({ bytes, name, writable: 1 as unknown as boolean }), /permission/);
});

test("1541 reloads the write shifter from port A on each eighth bit and resumes between edges", async () => {
  const rom = await program(0xb8, 0x4c, 0, 0xc0);
  const drive = new Drive1541(rom);
  drive.mount(new D64(new Uint8Array(d64Size), "blank.d64"));
  drive.write(0x1c00, 0x46); // T18, motor on, 28 clocks per byte
  drive.write(0x1c02, 0x6f);
  assert.equal(drive.peek(0x1c00) & 16, 0);
  drive.makeWritable();
  assert.equal(drive.peek(0x1c00) & 16, 16);
  drive.write(0x1c03, 0xff);
  drive.write(0x1c0c, 0xce);
  drive.write(0x1c01, 0xff);
  assert.equal(drive.peek(0x1c01), 0xff);
  while (drive.clock < 78) drive.step();
  const half = drive.snapshot();
  assert.equal(half.recording!.length, 20);
  assert.deepEqual(half.recording!.slice(8), Array(12).fill(1));
  assert.equal(half.board.bits, 4);
  assert.throws(() => new Drive1541(rom, { ...half, recording: [2] }), /write channel/);
  assert.throws(() => new Drive1541(rom, { ...half, disk: { ...half.disk!, writable: false } }), /write channel/);
  function finish(d: Drive1541) {
    d.write(0x1c01, 0xa2);
    while (d.clock < 120) d.step();
    assert.deepEqual(d.snapshot().recording!.slice(24, 32), [1, 0, 1, 0, 0, 0, 1, 0]);
    d.write(0x1c0c, 0xee);
    assert.equal(d.writtenBits, 0);
    assert.ok(d.disk!.exportD64().every(byte => !byte));
    return d.snapshot();
  }
  assert.deepEqual(finish(drive), finish(new Drive1541(rom, JSON.parse(JSON.stringify(half)))));
});

test("swapping two writable disks pulses PB4 even with the motor off, including across restore", async () => {
  const rom = await program(0x4c, 0, 0xc0);
  const drive = new Drive1541(rom);
  const first = new D64(new Uint8Array(d64Size), "first.d64").writableCopy();
  drive.mount(first);
  drive.step();
  const sensor = (d: Drive1541) => d.peek(0x1c00) & 0x10;
  assert.equal(sensor(drive), 0x10);
  drive.mount(new D64(first.exportD64(), "second.d64").writableCopy());
  const swap = drive.snapshot();
  assert.equal(swap.changing, 1_800_000);
  assert.throws(() => new Drive1541(rom, { ...swap, changing: 1_800_001 }), /disk change/);
  assert.throws(() => new Drive1541(rom, { ...swap, changing: 750_000 }), /wiring/);
  // Start one drive clock before each edge and let the VIA see it during JMP.
  let current = drive;
  for (const [changing, before, after] of [[1_200_001, 0, 16], [600_001, 16, 0], [1, 0, 16]] as const) {
    current = new Drive1541(rom, { ...current.snapshot(), changing });
    assert.equal(sensor(current), before);
    current.step();
    assert.equal(sensor(current), after);
    assert.equal(current.position, 0);
  }
  assert.ok(!current.changing);
  assert.equal(current.disk!.name, "second.d64");
});

test("CIA2 publishes ATN after the drive catches up to the C64 write cycle", async () => {
  // At clock 9 the drive is about to sample the cable. The 6510 store
  // ends on clock 10. Only the second LDA should see ATN asserted.
  const drive = await program(0xa5, 0, 0xad, 0, 0x18, 0xad, 0, 0x18);
  const rom = { ...firmware, drive };
  const initial = C64Bus.powerOn(rom).snapshot();
  const cpu = { ...initial.hardware.cpu, pc: 0xc000, a: 0x0f };
  const bus = new C64Bus(rom, { ...initial, hardware: { ...initial.hardware, cpu } });
  bus.write(0xdd00, 7);
  bus.write(0xdd02, 0x3f);
  [0x8d, 0, 0xdd, 0xea, 0xea].forEach((value, i) => bus.write(0xc000 + i, value));
  const unit = bus.drive!;
  bus.step();
  assert.equal(bus.clock, 10);
  assert.equal(unit.machine.cpu.snapshot().a & 0x80, 0);
  assert.equal(unit.peek(0x1800) & 0x80, 0x80);
  bus.step();
  bus.step();
  assert.equal(unit.machine.cpu.snapshot().a & 0x80, 0x80);
});
