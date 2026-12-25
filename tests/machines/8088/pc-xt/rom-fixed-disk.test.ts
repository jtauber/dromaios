import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { makeXtEgaBarsDisk } from "../../../../scripts/make-xt-ega-bars.js";
import { create8088PcXtEgaFixed, romImages as combined } from "../../../../src/machines/generated/8088/pc-xt-ega-fixed.js";
import { create8088PcXtFixed, romImages } from "../../../../src/machines/generated/8088/pc-xt-fixed.js";
import { RomImage } from "../../../../src/machines/rom-image.js";
import { xtFixedDiskSize } from "../../../../src/machines/8088/pc-xt/fixed-disk.js";
import { stepTimedXtCpu } from "../../../../src/machines/8088/pc-xt/interrupts.js";
import { checkEgaBars, runInput, scanCodes, screen } from "./rom-console.js";

type Machine = ReturnType<typeof create8088PcXtFixed | typeof create8088PcXtEgaFixed>;
const { XT_BIOS_ROM, XT_BASIC_ROM, XT_FIXED_ROM, XT_EGA_ROM, XT_DOS_DISK, XT_FIXED_DISK, XT_FIXED_EXPORT } = process.env;
const digest = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function respond(machine: Machine, input: string, expected: RegExp, limit = 3_000_000) {
  const keys = scanCodes(input);
  const { keyboardInterrupts } = runInput(machine, keys, { limit, until: steps =>
    steps % 2048 === 0 && expected.test(screen(machine).filter(Boolean).join("\n")) });
  if (keys.length) assert.equal(keyboardInterrupts, keys.length); // POST also receives keyboard self-test bytes.
}

function startDos(machine: Machine, drive: "A" | "C") {
  respond(machine, "", /Enter new date \(mm-dd-yy\):$/, 28_000_000);
  respond(machine, "\n", /Enter new time:$/);
  respond(machine, "\n", new RegExp(drive + ">$"));
  assert.ok(screen(machine).includes("Microsoft(R) MS-DOS(R)  Version 3.30"));
}

function partition(machine: Machine) {
  // Let FDISK finish drawing each field and flushing typeahead before accepting the default.
  for (const [input, prompt] of [
    ["FDISK\n", /FDISK Options\n.*Enter choice: \[1\]/s],
    ["\n", /Create DOS Partition\n.*Enter choice: \[1\]/s],
    ["\n", /partition active .*\[Y\]/],
  ] as const) {
    respond(machine, input, prompt);
    runInput(machine, [], { until: steps => steps === 20_000 });
  }
  const master: number[] = [];
  runInput(machine, scanCodes("\n"), {
    limit: 1_000_000,
    onFixedDiskByte({ address, direction, offset, terminal, value }) {
      if (direction !== "memory-to-disk" || offset >= 512) return;
      assert.equal(offset, master.length);
      assert.equal(value, machine.ram.read(address));
      assert.equal(terminal, offset === 511);
      master.push(value);
    },
    until: steps => steps % 2048 === 0 && screen(machine).includes("System will now restart"),
  });
  const disk = Buffer.from(machine.io.exportFixedDisk()!);
  assert.deepEqual(master, [...disk.subarray(0, 512)]);
  assert.equal(disk.readUInt16LE(510), 0xaa55);
  assert.equal(disk[446], 0x80);
  assert.equal(disk[450], 1); // DOS FAT12
  assert.equal(disk.readUInt32LE(454), 17);
  assert.equal(disk.readUInt32LE(458), 305 * 4 * 17 - 17);
  return disk;
}

function format(machine: Machine) {
  respond(machine, "FORMAT C: /S\n", /Proceed with Format \(Y\/N\)\?$/);
  respond(machine, "Y\n", /Format complete\nSystem transferred\n.*A>$/s, 26_000_000);
  const disk = Buffer.from(machine.io.exportFixedDisk()!);
  const boot = disk.subarray(17 * 512, 18 * 512);
  assert.equal(boot.readUInt16LE(510), 0xaa55);
  assert.equal(boot.readUInt16LE(11), 512);
  assert.equal(boot.readUInt16LE(24), 17);
  assert.equal(boot.readUInt16LE(26), 4);
  assert.equal(boot.readUInt16LE(28), 17);
  return disk;
}

function followBootstrap(machine: Machine, disk: Buffer) {
  const vector = (n: number) => Array.from({ length: 4 }, (_, i) => machine.ram.read(n * 4 + i));
  let ega = false, entered = false, bootstrap = false, stage = 0, bytes = 0, interrupted = false;
  for (let step = 0; step < 28_000_000; step++) {
    const { record, dma } = stepTimedXtCpu(machine);
    if (record.after.pc === 0xc0003) ega = true;
    if (record.after.pc === 0xc8003) {
      assert.equal(ega, "ega" in machine);
      if (ega) assert.deepEqual(vector(0x10), [0xd7, 0x0c, 0, 0xc0]);
      entered = true;
    }
    if (record.after.pc === 0xc8186) {
      assert.ok(entered);
      assert.equal(machine.ram.read(0x475), 1);
      assert.deepEqual(vector(0x0d), [0x60, 7, 0, 0xc8]);
      assert.deepEqual(vector(0x13), [0x56, 2, 0, 0xc8]);
      assert.deepEqual(vector(0x19), [0x86, 1, 0, 0xc8]);
      assert.deepEqual(vector(0x40), [0x59, 0xec, 0, 0xf0]);
      bootstrap = true;
    }
    assert.notEqual(dma?.channel, 2, "A: must be empty");
    if (bootstrap && dma?.channel === 3) {
      const offset = (stage === 0 ? 0 : 17 * 512) + bytes;
      assert.equal(dma.direction, "disk-to-memory");
      assert.equal(dma.offset, offset);
      assert.equal(dma.address, 0x7c00 + bytes);
      assert.equal(dma.value, disk[offset]);
      assert.equal(dma.terminal, bytes === 511);
      bytes++;
    }
    if (bytes === 512 && record.outcome === "accepted" && record.vector === 0x0d) interrupted = true;
    if (record.after.pc === 0x7c00) {
      assert.ok(bootstrap && interrupted);
      assert.equal(bytes, 512);
      if (++stage === 2) return;
      bytes = 0;
      interrupted = false;
    }
  }
  assert.fail("XT did not execute both the master and partition boot records");
}

