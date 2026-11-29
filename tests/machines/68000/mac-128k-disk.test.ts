import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { powerOnMac128k, stepMac128k } from "../../../src/machines/68000/mac-128k/board.js";
import { Mac400kDisk } from "../../../src/components/devices/mac-400k-disk.js";
import { create68000Mac128k, romImages } from "../../../src/machines/generated/68000/mac-128k.js";
import { RomImage } from "../../../src/machines/rom-image.js";

test("the five Sony speed zones interleave sectors and carry the high track bit on side zero", () => {
  const image = new Uint8Array(Mac400kDisk.size);
  image.fill(0x80, 799 * 512);
  const disk = new Mac400kDisk(image);
  image.fill(0);
  for (const [track, sectors] of [[0, 12], [16, 11], [32, 10], [48, 9], [79, 8]] as const) {
    assert.equal(disk.trackLength(track), 768 * sectors);
  }
  const field = (track: number, offset: number, length: number) =>
    Array.from({ length }, (_, i) => disk.read(track, offset + i));
  assert.deepEqual(field(0, 40, 10), [0xd5, 0xaa, 0x96, 0x96, 0x96, 0x96, 0x9a, 0x9a, 0xde, 0xaa]);
  const sectorOrder = (track: number, sectors: number) =>
    Array.from({ length: sectors }, (_, slot) => disk.read(track, slot * 768 + 44));
  assert.deepEqual(sectorOrder(0, 12), [0x96, 0x9f, 0x97, 0xa6, 0x9a, 0xa7, 0x9b, 0xab, 0x9d, 0xac, 0x9e, 0xad]);
  assert.deepEqual(sectorOrder(16, 11), [0x96, 0x9f, 0x97, 0xa6, 0x9a, 0xa7, 0x9b, 0xab, 0x9d, 0xac, 0x9e]);
  // Address track 79 (15 + 64), sector 7, side 0, format 2; checksum 15 ^ 7 ^ 1 ^ 2 = 11.
  const last = 7 * 768;
  assert.deepEqual(field(79, last + 40, 10), [0xd5, 0xaa, 0x96, 0xb3, 0xa6, 0x97, 0x9a, 0xad, 0xde, 0xaa]);
  // Four groups of zero tag bytes, then the high pair of each $80 payload byte.
  assert.deepEqual(field(79, last + 62, 16), Array(16).fill(0x96));
  assert.deepEqual(field(79, last + 78, 4), [0xd6, 0x96, 0x96, 0x96]);
  assert.throws(() => new Mac400kDisk(image.subarray(1)), /409600/);
});

test("VIA Timer 2 counts through zero, requests one interrupt per load and acknowledges on a low-byte read", () => {
  const { via } = create68000Mac128k({ firmware: null });
  via.write(8, 1);
  via.write(9, 0);
  via.tickTimer2();
  assert.equal(via.read(8), 0);
  via.tickTimer2();
  assert.equal(via.read(13), 0x20);
  via.write(14, 0xa0);
  assert.equal(via.irq(), true);
  assert.equal(via.read(9), 0xff);
  assert.equal(via.read(8), 0xff);
  assert.equal(via.irq(), false);
  for (let i = 0; i < 65536; i++) via.tickTimer2();
  assert.equal(via.read(13), 0);
  via.write(11, 0x20); // PB6 input counting; instruction boundaries supply no pulses.
  via.write(9, 2);
  via.tickTimer2();
  assert.equal(via.read(8), 1);
  assert.equal(via.read(9), 2);
});

test("a Macintosh checkpoint retains disk bytes, head position, stream position and spindle feedback", () => {
  const machine = create68000Mac128k({ firmware: null });
  const { iwm, memory, via } = machine;
  const reg = (n: number) => 0xdfe1ff + n * 512;
  const select = (phases: number) => {
    for (let bit = 0; bit < 3; bit++) memory.read(reg(2 * bit + ((phases >> bit) & 1)));
  };
  const command = (phases: number) => { select(phases); memory.read(reg(7)); memory.read(reg(6)); };
  memory.read(reg(9)); // Enable internal drive.
  memory.read(reg(13)); // Status with Q6 high.
  via.write(3, 0x20);
  via.write(15, 0x20);
  assert.equal(memory.read(reg(14)), 0xa0); // SEL high, phase 0: empty.
  iwm.mount(new Uint8Array(Mac400kDisk.size));
  assert.equal(memory.read(reg(14)), 0x20); // Inserted.
  via.write(15, 0);
  command(1); // Step inward.
  command(2); // Motor on.
  select(4); // Lower head.
  memory.read(reg(12));
  for (let i = 0; i < 42; i++) memory.read(reg(12));
  for (let i = 0; i < 150; i++) iwm.advance(machine.ram, via);
  const saved = machine.snapshot();
  assert.equal(saved.iwm.drive.track, 1);
  assert.equal(saved.iwm.drive.spinning, true);
  assert.ok(saved.iwm.tachPhase > 0);
  const restored = create68000Mac128k({ firmware: null }, saved);
  assert.deepEqual(restored.iwm.snapshot(), saved.iwm);
  assert.equal(restored.memory.read(reg(12)), 0x97); // Track 1 in the address field.
  iwm.eject();
  assert.equal(iwm.read(12), 0);
  assert.equal(restored.memory.read(reg(12)), 0x96); // Sector 0.
  // The old startup-only board stored just the controller and port/CA1 latches.
  const { t2, t2_low, t2_pending, t2_armed, ...startupVia } = saved.via;
  const older = create68000Mac128k({ firmware: null }, JSON.parse(JSON.stringify({ ...saved, via: startupVia,
    iwm: { mode: 31, motor: false, q6: true, q7: false } })));
  assert.equal(older.iwm.read(14), 31);
  assert.equal(older.via.read(13), 0);
});

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
type Step = ReturnType<typeof stepMac128k>;