test("IBM 5000059: DOS partitions and formats a blank drive, then cold-boots from C: with A: empty", {
  skip: !(XT_BIOS_ROM && XT_BASIC_ROM && XT_FIXED_ROM && XT_DOS_DISK) && "Set XT_BIOS_ROM, XT_BASIC_ROM, XT_FIXED_ROM and XT_DOS_DISK.",
}, async () => {
  const floppy = readFileSync(XT_DOS_DISK!);
  assert.equal(await digest(floppy), "d79f283ebd2cd68e8dede44ed876da13c25024f7000bcb576177820388c424f4");
  const bindings = {
    bios: await RomImage.verify(readFileSync(XT_BIOS_ROM!), romImages.bios, digest),
    basic: await RomImage.verify(readFileSync(XT_BASIC_ROM!), romImages.basic, digest),
    adapter: await RomImage.verify(readFileSync(XT_FIXED_ROM!), romImages.adapter, digest),
    font: null,
  };
  function powerOn(disk: Uint8Array, driveA: Uint8Array | null) {
    const machine = create8088PcXtFixed(bindings);
    machine.io.setFixedDisk(disk);
    machine.io.setDiskette(driveA);
    machine.reset();
    return machine;
  }

  const first = powerOn(new Uint8Array(xtFixedDiskSize), floppy);
  startDos(first, "A");
  const second = powerOn(partition(first), floppy);
  startDos(second, "A");
  const disk = format(second);
  const third = powerOn(disk, null);
  followBootstrap(third, disk);
  startDos(third, "C");
  respond(third, "PROMPT $P$G\n", /C:\\>$/);
  respond(third, "VER\n", /MS-DOS Version 3\.30\nC:\\>$/);
  respond(third, "DIR\n", /Directory of  C:\\\n.*COMMAND\s+COM.*C:\\>$/s);
  if (XT_FIXED_EXPORT) writeFileSync(XT_FIXED_EXPORT, disk, { flag: "wx" });
});

test("Combined XT: both option ROMs initialize, DOS boots C: and BARS.COM resumes drawing from a checkpoint", {
  skip: !(XT_BIOS_ROM && XT_BASIC_ROM && XT_FIXED_ROM && XT_EGA_ROM && XT_DOS_DISK && XT_FIXED_DISK)
    && "Set XT_BIOS_ROM, XT_BASIC_ROM, XT_FIXED_ROM, XT_EGA_ROM, XT_DOS_DISK and XT_FIXED_DISK.",
}, async () => {
  const bindings = {
    bios: await RomImage.verify(readFileSync(XT_BIOS_ROM!), combined.bios, digest),
    basic: await RomImage.verify(readFileSync(XT_BASIC_ROM!), combined.basic, digest),
    option: await RomImage.verify(readFileSync(XT_EGA_ROM!), combined.option, digest),
    adapter: await RomImage.verify(readFileSync(XT_FIXED_ROM!), combined.adapter, digest),
  };
  const machine = create8088PcXtEgaFixed(bindings);
  const disk = readFileSync(XT_FIXED_DISK!);
  machine.io.setFixedDisk(disk);
  machine.reset();
  followBootstrap(machine, disk);
  startDos(machine, "C");
  respond(machine, "VER\n", /MS-DOS Version 3\.30\nC>$/);

  machine.io.setDiskette(makeXtEgaBarsDisk(readFileSync(XT_DOS_DISK!)));
  respond(machine, "COPY A:", /COPY A:$/);
  respond(machine, "BARS.COM\n", /1 File\(s\) copied\nC>$/i);
  machine.io.setDiskette(null);
  // Stop within the REP STOSB drawing band 9, with some planes already painted.
  runInput(machine, scanCodes("BARS\n"), { limit: 3_000_000, until: (_, { before }) =>
    machine.ega.graphicsSupported && before.ip === 0x151 && before.ax === 9 });
  const replay = create8088PcXtEgaFixed(bindings, machine.snapshot());
  for (const board of [machine, replay]) {
    runInput(board, []);
    checkEgaBars(board);
  }
  assert.deepEqual(replay.cpu.snapshot(), machine.cpu.snapshot());
  assert.equal(replay.io.clock.ticks, machine.io.clock.ticks);
  assert.deepEqual(replay.io.exportFixedDisk(), machine.io.exportFixedDisk());
  respond(replay, " ", /C>$/);
  assert.equal(replay.ram.read(0x449), 3);
});