async function boot(disk?: Uint8Array) {
  const firmware = await RomImage.verify(readFileSync(process.env.MAC128_ROM!), romImages.firmware, async bytes => sha256(bytes));
  const { machine, reset } = powerOnMac128k(firmware, disk);
  const { ram } = machine;
  let pc = reset.after.pc, boundaries = 0;
  function step() {
    if (++boundaries % 10_000 === 0) machine.via.verticalBlank();
    const record = stepMac128k(machine);
    pc = record.after.pc;
    if (record.outcome === "halted" || boundaries > 4_000_000) assert.fail(`Macintosh stalled at $${pc.toString(16)}`);
    return record;
  }
  function until(target: number, observe?: (pc: number, record: Step) => void) {
    while (pc !== target) {
      const before = pc, record = step();
      observe?.(before, record);
    }
  }
  until(0x4004e8);
  const bytes = (address: number, length: number) => Buffer.from(Array.from({ length }, (_, i) => ram.read(address + i)));
  const word = (address: number) => machine.memory.read(address) * 256 + machine.memory.read(address + 1);
  const long = (address: number) => word(address) * 65536 + word(address + 2);
  return { machine, step, until, bytes, word, long };
}

const systemMedia = {
  skip: !(process.env.MAC128_ROM && process.env.MAC128_DISK) && "Set MAC128_ROM and MAC128_DISK to the original ROM and System 1 image.",
};

function systemDisk() {
  const disk = readFileSync(process.env.MAC128_DISK!);
  assert.equal(sha256(disk), "3c7c39de0c830924657b075d666159e0df6513058de4a67bb6771a04e6eb31dc");
  return disk;
}

type BootSession = Awaited<ReturnType<typeof boot>>;

function verifyBootBlocks({ step, until, bytes, word, long }: BootSession, disk: Buffer) {
  assert.equal(step().after.pc, 0x401018); // $A002 through the line-A vector.
  until(0x4013ba); // The Device Manager dispatches the Sony request.
  const sectors: number[] = [], destination = new Set<number>(), writers = new Set<number>();
  const header: number[] = [], data: number[] = [];
  until(0x4004ea, (pc, record) => {
    for (const access of record.accesses) {
      if (access.kind === "write" && access.address >= 0x10000 && access.address < 0x10400) {
        destination.add(access.address);
        writers.add(pc);
      }
      if (access.kind !== "read" || access.address !== 0xdff9ff) continue;
      if (pc === 0x4020e8) header.push(access.value);
      if (pc === 0x40218a) data.push(access.value);
      if (pc === 0x4021a4) sectors.push(access.value);
    }
  });
  assert.ok(Buffer.from(header).includes(Buffer.from([0xd5, 0xaa, 0x96])));
  assert.ok(Buffer.from(data).includes(Buffer.from([0xd5, 0xaa, 0xad])));
  assert.deepEqual(sectors, [0x96, 0x97]); // GCR sector 0 followed by sector 1.
  assert.deepEqual([word(0xfc10), long(0xfc28), long(0xfc2e)], [0, 1024, 0]);
  assert.equal(destination.size, 1024);
  assert.deepEqual(writers, new Set([0x402236, 0x40224a, 0x402266]));
  for (const block of [0, 1]) assert.deepEqual(bytes(0x10000 + block * 512, 512), disk.subarray(block * 512, (block + 1) * 512));
  assert.equal(step().after.pc, 0x400546);
  until(0x10002);
  assert.equal(word(0x10000), 0x4c4b);
  assert.equal(word(0x10002), 0x6000);
  assert.equal(step().after.pc, 0x1008a);
}

/** Follow the two distinct calls: the boot code requests a mount and the ROM requests a sector. */
function readMasterDirectoryBlock({ machine, step, until, bytes, word, long }: BootSession, disk: Buffer) {
  until(0x1016c);
  const mountPB = machine.cpu.snapshot().a0;
  assert.equal(word(0x1016c), 0xa00f);
  assert.equal(word(mountPB + 22), 1); // Mount the internal drive.
  assert.equal(long(0x358), 0); // Empty volume queue before the call.
  assert.equal(step().after.pc, 0x401018);
  until(0x4039b8); // ROM File Manager mount routine.
  until(0x4045e4);
  const readPB = machine.cpu.snapshot().a0;
  const buffer = long(readPB + 32);
  assert.equal(word(0x4045e4), 0xa402);
  assert.deepEqual([word(readPB + 22), word(readPB + 24), long(readPB + 36), long(readPB + 46)],
    [1, 0xfffb, 512, 1024]); // Sony driver, one block at disk offset $400.
  until(0x4021a4);
  assert.deepEqual(step().accesses.at(-1), { kind: "read", address: 0xdff9ff, value: 0x9a }); // GCR sector 2.
  until(0x403a1e);
  assert.equal(machine.cpu.snapshot().a5, buffer); // CMPi.W #$D2D7,(A5)
  assert.deepEqual([word(readPB + 16), long(readPB + 40)], [0, 512]);
  assert.deepEqual(bytes(buffer, 512), disk.subarray(1024, 1536));
  return mountPB;
}

test("the Macintosh reads both boot blocks through the IWM, branches to $01008A and mounts System Disk", systemMedia, async () => {
  const disk = systemDisk();
  const session = await boot(disk);
  const { machine, step, until, bytes, word, long } = session;
  verifyBootBlocks(session, disk);
  const mountPB = readMasterDirectoryBlock(session, disk);

  assert.equal(step().after.flags.z, true); // Accepted MFS signature.
  until(0x403a40); // After the ROM copies 32 words, before it updates the volume attributes.
  const vcb = machine.cpu.snapshot().a2;
  assert.deepEqual(bytes(vcb + 8, 64), disk.subarray(1024, 1088));

  until(0x1016e); // Mount returned to the boot code.
  assert.deepEqual([machine.cpu.snapshot().d0, word(mountPB + 16), word(mountPB + 22)], [0, 0, 0xffff]);
  assert.deepEqual([long(0x352), long(0x358), long(0x35c)], [vcb, vcb, vcb]); // Default, queue head and tail.
  assert.equal(word(vcb + 8), 0xd2d7);
  const nameLength = machine.ram.read(vcb + 44);
  assert.equal(bytes(vcb + 45, nameLength).toString("ascii"), "System Disk");
  assert.deepEqual([word(vcb + 72), word(vcb + 74), word(vcb + 78)], [1, 0xfffb, 0xffff]);
  const mapSize = word(vcb + 88);
  assert.equal(mapSize, 587);
  assert.deepEqual(bytes(long(vcb + 80), mapSize), disk.subarray(1088, 1088 + mapSize));
  assert.equal(step().after.pc, 0x10172); // The boot code continues on success.
});

test("the Macintosh rejects a readable master directory block with a damaged MFS signature", systemMedia, async () => {
  const disk = systemDisk();
  disk[1025] = 0xd6; // $D2D7 becomes $D2D6 in this in-memory copy.
  const session = await boot(disk);
  const { machine, step, until, word, long } = session;
  const mountPB = readMasterDirectoryBlock(session, disk);

  assert.equal(step().after.flags.z, false);
  assert.equal(step().after.pc, 0x403a7c);
  until(0x1016e);
  assert.deepEqual([machine.cpu.snapshot().d0 & 0xffff, word(mountPB + 16)], [0xffc7, 0xffc7]); // −57, no Mac volume.
  assert.deepEqual([long(0x352), long(0x358), long(0x35c)], [0, 0, 0]);
  assert.equal(step().after.pc, 0x1031a);
});

test("the Macintosh with no disk returns zero bytes, tries the absent external drive and retries the internal drive", {
  skip: !process.env.MAC128_ROM && "Set MAC128_ROM to the original 64 KiB Macintosh ROM.",
}, async () => {
  const { machine, step, until, bytes, word, long } = await boot();
  const before = bytes(0x10000, 1024);
  for (const [drive, error] of [[1, -65], [2, -64], [1, -65]] as const) {
    until(0x4004e8);
    assert.equal(word(0xfc16), drive);
    assert.equal(step().after.pc, 0x401018);
    until(0x4004ea);
    assert.equal(machine.cpu.snapshot().d0 | 0, error);
    assert.deepEqual([word(0xfc10), long(0xfc28)], [error & 0xffff, 0]);
    assert.equal(step().after.pc, 0x4004ee);
  }
  assert.deepEqual(bytes(0x10000, 1024), before);
});
